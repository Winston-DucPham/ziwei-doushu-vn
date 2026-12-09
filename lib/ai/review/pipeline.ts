/**
 * Adaptive, quality-gated refinement loop for /api/interpret.
 *
 *   generate (A ∥ B in strict mode)
 *   └▶ iterate: deterministic chart check ─▶ independent evaluation ─▶ deterministic gate
 *        PASS (score ≥ threshold, no critical / unresolved major, mandatory checks) ─▶ [final audit] ─▶ done
 *        else ─▶ choose strategy ─▶ new candidate ─▶ iterate …
 *
 * Strategies: targeted (edit the best draft from findings) → on stagnation: expand-sources →
 * rebuild (from chart facts, without the stuck draft) → fresh independent generation (≤ maxFresh).
 * The best independently evaluated candidate is never replaced by a worse one; revisions always
 * start from it. Bounded by revision / fresh caps, wall-clock, token and cost budgets.
 *
 * Integrity: scores come only from evaluator agents (never the generator), every evaluation sees the
 * full chart, request and complete draft; issues keep stable ids and an issue can only disappear when
 * an evaluator explicitly marks it resolved (or the deterministic check no longer finds it).
 *
 * Speed / tokens: B writes brief evidence bullets; reviewer lanes run in parallel; objective errors
 * skip the LLM review; revisions return edits instead of full rewrites; evaluation prompts keep a
 * cacheable prefix; after the first comparison the critic no longer receives B.
 *
 * `callAgent` is injected (route.ts in production, mocks in tests).
 */
import type { ZiweiChart } from '@/lib/ziwei/types';
import type { ChatTurn, GenerationInfo } from '@/lib/ai/cli-providers';
import type { Trace, Observation } from '@/lib/ai/trace';
import type { AgentRole, ReviewConfig } from './config';
import { checkInterpretation, verifyChartFact, preflight } from './chart-check';
import { decide, parseReview, fingerprint, SchemaError, DIMENSIONS, type AgentReview, type Finding, type ReviewResult, type Scores, type Verdict, type FindingOrigin, type PreviousIssueStatus, type RootCause } from './schema';
import type { TaskPlan, Intent, Sufficiency } from '@/lib/ai/intent';
import type { DayAlmanac } from '@/lib/ziwei/almanac';
import { checkTask } from './task-check';
import { reviewSystemPrompt, reviewContext, reviewTask, revisionBlock, rebuildBlock, freshChecklist, conciseBlock, lengthNote, methodBlock, knowledgeGapNote, BRIEF_B, REVIEW_USER, JSON_REPAIR, LANE_CATEGORIES, type Lane, type ReviewTaskInput } from './prompts';
import { resolveRevision } from './patch';

export interface AgentCall { system: string; chartBlock: string; knowledge: string; messages: ChatTurn[] }
export interface AgentResult { text: string; provider: string; info: GenerationInfo }
export type CallAgent = (role: AgentRole, call: AgentCall, signal: AbortSignal) => Promise<AgentResult>;

export interface PipelineInput {
  config: ReviewConfig;
  chart: ZiweiChart;
  question: string;           // resolved retrieval question
  messages: ChatTurn[];
  system: string;
  chartBlock: string;
  knowledge: string;
  sourceLabels: string[];
  callAgent: CallAgent;
  signal: AbortSignal;
  trace?: Trace;
  parent?: Observation;
  onStage?: (stage: string) => void;
  engineVersion?: string;
  /** Recovery strategy: broader retrieval. Returns the new knowledge block + its citation labels. */
  expandKnowledge?: () => Promise<{ knowledge: string; sourceLabels: string[] } | null>;
  /** Task routing: intent, methodology plan, knowledge sufficiency, almanac facts for the asked day(s). */
  task?: { plan: TaskPlan; almanac?: DayAlmanac[] };
}

export type ReviewStatus = 'validated' | 'quality_not_met' | 'blocked' | 'unverified';
export type Strategy = 'initial' | 'targeted' | 'expand-sources' | 'method' | 'rebuild' | 'fresh';
export type Termination = 'passed' | 'max_iterations' | 'time_budget' | 'token_budget' | 'cost_budget' | 'stagnation' | 'knowledge_insufficient' | 'review_unavailable' | 'revision_failed';

export interface CallUsage { role: AgentRole; lane?: Lane; provider: string; model?: string; input?: number; output?: number; costUsd?: number; ms: number; ok: boolean }

