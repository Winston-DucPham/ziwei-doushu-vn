/**
 * Structured contracts for the interpretation review pipeline + the deterministic quality gate.
 *
 * LLM agents return JSON; nothing here trusts free-form text. `parseReview` validates and
 * normalises the reviewer output, `decide` turns findings + scores into PASS / REVISE / BLOCK
 * with no model involvement, so the same inputs always give the same decision.
 */

export type Verdict = 'PASS' | 'REVISE' | 'BLOCK';
export type Severity = 'critical' | 'major' | 'minor';
export type FindingCategory =
  | 'structural'          // star placement, brightness, Tứ Hóa, Tuần/Triệt, palace relations
  | 'missing_factor'      // omitted star, interaction, tam phương tứ chính, palace dimension
  | 'unsupported_claim'   // conclusion not backed by chart or sources
  | 'reasoning'           // contradiction, overgeneralisation, misapplied rule
  | 'quality'             // superficial, generic, excessive practical advice
  | 'source'              // fabricated / misattributed citation
  | 'disagreement'        // interpretive difference (never objective)
  | 'off_task'            // does not answer the question asked / unrelated analysis dominates
  | 'methodology';        // wrong domain method (e.g. natal reading instead of date selection)

/**
 * Why a finding exists — drives recovery. Only `calculation`, `omission`, `unsupported_interpretation` and
 * `presentation` are fixable by editing the draft; `missing_methodology` needs a re-plan and
 * `missing_knowledge` needs evidence that revisions cannot invent.
 */
export type RootCause = 'calculation' | 'unsupported_interpretation' | 'omission' | 'missing_methodology' | 'missing_knowledge' | 'presentation';
export const ROOT_CAUSES: RootCause[] = ['calculation', 'unsupported_interpretation', 'omission', 'missing_methodology', 'missing_knowledge', 'presentation'];
const DEFAULT_ROOT: Record<FindingCategory, RootCause> = {
  structural: 'calculation', source: 'calculation', missing_factor: 'omission', unsupported_claim: 'unsupported_interpretation',
  reasoning: 'unsupported_interpretation', disagreement: 'unsupported_interpretation', quality: 'presentation',
  off_task: 'missing_methodology', methodology: 'missing_methodology',
};
export type FindingOrigin = 'deterministic' | 'reviewer' | 'critic';

/** What the finder claims the chart actually says — re-checked against the engine before use. */
export interface ChartFact {
  palace: string;          // Hán or Vietnamese palace name
  star?: string;           // Hán or Vietnamese star name
  si_hua?: string;         // 禄/权/科/忌 or Lộc/Quyền/Khoa/Kỵ
  brightness?: string;     // 庙…陷 or Miếu…Hãm
  present?: boolean;       // default true; false = "this star is NOT in that palace"
}

export interface Finding {
  id: string;
  category: FindingCategory;
  severity: Severity;
  /** objective = verifiable against chart/sources; interpretive = school / judgement difference. */
  kind: 'objective' | 'interpretive';
  origin: FindingOrigin;
  claim?: string;          // quoted fragment of the interpretation
  evidence: string;        // chart fact / source label backing the finding
  explanation: string;
  suggestion: string;
  chart_fact?: ChartFact;
  source_ref?: string;
  root_cause: RootCause;
}

export const DIMENSIONS = ['structural_accuracy', 'completeness', 'reasoning', 'palace_relevance', 'source_reliability', 'uncertainty'] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type Scores = Record<Dimension, number>;

/** Weights in percent; sum = 100. */
export const WEIGHTS: Scores = {
  structural_accuracy: 25, completeness: 25, reasoning: 20, palace_relevance: 15, source_reliability: 10, uncertainty: 5,
};

export interface Comparison {
  shared_conclusions: string[];
  contradictions: string[];
  school_differences: string[];
}

/** Evaluator's verdict on an issue reported in an earlier iteration (by stable issue id). */
export interface PreviousIssueStatus { id: string; status: 'resolved' | 'unresolved'; note?: string }

/** Raw agent review after schema validation (before gate). */
export interface AgentReview {
  verdict: Verdict;        // advisory only — the gate decides
  scores: Scores;          // 0–10 per dimension
  findings: Finding[];
  comparison?: Comparison; // critic only
  previous: PreviousIssueStatus[];
}

export interface ReviewResult {
  verdict: Verdict;
  overall_score: number;
  scores: Scores;
  critical_errors: Finding[];
  missing_factors: Finding[];
  unsupported_claims: Finding[];
  interpretation_disagreements: Finding[];
  other_findings: Finding[];
  /** Reviewer findings dropped because their stated chart fact contradicts the engine. */
  rejected_findings: (Finding & { rejected_because: string })[];
  revision_instructions: string[];
  comparison?: Comparison;
  agent_verdict?: Verdict;
  validated: boolean;
}

// ─── Parsing ────────────────────────────────────────────────────────────────

export class SchemaError extends Error {}

const VERDICTS: Verdict[] = ['PASS', 'REVISE', 'BLOCK'];
const SEVERITIES: Severity[] = ['critical', 'major', 'minor'];
const CATEGORIES: FindingCategory[] = ['structural', 'missing_factor', 'unsupported_claim', 'reasoning', 'quality', 'source', 'disagreement', 'off_task', 'methodology'];
/** Root cause for a finding: the agent's explicit value when valid, else derived from its category. */
export const rootCauseOf = (category: FindingCategory, given?: unknown): RootCause =>
  ROOT_CAUSES.includes(given as RootCause) ? given as RootCause : DEFAULT_ROOT[category];

/** Extract the first JSON object from model text (tolerates ```json fences and prose around it). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new SchemaError('không tìm thấy JSON');
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch (err) {
    throw new SchemaError(`JSON không hợp lệ: ${(err as Error).message}`);
  }
}

const str = (v: unknown, max = 1200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown) => (Array.isArray(v) ? v.map(x => str(x, 600)).filter(Boolean).slice(0, 20) : []);

function parseChartFact(v: unknown): ChartFact | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const palace = str(o.palace, 40);
  if (!palace) return undefined;
  return {
    palace,
    star: str(o.star, 40) || undefined,
    si_hua: str(o.si_hua, 10) || undefined,
    brightness: str(o.brightness, 10) || undefined,
    present: typeof o.present === 'boolean' ? o.present : undefined,
  };
}

export function parseFinding(v: unknown, origin: FindingOrigin, index: number): Finding {
  if (!v || typeof v !== 'object') throw new SchemaError(`finding[${index}] không phải object`);
  const o = v as Record<string, unknown>;
  const category = o.category as FindingCategory;
  const severity = o.severity as Severity;
  if (!CATEGORIES.includes(category)) throw new SchemaError(`finding[${index}].category không hợp lệ: ${String(o.category)}`);
  if (!SEVERITIES.includes(severity)) throw new SchemaError(`finding[${index}].severity không hợp lệ: ${String(o.severity)}`);
  const explanation = str(o.explanation);
  if (!explanation) throw new SchemaError(`finding[${index}].explanation trống`);
  let kind: Finding['kind'] = o.kind === 'objective' ? 'objective' : 'interpretive';
  if (category === 'disagreement') kind = 'interpretive';
  // Only objectively verifiable chart/source errors may be critical; opinions are capped at major.
  const capped: Severity = severity === 'critical' && (kind !== 'objective' || !['structural', 'source'].includes(category)) ? 'major' : severity;
  return {
    id: str(o.id, 40) || `${origin}-${index + 1}`,
    category, severity: capped, kind, origin,
    claim: str(o.claim, 600) || undefined,
    evidence: str(o.evidence),
    explanation,
    suggestion: str(o.suggestion),
    chart_fact: parseChartFact(o.chart_fact),
    source_ref: str(o.source_ref, 200) || undefined,
    root_cause: rootCauseOf(category, o.root_cause),
  };
}

/** Validate an agent's JSON review. Throws SchemaError on any contract violation. */
export function parseReview(text: string, origin: FindingOrigin): AgentReview {
  const raw = extractJson(text);
  if (!raw || typeof raw !== 'object') throw new SchemaError('review không phải object');
  const o = raw as Record<string, unknown>;
  const verdict = o.verdict as Verdict;
  if (!VERDICTS.includes(verdict)) throw new SchemaError(`verdict không hợp lệ: ${String(o.verdict)}`);
  const s = o.scores as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object') throw new SchemaError('thiếu scores');
  const scores = {} as Scores;
  for (const d of DIMENSIONS) {
    const n = s[d];
    if (typeof n !== 'number' || !Number.isFinite(n)) throw new SchemaError(`scores.${d} phải là số`);
    if (n < 0 || n > 10) throw new SchemaError(`scores.${d} ngoài khoảng 0–10`);
    scores[d] = n;
  }
  if (!Array.isArray(o.findings)) throw new SchemaError('findings phải là mảng');
  const findings = o.findings.slice(0, 40).map((f, i) => parseFinding(f, origin, i));
  let comparison: Comparison | undefined;
  if (o.comparison && typeof o.comparison === 'object') {
    const c = o.comparison as Record<string, unknown>;
    comparison = { shared_conclusions: strList(c.shared_conclusions), contradictions: strList(c.contradictions), school_differences: strList(c.school_differences) };
  }
  const previous: PreviousIssueStatus[] = Array.isArray(o.previous) ? o.previous.slice(0, 40).flatMap(p => {
    if (!p || typeof p !== 'object') return [];
    const x = p as Record<string, unknown>;
    const id = str(x.id, 40);
    if (!id || (x.status !== 'resolved' && x.status !== 'unresolved')) return [];
    return [{ id, status: x.status, note: str(x.note, 300) || undefined }];
  }) : [];
  return { verdict, scores, findings, comparison, previous };
}