export interface IterationRecord {
  iteration: number;
  candidate: number;
  strategy: Strategy;
  verdict: Verdict;
  score: number;
  /** Gain over the best candidate before this iteration (null when not comparable). */
  delta: number | null;
  llmReviewed: boolean;
  best: boolean;
  issues: { id: string; severity: Finding['severity']; category: Finding['category']; explanation: string }[];
  resolved: string[];
  introduced: string[];
  reintroduced: string[];
  stagnation: string[];
  /** Blocking findings by root cause — what the recovery controller acts on. */
  rootCauses: Partial<Record<RootCause, number>>;
  revision?: { mode: 'patch' | 'rewrite'; applied: number; failed: number };
  tokens: number;
  costUsd: number;
  ms: number;
}

export interface ReviewMetadata {
  status: ReviewStatus;
  quality: 'PASS' | 'QUALITY_NOT_MET';
  mode: 'review' | 'strict';
  verdict: Verdict | null;
  score: number | null;
  threshold: number;
  revisions: number;
  freshAttempts: number;
  termination: Termination;
  bestCandidate: number;
  candidates: number;
  review: ReviewResult | null;
  audit?: ReviewResult;
  iterations: IterationRecord[];
  issues: { resolved: string[]; unresolved: string[] };
  escalations: string[];
  needsHumanReview: boolean;
  usage: { calls: CallUsage[]; totals: { input: number; output: number; costUsd: number } };
  durationMs: number;
  engineVersion?: string;
  intent?: Intent;
  sufficiency?: Sufficiency;
  /** Dominant root cause of the chosen candidate's blocking findings (null when none). */
  rootCause: RootCause | null;
  failure?: string;
  traceId?: string;
}

export interface PipelineOutput { answer: string; provider: string; meta: ReviewMetadata }

export class GeneratorError extends Error {}

const FULL: Scores = Object.fromEntries(DIMENSIONS.map(d => [d, 10])) as Scores;
const LANE_DIMS: Record<Exclude<Lane, 'all'>, (keyof Scores)[]> = {
  structure: ['structural_accuracy', 'source_reliability'],
  interpretation: ['completeness', 'reasoning', 'palace_relevance', 'uncertainty'],
};
const VERDICT_RANK: Record<Verdict, number> = { PASS: 0, REVISE: 1, BLOCK: 2 };
const isBlocking = (f: Finding) => f.severity !== 'minor';
/**
 * Evaluator token saver: keep only the knowledge sections the draft actually cites, plus the list of
 * every available label (so uncited claims and fabricated labels can still be judged).
 */
export function citedKnowledge(knowledge: string, draft: string) {
  const parts = knowledge.split(/\n\n(?=\[(?:Dataset v4|Thiên Kỷ|Mẫu README) · )/);
  const labelOf = (part: string) => part.match(/^\[(?:Dataset v4|Thiên Kỷ|Mẫu README) · [^\]\n]+\]/)?.[0];
  const labels = [...new Set(parts.map(labelOf).filter((l): l is string => !!l))];
  const kept = parts.filter(part => { const l = labelOf(part); return !l || draft.includes(l); });
  if (kept.length === parts.length) return knowledge;
  return [`可用来源标签：${labels.join('、') || '（无）'}（以下只附答复实际引用的原文）`, ...kept].join('\n\n');
}

/** Most frequent root cause among blocking findings (ties: the less editable cause wins). */
const ROOT_PRIORITY: RootCause[] = ['missing_knowledge', 'missing_methodology', 'calculation', 'unsupported_interpretation', 'omission', 'presentation'];
function dominantRoot(findings: Finding[]): RootCause | null {
  const n = new Map<RootCause, number>();
  for (const f of findings) if (isBlocking(f)) n.set(f.root_cause, (n.get(f.root_cause) ?? 0) + 1);
  let best: RootCause | null = null;
  for (const r of ROOT_PRIORITY) if ((n.get(r) ?? 0) > (best ? n.get(best)! : 0)) best = r;
  return best;
}

const hash = (s: string) => { let h = 5381; for (const c of s) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0; return h.toString(36); };

interface Candidate { id: number; text: string; strategy: Strategy; provider: string; revision?: IterationRecord['revision'] }
interface Evaluated { candidate: Candidate; result: ReviewResult; llm: boolean; findings: Finding[] }