/**
 * Stable identity of an issue across iterations: chart fact when present (objective),
 * otherwise category + normalised claim / explanation prefix.
 */
export function fingerprint(f: Finding): string {
  const c = f.chart_fact;
  if (c) return [f.category, c.palace, c.star, c.si_hua, c.brightness, c.present].map(x => String(x ?? '').toLowerCase()).join('|');
  const text = (f.claim || f.explanation).toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60);
  return `${f.category}|${text}`;
}

// ─── Quality gate ───────────────────────────────────────────────────────────

/** Weighted 0–100 score, rounded to one decimal. */
export function weightedScore(scores: Scores): number {
  const total = DIMENSIONS.reduce((sum, d) => sum + (scores[d] / 10) * WEIGHTS[d], 0);
  return Math.round(total * 10) / 10;
}

/** Which dimension a finding category drags down when the agent forgot to. */
const CATEGORY_DIMENSION: Record<FindingCategory, Dimension> = {
  structural: 'structural_accuracy', missing_factor: 'completeness', unsupported_claim: 'reasoning',
  reasoning: 'reasoning', quality: 'palace_relevance', source: 'source_reliability', disagreement: 'uncertainty',
  off_task: 'palace_relevance', methodology: 'completeness',
};
/** Upper bound for a dimension score when an unresolved finding of that severity exists. */
const SEVERITY_CAP: Record<Severity, number> = { critical: 3, major: 7, minor: 9.5 };

export interface GateInput {
  scores: Scores;
  findings: Finding[];
  rejected?: ReviewResult['rejected_findings'];
  comparison?: Comparison;
  agentVerdict?: Verdict;
  threshold: number;
}

/**
 * Deterministic decision:
 *  - any critical finding (objective chart / source error) → BLOCK, regardless of score;
 *  - any major finding, or weighted score < threshold → REVISE;
 *  - otherwise PASS.
 * Dimension scores are capped by the worst unresolved finding in that dimension, so a
 * reviewer cannot hand out 10/10 while listing a structural error.
 */
export function decide(input: GateInput): ReviewResult {
  const scores = { ...input.scores };
  for (const f of input.findings) {
    const d = CATEGORY_DIMENSION[f.category];
    scores[d] = Math.min(scores[d], SEVERITY_CAP[f.severity]);
  }
  const overall = weightedScore(scores);
  const critical = input.findings.filter(f => f.severity === 'critical');
  const major = input.findings.filter(f => f.severity === 'major');
  const veto = input.rejected?.length && !input.findings.length ? undefined : input.agentVerdict;
  const verdict: Verdict = critical.length || veto === 'BLOCK' ? 'BLOCK'
    : major.length || veto === 'REVISE' || overall < Math.max(90, input.threshold) ? 'REVISE' : 'PASS';
  const order: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };
  const actionable = input.findings.filter(f => f.suggestion && f.category !== 'disagreement')
    .sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    verdict,
    overall_score: overall,
    scores,
    critical_errors: critical,
    missing_factors: input.findings.filter(f => f.severity !== 'critical' && f.category === 'missing_factor'),
    unsupported_claims: input.findings.filter(f => f.severity !== 'critical' && f.category === 'unsupported_claim'),
    interpretation_disagreements: input.findings.filter(f => f.category === 'disagreement'),
    other_findings: input.findings.filter(f => f.severity !== 'critical' && !['missing_factor', 'unsupported_claim', 'disagreement'].includes(f.category)),
    rejected_findings: input.rejected ?? [],
    revision_instructions: [...new Set(actionable.map(f => `[${f.severity}] ${f.suggestion}`))].slice(0, 15),
    comparison: input.comparison,
    agent_verdict: input.agentVerdict,
    validated: verdict === 'PASS',
  };
}