/** Higher is better: PASS, then no critical, then LLM-evaluated, then score. */
const rankOf = (e: Evaluated) => [Number(e.result.verdict === 'PASS'), Number(!e.result.critical_errors.length), Number(e.llm), e.result.overall_score];
const better = (a: Evaluated, b: Evaluated) => {
  const x = rankOf(a), y = rankOf(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

export async function runReviewPipeline(input: PipelineInput): Promise<PipelineOutput> {
  const { config, trace } = input;
  const mode = config.mode === 'strict' ? 'strict' : 'review';
  const started = Date.now();
  const calls: CallUsage[] = [];
  const stage = (s: string) => input.onStage?.(s);
  let knowledge = input.knowledge;
  let sourceLabels = input.sourceLabels;
  let issueSeq = 0;

  const totals = () => calls.reduce((t, c) => ({ input: t.input + (c.input ?? 0), output: t.output + (c.output ?? 0), costUsd: t.costUsd + (c.costUsd ?? 0) }), { input: 0, output: 0, costUsd: 0 });
  const tokensUsed = () => { const t = totals(); return t.input + t.output; };

  /** One agent call with timeout, tracing and usage accounting. */
  async function call(role: AgentRole, req: AgentCall, lane?: Lane): Promise<AgentResult> {
    const t0 = Date.now();
    // Ref'd timer (AbortSignal.timeout is unref'd) + race: a provider that ignores the signal still times out.
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new Error('timeout')), config.timeoutMs);
    const signal = AbortSignal.any([input.signal, timeout.signal]);
    const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true }));
    aborted.catch(() => {});
    const gen = trace?.generation(`review.${role}${lane && lane !== 'all' ? '.' + lane : ''}`, {
      parent: input.parent,
      input: { system: req.system, context: req.chartBlock, task: req.knowledge, messages: req.messages },
      metadata: { promptChars: req.system.length + req.chartBlock.length + req.knowledge.length },
    });
    try {
      const r = await Promise.race([input.callAgent(role, req, signal), aborted]);
      if (!r.text.trim()) throw new Error('phản hồi trống');
      calls.push({ role, lane, provider: r.provider, model: r.info.model, input: r.info.usage?.input, output: r.info.usage?.output, costUsd: r.info.costUsd, ms: Date.now() - t0, ok: true });
      gen?.end({ output: r.text, model: r.info.model, usage: r.info.usage, costUsd: r.info.costUsd, metadata: { provider: r.provider } });
      return r;
    } catch (err) {
      const msg = timeout.signal.aborted && !input.signal.aborted ? `quá thời gian ${config.timeoutMs}ms` : err instanceof Error ? err.message : String(err);
      calls.push({ role, lane, provider: 'error', ms: Date.now() - t0, ok: false });
      gen?.end({ level: 'ERROR', statusMessage: msg });
      throw new Error(`${role}${lane ? '/' + lane : ''}: ${msg}`, { cause: err });
    } finally {
      clearTimeout(timer);
    }
  }

  const plan = input.task?.plan;
  const targetChars = plan && plan.intent.primary !== 'natal' ? Math.min(plan.targetChars, config.targetChars) : config.targetChars;
  // The task route (method, objectives, known gaps) goes to every generation — it is routing, not a draft.
  const generate = (role: 'generator' | 'interpreter_b', extra = '') =>
    call(role, { system: input.system, chartBlock: input.chartBlock, knowledge: [knowledge, plan?.generator, extra].filter(Boolean).join('\n\n'), messages: input.messages });

  const check = (answer: string) => {
    const r = checkInterpretation({ chart: input.chart, answer, question: input.question, sourceLabels, skipPalaceRubric: !!plan?.evaluator });
    if (plan) r.findings.push(...checkTask({ plan, answer, chart: input.chart, almanac: input.task?.almanac }));
    return r;
  };
  /** Engine checklist + length target for full generations (first pass aims straight at the gate). */
  const guide = config.concise ? [conciseBlock(targetChars), plan && plan.intent.primary !== 'natal' ? '' : preflight(input.chart, input.question)].filter(Boolean).join('\n\n') : '';
  // Sufficiency gate: when the method's required material is missing, revisions cannot create it.
  const insufficient = plan?.sufficiency.status === 'insufficient';
  const maxRevisions = insufficient ? Math.min(config.maxRevisions, 1) : config.maxRevisions;
  const maxFresh = insufficient ? 0 : config.maxFresh;
  if (insufficient) trace?.event('review.knowledge-insufficient', { parent: input.parent, level: 'WARNING', metadata: { missing: plan!.sufficiency.missing } });

  /** One evaluator call, with a single JSON-repair retry on schema violation. */
  async function reviewOnce(role: 'reviewer' | 'critic', task: ReviewTaskInput): Promise<AgentReview> {
    const req: AgentCall = { system: reviewSystemPrompt(role === 'critic'), chartBlock: reviewContext(input.chartBlock, citedKnowledge(knowledge, task.answer), sourceLabels), knowledge: reviewTask(task), messages: [{ role: 'user', content: REVIEW_USER }] };
    const origin: FindingOrigin = role;
    const first = await call(role, req, task.lane);
    try {
      return parseReview(first.text, origin);
    } catch (err) {
      if (!(err instanceof SchemaError)) throw err;
      trace?.event(`review.${role}.schema-error`, { parent: input.parent, level: 'WARNING', statusMessage: err.message });
      const retry = await call(role, { ...req, messages: [...req.messages, { role: 'assistant', content: first.text.slice(0, 4000) }, { role: 'user', content: JSON_REPAIR }] }, task.lane);
      try {
        return parseReview(retry.text, origin);
      } catch (err2) {
        throw new Error(`${role}: output sai cấu trúc sau khi sửa (${(err2 as Error).message})`, { cause: err2 });
      }
    }
  }

  /** Drop agent findings whose stated chart fact contradicts the engine; unverifiable criticals → major. */
  function verifyAgentFindings(findings: Finding[]) {
    const accepted: Finding[] = [];
    const rejected: ReviewResult['rejected_findings'] = [];
    for (const f of findings) {
      const fact = f.chart_fact ? verifyChartFact(input.chart, f.chart_fact) : undefined;
      if (fact?.status === 'wrong') { rejected.push({ ...f, rejected_because: fact.reason }); continue; }
      if ((!fact || fact.status === 'unknown') && f.category === 'structural' && f.severity === 'critical') {
        accepted.push({ ...f, severity: 'major' });
        continue;
      }
      accepted.push(f);
    }
    return { accepted, rejected };
  }

  async function llmReview(task: Omit<ReviewTaskInput, 'lane'>, useReference: boolean, audit: boolean): Promise<AgentReview> {
    // Strict mode always evaluates with the critic; B is attached only when comparing (useReference).
    if (useReference || mode === 'strict') return reviewOnce('critic', { ...task, lane: 'all' });
    if (!config.parallelLanes || audit) return reviewOnce('reviewer', { ...task, lane: 'all' });
    const of = (lane: Exclude<Lane, 'all'>) => task.previous?.filter(f => LANE_CATEGORIES[lane].includes(f.category));
    const [s, i] = await Promise.all([
      reviewOnce('reviewer', { ...task, lane: 'structure', previous: of('structure') }),
      reviewOnce('reviewer', { ...task, lane: 'interpretation', previous: of('interpretation') }),
    ]);
    const scores = { ...FULL };
    for (const d of LANE_DIMS.structure) scores[d] = s.scores[d];
    for (const d of LANE_DIMS.interpretation) scores[d] = i.scores[d];
    return { verdict: VERDICT_RANK[s.verdict] >= VERDICT_RANK[i.verdict] ? s.verdict : i.verdict, scores, findings: [...s.findings, ...i.findings], previous: [...s.previous, ...i.previous] };
  }

  // ── Initial generation (A ∥ B in strict mode) ──
  stage('generating');
  const [aRes, bRes] = await Promise.allSettled([
    generate('generator', guide),
    mode === 'strict' ? generate('interpreter_b', config.briefB ? BRIEF_B : '') : Promise.resolve(null),
  ]);
  if (aRes.status === 'rejected') throw new GeneratorError((aRes.reason as Error).message);
  let reference: { text: string; det: Finding[] } | undefined;
  let failure: string | undefined;
  if (bRes.status === 'fulfilled' && bRes.value) reference = { text: bRes.value.text, det: check(bRes.value.text).findings };
  else if (bRes.status === 'rejected') {
    failure = `Interpreter B lỗi, dùng Reviewer thay Critic: ${(bRes.reason as Error).message}`;
    trace?.event('review.interpreter_b.failed', { parent: input.parent, level: 'WARNING', statusMessage: failure });
  }

  /** Evaluate a full candidate. `prior` = open evaluator issues of the best draft, re-verified by id. */
  async function evaluate(c: Candidate, prior: Finding[], audit = false): Promise<Evaluated> {
    stage('checking');
    const det = check(c.text);
    const detFindings = det.findings.map(f => ({ ...f, id: `D-${hash(fingerprint(f))}` }));
    trace?.span('review.deterministic', { parent: input.parent, metadata: { candidate: c.id } })
      .end({ output: { findings: detFindings.length, blocking: detFindings.filter(isBlocking).length, focus: det.focus } });
    if (detFindings.some(isBlocking) && !audit) {
      // Cannot PASS anyway → no LLM review; earlier evaluator issues stay open (status unknown).
      const findings = [...detFindings, ...prior];
      return { candidate: c, llm: false, findings, result: decide({ scores: FULL, findings, threshold: config.threshold }) };
    }
    const useReference = !!reference && !audit && ['initial', 'fresh', 'rebuild'].includes(c.strategy);
    stage(audit ? 'auditing' : useReference ? 'critic' : 'reviewing');
    const review = await llmReview({
      question: input.question, answer: c.text, focus: det.focus, deterministic: detFindings, task: plan?.evaluator || undefined,
      previous: audit ? undefined : prior,
      reference: useReference ? reference!.text : undefined, referenceDeterministic: useReference ? reference!.det : undefined,
    }, useReference, audit);
    const status = new Map<string, PreviousIssueStatus['status']>(review.previous.map(p => [p.id, p.status]));
    // An earlier issue only disappears when explicitly resolved (minor ones also when not re-asserted).
    const carried = audit ? [] : prior.filter(f => status.get(f.id) === 'unresolved' || (!status.has(f.id) && isBlocking(f)));
    const known = new Set([...carried, ...detFindings].map(fingerprint));
    const { accepted, rejected } = verifyAgentFindings(review.findings);
    const added = accepted.filter(f => !known.has(fingerprint(f))).map(f => ({ ...f, id: `I${++issueSeq}` }));
    const findings = [...detFindings, ...carried, ...added];
    return {
      candidate: c, llm: true, findings,
      result: decide({ scores: review.scores, findings, rejected, comparison: review.comparison, agentVerdict: review.verdict, threshold: config.threshold }),
    };
  }

  // ── Iteration memory ──
  const evaluated: Evaluated[] = [];
  const iterations: IterationRecord[] = [];
  const everResolved = new Map<string, Finding>();       // fingerprint → finding
  const streak = new Map<string, number>();               // blocking issue id → consecutive iterations present
  let best: Evaluated | undefined;
  let candidate: Candidate = { id: 0, text: aRes.value.text, strategy: 'initial', provider: aRes.value.provider };
  let candidateSeq = 0;
  let revisions = 0;
  let freshAttempts = 0;
  let lowGain = 0;
  let oscillations = 0;
  let expanded = false;
  let rebuilt = false;
  let methodFixed = false;
  let rootStreak: { root: RootCause | null; n: number } = { root: null, n: 0 };
  let audit: ReviewResult | undefined;
  let termination: Termination = 'max_iterations';
  let iterationStart = started;
  let tokensBefore = 0;
  let costBefore = 0;
  /** Set when a revision returned the draft unchanged: skip evaluation, force a strategy switch. */
  let unchanged = false;

  while (true) {
    input.signal.throwIfAborted();
    let signals: string[] = [];
    let base: Evaluated;
    let t = totals();
    if (unchanged) {
      unchanged = false;
      base = best!;
      signals = ['bản sửa không thay đổi'];
    } else {
    let ev: Evaluated;
    try {
      ev = await evaluate(candidate, best ? best.findings.filter(f => f.origin !== 'deterministic') : []);
      // Final audit: a passing draft must also pass one more independent evaluation.
      if (ev.result.verdict === 'PASS' && config.finalAudit) {
        const a = await evaluate(candidate, [], true);
        audit = a.result;
        if (a.result.verdict !== 'PASS') {
          const findings = [...ev.findings, ...a.findings.filter(f => f.origin !== 'deterministic').map(f => ({ ...f, id: `I${++issueSeq}` }))];
          ev = { ...ev, findings, result: decide({ scores: a.result.scores, findings, agentVerdict: a.result.verdict, threshold: config.threshold }) };
        }
      }
    } catch (err) {
      input.signal.throwIfAborted();
      failure = [failure, `Không kiểm định được: ${(err as Error).message}`].filter(Boolean).join(' · ');
      trace?.event('review.unavailable', { parent: input.parent, level: 'ERROR', statusMessage: failure });
      termination = 'review_unavailable';
      break;
    }

    // Resolved / introduced / reintroduced vs the parent (= best before this iteration).
    const parent = best;
    const parentIds = new Map((parent?.findings ?? []).map(f => [f.id, f]));
    const currentIds = new Set(ev.findings.map(f => f.id));
    const currentFps = new Set(ev.findings.map(fingerprint));
    const resolved = [...parentIds.values()].filter(f => !currentIds.has(f.id) && !currentFps.has(fingerprint(f)));
    for (const f of resolved) everResolved.set(fingerprint(f), f);
    const introduced = ev.findings.filter(f => !parentIds.has(f.id));
    const reintroduced = introduced.filter(f => everResolved.has(fingerprint(f)));
    for (const f of ev.findings.filter(isBlocking)) streak.set(f.id, (streak.get(f.id) ?? 0) + 1);
    for (const id of [...streak.keys()]) if (!currentIds.has(id)) streak.delete(id);

    // Stagnation signals.
    let delta: number | null = null;
    if (!parent) lowGain = 0;
    else if (ev.llm && parent.llm) {
      delta = Math.round((ev.result.overall_score - parent.result.overall_score) * 10) / 10;
      lowGain = delta < config.minImprovement ? lowGain + 1 : 0;
    } else lowGain = ev.llm ? 0 : lowGain + 1;
    if (reintroduced.length) oscillations++;
    if (lowGain >= config.stallLimit) signals.push(`điểm tăng < ${config.minImprovement} trong ${lowGain} vòng`);
    const repeated = [...streak.entries()].filter(([, n]) => n >= 3).map(([id]) => id);
    if (repeated.length) signals.push(`lỗi lặp lại ≥3 vòng: ${repeated.join(', ')}`);
    if (oscillations >= 2) signals.push('dao động: lỗi đã sửa xuất hiện lại');

    const rootCauses: Partial<Record<RootCause, number>> = {};
    for (const f of ev.findings.filter(isBlocking)) rootCauses[f.root_cause] = (rootCauses[f.root_cause] ?? 0) + 1;
    const dominant = dominantRoot(ev.findings);
    rootStreak = dominant && dominant === rootStreak.root ? { root: dominant, n: rootStreak.n + 1 } : { root: dominant, n: dominant ? 1 : 0 };
    if (rootStreak.n >= 2 && (rootStreak.root === 'missing_methodology' || rootStreak.root === 'missing_knowledge')) signals.push(`cùng nguyên nhân gốc ${rootStreak.n} vòng: ${rootStreak.root}`);

    const isBest = !best || better(ev, best);
    if (isBest) best = ev;
    evaluated.push(ev);
    t = totals();
    const record: IterationRecord = {
      iteration: iterations.length, candidate: candidate.id, strategy: candidate.strategy,
      verdict: ev.result.verdict, score: ev.result.overall_score, delta, llmReviewed: ev.llm, best: isBest,
      issues: ev.findings.map(f => ({ id: f.id, severity: f.severity, category: f.category, explanation: f.explanation })),
      resolved: resolved.map(f => f.id), introduced: introduced.map(f => f.id), reintroduced: reintroduced.map(f => f.id),
      stagnation: signals, rootCauses, revision: candidate.revision,
      tokens: t.input + t.output - tokensBefore, costUsd: Math.round((t.costUsd - costBefore) * 1e6) / 1e6, ms: Date.now() - iterationStart,
    };
    iterations.push(record);
    trace?.event(`review.iteration.${record.iteration}`, { parent: input.parent, metadata: { ...record, issues: record.issues.length } });

    if (best!.result.verdict === 'PASS') { termination = 'passed'; break; }
    base = best!;
    }

    // Next strategy. Root cause first: the same non-editable cause twice means ordinary refinement cannot fix it.
    let strategy: Strategy = 'targeted';
    const sameRoot = rootStreak.n >= 2 ? rootStreak.root : null;
    if (sameRoot === 'missing_knowledge') {
      if (input.expandKnowledge && !expanded) strategy = 'expand-sources';
      else { termination = 'knowledge_insufficient'; break; }
      trace?.event('review.strategy', { parent: input.parent, metadata: { strategy, rootCause: sameRoot } });
    } else if (sameRoot === 'missing_methodology' && !methodFixed) {
      strategy = 'method';
      lowGain = 0;
      streak.clear();
      trace?.event('review.strategy', { parent: input.parent, metadata: { strategy, rootCause: sameRoot } });
    } else if (signals.length) {
      const sourceTrouble = base.findings.some(f => ['source', 'unsupported_claim', 'missing_factor'].includes(f.category));
      if (input.expandKnowledge && !expanded && sourceTrouble) strategy = 'expand-sources';
      else if (!rebuilt) strategy = 'rebuild';
      else if (freshAttempts < maxFresh) strategy = 'fresh';
      else { termination = 'stagnation'; break; }
      lowGain = 0;
      oscillations = 0;
      streak.clear();
      trace?.event('review.strategy', { parent: input.parent, metadata: { strategy, signals } });
    }

    // Budgets (safety bounds).
    const n = evaluated.length;
    const tokensNow = t.input + t.output;
    if (strategy === 'fresh' ? freshAttempts >= maxFresh : revisions >= maxRevisions) { termination = insufficient ? 'knowledge_insufficient' : 'max_iterations'; break; }
    if (Date.now() - started + (Date.now() - started) / n > config.budgetMs) { termination = 'time_budget'; break; }
    if (config.tokenBudget && tokensNow + tokensNow / n > config.tokenBudget) { termination = 'token_budget'; break; }
    if (config.costBudgetUsd && t.costUsd + t.costUsd / n > config.costBudgetUsd) { termination = 'cost_budget'; break; }

    // Produce the next candidate (always from the best draft).
    iterationStart = Date.now();
    tokensBefore = tokensNow;
    costBefore = t.costUsd;
    stage('revising');
    // Missing knowledge is not something a revision can add: it becomes a "state the limitation" note.
    const actionable = base.findings.filter(f => f.category !== 'disagreement' && f.root_cause !== 'missing_knowledge');
    const gapNote = knowledgeGapNote(base.findings, plan?.sufficiency.limitation);
    const resolvedList = [...everResolved.values()];
    try {
      let next: Candidate;
      if (strategy === 'expand-sources') {
        expanded = true;
        const more = await input.expandKnowledge!();
        if (more) { knowledge = more.knowledge; sourceLabels = more.sourceLabels; }
      }
      if (strategy === 'targeted' || strategy === 'expand-sources') {
        revisions++;
        const note = (config.concise ? '\n' + lengthNote(targetChars) : '') + gapNote;
        const out = await generate('generator', revisionBlock(base.candidate.text, actionable, resolvedList, config.revision) + note);
        let r = config.revision === 'patch' ? resolveRevision(base.candidate.text, out.text) : { text: out.text.trim(), applied: 0, failed: 0, mode: 'rewrite' as const };
        if (!r) {
          trace?.event('review.patch.fallback', { parent: input.parent, level: 'WARNING' });
          const full = await generate('generator', revisionBlock(base.candidate.text, actionable, resolvedList, 'rewrite') + note);
          r = { text: full.text.trim(), applied: 0, failed: 0, mode: 'rewrite' };
        }
        next = { id: ++candidateSeq, text: r.text, strategy, provider: out.provider, revision: { mode: r.mode, applied: r.applied, failed: r.failed } };
      } else if (strategy === 'method') {
        revisions++;
        methodFixed = true;
        const out = await generate('generator', [methodBlock(actionable.filter(f => f.root_cause === 'missing_methodology' || f.root_cause === 'presentation')) + gapNote, guide].filter(Boolean).join('\n\n'));
        next = { id: ++candidateSeq, text: out.text, strategy, provider: out.provider };
      } else if (strategy === 'rebuild') {
        revisions++;
        rebuilt = true;
        const out = await generate('generator', [rebuildBlock(actionable, resolvedList) + gapNote, guide].filter(Boolean).join('\n\n'));
        next = { id: ++candidateSeq, text: out.text, strategy, provider: out.provider };
      } else {
        freshAttempts++;
        const out = await generate('generator', [freshChecklist(check(base.candidate.text).focus, base.findings), guide].filter(Boolean).join('\n\n'));
        next = { id: ++candidateSeq, text: out.text, strategy, provider: out.provider };
      }
      if (next.text.trim() === base.candidate.text.trim()) {
        // No change → a stalled round without spending an evaluation; next pass switches strategy.
        const now = tokensUsed();
        iterations.push({
          iteration: iterations.length, candidate: next.id, strategy, verdict: base.result.verdict, score: base.result.overall_score,
          delta: 0, llmReviewed: false, best: false, issues: [], resolved: [], introduced: [], reintroduced: [],
          stagnation: ['bản sửa không thay đổi'], rootCauses: {}, revision: next.revision, tokens: now - tokensBefore, costUsd: 0, ms: Date.now() - iterationStart,
        });
        trace?.event('review.no-change', { parent: input.parent, level: 'WARNING', metadata: { strategy } });
        tokensBefore = now;
        unchanged = true;
        continue;
      }
      candidate = next;
    } catch (err) {
      input.signal.throwIfAborted();
      failure = [failure, `Sửa bản thất bại: ${(err as Error).message}`].filter(Boolean).join(' · ');
      termination = 'revision_failed';
      break;
    }
  }

  // ── Result: always the best independently evaluated candidate ──
  const chosen = best ?? { candidate, llm: false, findings: [], result: decide({ scores: FULL, findings: [], threshold: config.threshold }) };
  const passed = chosen.result.verdict === 'PASS' && termination === 'passed';
  const status: ReviewStatus = passed ? 'validated'
    : chosen.result.critical_errors.length ? 'blocked'
    // unverified = no evaluation could complete and nothing objective is known against the draft.
    : termination === 'review_unavailable' && !chosen.llm && !chosen.findings.some(isBlocking) ? 'unverified'
    : 'quality_not_met';
  const unresolved = chosen.findings.filter(f => f.category !== 'disagreement');
  const escalations = passed ? [] : chosen.findings
    .filter(f => f.category === 'disagreement' || f.category === 'source' || (f.kind === 'interpretive' && isBlocking(f)))
    .map(f => `[${f.id}] ${f.explanation}`);
  const t = totals();
  const meta: ReviewMetadata = {
    status,
    quality: passed ? 'PASS' : 'QUALITY_NOT_MET',
    mode,
    verdict: chosen.result.verdict,
    score: chosen.llm ? chosen.result.overall_score : null,
    threshold: config.threshold,
    revisions, freshAttempts, termination,
    bestCandidate: chosen.candidate.id,
    candidates: candidateSeq + 1,
    review: { ...chosen.result, validated: passed },
    audit,
    iterations,
    issues: { resolved: [...everResolved.values()].map(f => `[${f.id}] ${f.explanation}`), unresolved: unresolved.map(f => `[${f.id}] ${f.explanation}`) },
    escalations,
    needsHumanReview: !passed,
    usage: { calls, totals: { ...t, costUsd: Math.round(t.costUsd * 1e6) / 1e6 } },
    durationMs: Date.now() - started,
    engineVersion: input.engineVersion,
    intent: plan?.intent,
    sufficiency: plan?.sufficiency,
    rootCause: passed ? null : dominantRoot(chosen.findings),
    failure,
    traceId: trace?.id,
  };
  trace?.event('review.done', { parent: input.parent, level: passed ? 'DEFAULT' : 'WARNING', metadata: { status, termination, score: meta.score, iterations: iterations.length, candidates: meta.candidates, tokens: t.input + t.output } });
  return { answer: chosen.candidate.text, provider: chosen.candidate.provider, meta };
}

/**
 * Text shown to the user. Never presents a failed interpretation as validated:
 *  - validated       → answer unchanged;
 *  - quality_not_met → best candidate + visible warning (QUALITY_NOT_MET);
 *  - unverified      → answer + warning that no independent evaluation completed;
 *  - blocked         → withheld (default) or answer + warning when AI_REVIEW_ON_BLOCK=mark.
 */
export function presentAnswer(out: PipelineOutput, onBlock: ReviewConfig['onBlock']): string {
  const { meta } = out;
  if (meta.status === 'validated') return out.answer;
  if (meta.status === 'blocked') {
    const reasons = (meta.review?.critical_errors ?? []).slice(0, 3).map(f => `- ${f.explanation}`).join('\n');
    const head = `⚠ Bản luận giải có lỗi đối chiếu lá số chưa được sửa sau ${meta.iterations.length} vòng kiểm định`;
    if (onBlock === 'withhold') return `${head}, nên hệ thống không hiển thị để tránh thông tin sai.\n${reasons}\n\nVui lòng thử hỏi lại.`;
    return `${out.answer}\n\n---\n${head}:\n${reasons}\n*Hãy đối chiếu lại với lá số trước khi dựa vào nội dung trên.*`;
  }
  if (meta.termination === 'knowledge_insufficient') {
    const score = meta.score === null ? '' : ` (${meta.score}/100, cần ${meta.threshold})`;
    const lim = meta.sufficiency?.limitation ?? 'tư liệu đã cấp không có quy tắc cần thiết cho phương pháp này.';
    return `${out.answer}\n\n---\n⚠ *Bản luận giải này chưa đạt ngưỡng kiểm định${score} vì thiếu tư liệu phương pháp, không phải vì chưa sửa đủ vòng. ${lim} Hãy xem như tham khảo.*`;
  }
  const why = meta.score === null
    ? 'chưa được bộ kiểm định độc lập xác nhận'
    : `chưa đạt ngưỡng kiểm định (${meta.score}/100, cần ${meta.threshold}) sau ${meta.iterations.length} vòng`;
  return `${out.answer}\n\n---\n⚠ *Bản luận giải này ${why}. Đây là bản tốt nhất đã được đánh giá — hãy xem như tham khảo.*`;
}

/** Minimal status safe for any client; full iteration history only when AI_REVIEW_EXPOSE=1. */
export function reviewEvent(meta: ReviewMetadata, expose: boolean) {
  const summary = {
    status: meta.status, quality: meta.quality, mode: meta.mode, score: meta.score, threshold: meta.threshold,
    revisions: meta.revisions, iterations: meta.iterations.length, termination: meta.termination, traceId: meta.traceId,
    intent: meta.intent?.primary, rootCause: meta.rootCause,
    firstPassScore: meta.iterations[0]?.llmReviewed ? meta.iterations[0].score : null,
  };
  return expose ? { ...summary, verdict: meta.verdict, review: meta.review, audit: meta.audit, history: meta.iterations, issues: meta.issues, escalations: meta.escalations, usage: meta.usage, failure: meta.failure } : summary;
}
