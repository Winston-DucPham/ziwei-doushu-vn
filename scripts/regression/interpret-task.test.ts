/**
 * Task-aware routing: intent → methodology → knowledge sufficiency → answer-first generation →
 * task-aware evaluation → root-cause recovery. Regression case: the 25/11/2026 onboarding question
 * (trace a17bd0be) that stayed at 76–79/100 after repeated refinement.
 */
import assert from 'node:assert/strict';
import { generateChart } from '../../lib/ziwei/algorithm';
import { dayAlmanac } from '../../lib/ziwei/almanac';
import { classifyIntent, sufficiency, methodPlan, hasLiuRiRules, type TaskPlan } from '../../lib/ai/intent';
import { checkTask, taskMetrics, ALMANAC_LABEL } from '../../lib/ai/review/task-check';
import { reviewConfig, type ReviewConfig, type AgentRole } from '../../lib/ai/review/config';
import { parseReview, type Scores } from '../../lib/ai/review/schema';
import { runReviewPipeline, presentAnswer, type CallAgent, type AgentCall } from '../../lib/ai/review/pipeline';
import { viPalace } from '../../lib/i18n/vi';
import { QUESTION, OLD_FIRST, OLD_FINAL, GOOD } from './fixtures/onboarding-2026-11-25';

const chart = generateChart({ year: 2001, month: 7, day: 25, hour: 1, gender: 'male' });
const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
const DAY = [{ solar: '2026-11-25' }];
const intent = classifyIntent(QUESTION, { days: DAY });
const almanac = [dayAlmanac(2026, 11, 25, chart.lunarInfo.yearBranch, intent.activity)];
const planFor = (knowledge = '', withAlmanac = true): TaskPlan =>
  methodPlan(intent, sufficiency(intent, { almanac: withAlmanac, knowledge, hasPeriodFacts: true }), chart, ['子女']);
const plan = planFor();
const blocking = (answer: string, p = plan) => checkTask({ plan: p, answer, chart, almanac }).filter(f => f.severity !== 'minor');

const tests: [string, () => Promise<void> | void][] = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);

// ── 1. intent classification ──
test('intent: date selection, fortune, compatibility, natal and combinations', () => {
  const cases: [string, Parameters<typeof classifyIntent>[1], string, string?][] = [
    [QUESTION, { days: DAY }, 'date_selection', 'work_start'],
    ['ngày 27/11 có phải ngày đẹp onboard k', { days: [{ solar: '2026-11-27' }] }, 'date_selection', 'work_start'],
    ['tháng 11 dương lịch ngày onboard công việc mới ngày nào tốt', { days: [{ solar: '2026-11-01' }, { solar: '2026-11-02' }] }, 'date_selection', 'work_start'],
    ['ngày 25/11 có tốt không', { days: DAY }, 'date_selection'],
    ['Chọn ngày khai trương cửa hàng tháng 12', {}, 'date_selection', 'business_open'],
    ['Ngày 3/1 chuyển nhà được không?', { days: [{ solar: '2027-01-03' }] }, 'date_selection', 'move'],
    ['Tháng 10 âm lịch của tôi thế nào?', { month: true }, 'fortune'],
    ['Năm 2027 sự nghiệp ra sao', { year: true }, 'fortune'],
    ['Tôi với anh ấy sinh 1999 có hợp tuổi không', {}, 'compatibility'],
    ['Luận cung Huynh Đệ của tôi', {}, 'natal'],
    ['Tính cách của tôi', {}, 'natal'],
  ];
  for (const [q, t, primary, activity] of cases) {
    const i = classifyIntent(q, t);
    assert.equal(i.primary, primary, q);
    if (activity) assert.equal(i.activity, activity, q);
  }
  assert.equal(classifyIntent('tháng 11 ngày nào tốt để onboard', { days: [{ solar: '2026-11-01' }, { solar: '2026-11-02' }] }).scope, 'range');
  const combined = classifyIntent('Ngày 25/11/2026 có tốt để cưới và hai người có hợp tuổi không?', { days: DAY });
  assert.ok(combined.kinds.includes('compatibility'));
  assert.deepEqual(sufficiency(combined, { almanac: true, knowledge: '', hasPeriodFacts: true }).missing, ['liuri_rules', 'other_chart']);
  assert.equal(intent.scope, 'single');
});

// ── 2/3. method selection + knowledge sufficiency ──
test('almanac (lịch vạn niên) facts for 25/11/2026 come from the calendar library, not an LLM', () => {
  const a = almanac[0];
  assert.equal(a.干支, '癸卯');
  assert.equal(a.建除.越, 'trực Định');
  assert.deepEqual([a.黄黑道.越, a.黄黑道.越类], ['Huyền Vũ', 'hắc đạo']);
  assert.equal(a.日冲.越, 'xung tuổi Dậu');
  assert.equal(a.日冲.冲用户生年, false, 'user born Tân Tỵ');
  assert.equal(a.事项!.结论, '仅相关项宜', '赴任 (taking up a post) is not listed; only 立券/交易 are');
});
test('sufficiency gate: approved Thiên Kỷ notes only lay out the daily palace → partial, explicit limitation', () => {
  const s = plan.sufficiency;
  assert.equal(s.status, 'partial');
  assert.deepEqual(s.missing, ['liuri_rules']);
  assert.match(s.limitation!, /chỉ có cách an cung lưu nhật/);
  assert.ok(!hasLiuRiRules('斗君起法：从斗君起子数到今年的年支，得今年一月……流月流日依次排出'), 'layout lecture is not a judging rule');
  assert.ok(hasLiuRiRules('流日化忌入命，当日宜守不宜进'));
  assert.equal(planFor('', false).sufficiency.status, 'insufficient', 'no almanac and no 流日 rules');
  const compat = classifyIntent('Tôi với anh ấy có hợp tuổi không');
  assert.deepEqual(sufficiency(compat, { almanac: false, knowledge: '', hasPeriodFacts: false }).missing, ['other_chart']);
});
test('method plan: date selection overrides the natal palace method; answer-first; limitation required', () => {
  assert.match(plan.generator, /本题是择日问题/);
  assert.match(plan.generator, /第一段直接回答/);
  assert.match(plan.generator, /六段宫位标题不适用/);
  assert.ok(plan.generator.includes('chỉ có cách an cung lưu nhật'));
  assert.match(plan.evaluator, /palace_relevance 在本题表示/);
  assert.match(plan.evaluator, /不得因未罗列无关宫位而扣分/);
  for (const p of ['命', '官禄', '子女', '父母', '仆役']) assert.ok(plan.relevantPalaces.includes(p), p);
  assert.ok(!plan.relevantPalaces.includes('兄弟') && !plan.relevantPalaces.includes('夫妻'));
  assert.equal(methodPlan(classifyIntent('Luận cung Huynh Đệ của tôi'), { status: 'sufficient', have: [], missing: [] }, chart).generator, '', 'natal questions keep the existing flow');
});

// ── 9. regression: the onboarding drafts ──
test('regression: old drafts (first and 79.5 final) fail the task check for method + off-task dominance', () => {
  for (const [name, draft] of [['first', OLD_FIRST], ['final', OLD_FINAL]] as const) {
    const f = blocking(draft);
    assert.ok(f.some(x => x.category === 'methodology' && x.root_cause === 'missing_methodology'), `${name}: no almanac method`);
    assert.ok(f.some(x => x.category === 'off_task'), `${name}: unrelated natal analysis dominates`);
  }
  const m = taskMetrics({ plan, answer: OLD_FINAL, chart });
  assert.ok(m.chars > 4000 && m.natalTopics.length >= 3);
});
test('regression: an answer-first, method-correct draft passes every task rule', () => {
  assert.deepEqual(checkTask({ plan, answer: GOOD, chart, almanac }), []);
  const m = taskMetrics({ plan, answer: GOOD, chart });
  assert.ok(m.answerFirst && m.citesAlmanac && m.statesLimitation && m.chars < plan.targetChars);
  assert.deepEqual(m.offTaskPalaces, []);
});
test('task check: not answering first, hiding the knowledge gap, wrong almanac facts', () => {
  const buried = GOOD.replace(/^\*\*【Luận giải】\*\*\n[^\n]+/, '**【Luận giải】**\nCung Mệnh của bạn có Tham Lang vượng, tính cách mạnh mẽ [Lá số · Mệnh].');
  assert.ok(blocking(buried).some(f => f.category === 'off_task' && f.root_cause === 'presentation'));
  const noGap = GOOD.replace(/Giới hạn phương pháp:[^\n]+/, '');
  assert.ok(blocking(noGap).some(f => f.category === 'methodology' && /giới hạn/.test(f.explanation)));
  const yellow = GOOD.replace('là ngày Quý Mão, trực Định, hắc đạo Huyền Vũ', 'là ngày Quý Mão, trực Thành, ngày hoàng đạo');
  const crit = blocking(yellow).filter(f => f.severity === 'critical');
  assert.deepEqual(crit.map(f => f.explanation).sort(), ['Sai trực: ngày này là trực Định.', 'Sai: ngày này là hắc đạo (Huyền Vũ).']);
  assert.deepEqual(blocking(GOOD.replace('Nếu có thể chọn ngày khác, hãy ưu tiên ngày hoàng đạo', 'Nếu có thể chọn ngày khác, hãy ưu tiên ngày hoàng đạo')).length, 0, 'advice about another day is not a claim');
});
test('precision: reject an empty verdict, accept a specific evidence limit', () => {
  const natal = methodPlan(classifyIntent('Luận cung Huynh Đệ'), { status: 'sufficient', have: [], missing: [] }, chart);
  for (const routed of [plan, natal]) {
    assert.ok(blocking('**【Luận giải】**\nCòn tùy hoàn cảnh.', routed).some(f => f.category === 'quality'));
  }
  assert.deepEqual(blocking('Lá số cho biết vị trí Thái Âm. Phần trích chưa đủ để kết luận bạn có chị gái.', natal), []);
});
test('evaluator root_cause: explicit values kept, otherwise derived from the category', () => {
  const r = parseReview(JSON.stringify({ verdict: 'REVISE', scores: S(8), findings: [
    { category: 'missing_factor', severity: 'major', explanation: 'Thiếu quy tắc luận lưu nhật', root_cause: 'missing_knowledge' },
    { category: 'off_task', severity: 'major', explanation: 'Luận cung Huynh Đệ' },
    { category: 'quality', severity: 'minor', explanation: 'x', root_cause: 'bogus' },
  ] }), 'reviewer');
  assert.deepEqual(r.findings.map(f => f.root_cause), ['missing_knowledge', 'missing_methodology', 'presentation']);
});

// ── pipeline: task-aware evaluation + root-cause recovery ──
function S(n: number): Scores { return { structural_accuracy: n, completeness: n, reasoning: n, palace_relevance: n, source_reliability: n, uncertainty: n }; }
const json = (score: number, findings: unknown[] = []) => JSON.stringify({ verdict: findings.length ? 'REVISE' : 'PASS', scores: S(score), findings });
const finding = (category: string, root: string, explanation: string) => ({ category, severity: 'major', kind: 'interpretive', explanation, evidence: 'x', suggestion: 'Sửa.', root_cause: root });

const LABELS = [ALMANAC_LABEL, '[Lá số · Lưu nhật]', '[Lá số · Lưu niên]', '[Lá số · Lưu nguyệt]', '[Lá số · Tiểu hạn]', '[Lá số · Đại hạn]', '[Lá số · Cách cục]', '[Lá số · Tuần/Triệt]',
  ...chart.palaces.map(p => `[Lá số · ${viPalace(p.name)}]`), '[Dataset v4 · Sự nghiệp]',
  // Labels the old (all-topics) retrieval supplied, so the old drafts are judged on the task rules alone.
  '[Dataset v4 · Thiên di]', '[Dataset v4 · Cha mẹ]', '[Dataset v4 · Bạn bè]', '[Dataset v4 · Tổng quan mệnh cách]', '[Thiên Kỷ · P03 · 00:12:58]'];
const CONFIG: ReviewConfig = { ...reviewConfig(env({ AI_REVIEW_MODE: 'review' })), timeoutMs: 10_000 };

function mock(gen: (n: number, call: AgentCall) => string, review: (call: AgentCall, n: number) => string) {
  const log: { role: AgentRole; call: AgentCall }[] = [];
  let g = 0, r = 0;
  const callAgent: CallAgent = async (role, call) => {
    log.push({ role, call });
    await new Promise(res => setTimeout(res, 2));
    const text = role === 'generator' ? gen(g++, call) : review(call, r++);
    return { text, provider: 'mock', info: { model: 'mock', usage: { input: 100, output: 10 } } };
  };
  return { callAgent, log };
}
const run = (callAgent: CallAgent, p: TaskPlan = plan, config: Partial<ReviewConfig> = {}) => runReviewPipeline({
  config: { ...CONFIG, ...config }, chart, question: QUESTION, messages: [{ role: 'user', content: QUESTION }], system: 'SYSTEM',
  chartBlock: '[Lá số]\n{}', knowledge: '[Dataset v4 · Sự nghiệp]\n事业', sourceLabels: LABELS, callAgent, signal: new AbortController().signal,
  task: { plan: p, almanac },
});

test('first pass: generator gets the task route; evaluators get task criteria; correct draft passes in one round', async () => {
  const m = mock(() => GOOD, () => json(9.5));
  const out = await run(m.callAgent);
  assert.equal(out.meta.status, 'validated');
  assert.equal(out.meta.iterations.length, 1);
  assert.equal(out.meta.intent?.primary, 'date_selection');
  assert.match(m.log[0].call.knowledge, /【任务路由】本题是择日问题/);
  assert.match(m.log[0].call.knowledge, /【篇幅】整篇答复控制在约 900/);
  const reviewers = m.log.filter(l => l.role === 'reviewer');
  assert.ok(reviewers.length === 2 && reviewers.every(l => /【本题评审口径】任务类型：择日/.test(l.call.knowledge)));
  assert.ok(reviewers.every(l => !l.call.knowledge.includes('【任务路由】')), 'evaluators never see generator instructions');
});
test('old-style draft is caught deterministically (no LLM evaluation spent) and fixed by a targeted revision', async () => {
  const m = mock(n => (n === 0 ? OLD_FINAL : GOOD), () => json(9.5));
  const out = await run(m.callAgent);
  assert.deepEqual(out.meta.iterations.map(i => [i.verdict, i.llmReviewed]), [['REVISE', false], ['PASS', true]]);
  assert.deepEqual(out.meta.iterations[0].rootCauses, { missing_methodology: 2 });
  assert.equal(out.meta.status, 'validated');
});
test('same missing_methodology twice → method correction (re-plan without the draft), not more patches', async () => {
  const m = mock(n => (n < 2 ? OLD_FINAL + `\n(r${n})` : GOOD), () => json(9.5));
  const out = await run(m.callAgent);
  assert.deepEqual(out.meta.iterations.map(i => i.strategy), ['initial', 'targeted', 'method']);
  const methodCall = m.log.filter(l => l.role === 'generator')[2].call.knowledge;
  assert.match(methodCall, /【方法纠正】/);
  assert.ok(!methodCall.includes('<draft>'), 'the off-task draft is not shown again');
  assert.equal(out.meta.status, 'validated');
});
test('same missing_knowledge twice → stop with an explicit limitation, not six revisions', async () => {
  const m = mock(n => GOOD + `\n(r${n})`, () => json(8.5, [finding('missing_factor', 'missing_knowledge', 'Không có quy tắc luận cát hung lưu nhật trong tư liệu.')]));
  const out = await run(m.callAgent);
  assert.equal(out.meta.termination, 'knowledge_insufficient');
  assert.equal(out.meta.iterations.length, 2);
  assert.equal(out.meta.status, 'quality_not_met');
  assert.equal(out.meta.rootCause, 'missing_knowledge');
  const revision = m.log.filter(l => l.role === 'generator')[1].call.knowledge;
  assert.match(revision, /不要编造或硬补/);
  assert.ok(!/审核意见：\n- \[I\d+\] \(major\/missing_factor\) Không có quy tắc/.test(revision), 'not sent as an item to fix');
  const shown = presentAnswer(out, 'withhold');
  assert.match(shown, /thiếu tư liệu phương pháp, không phải vì chưa sửa đủ vòng/);
  assert.match(shown, /chỉ có cách an cung lưu nhật/);
});
test('insufficient knowledge up front (no almanac, no rules) → at most one revision', async () => {
  const p = planFor('', false);
  const m = mock(n => GOOD.replace(/ \[Lịch pháp · Trạch nhật\]/g, '') + `\n(r${n})`, () => json(8, [finding('reasoning', 'unsupported_interpretation', `Suy luận yếu`)]));
  const out = await run(m.callAgent, p, { minImprovement: 0 });
  assert.equal(out.meta.revisions, 1);
  assert.equal(out.meta.termination, 'knowledge_insufficient');
  assert.equal(out.meta.sufficiency?.status, 'insufficient');
});
test('publication gate unchanged: a task-correct draft still needs ≥90 from independent evaluators', async () => {
  const m = mock(n => GOOD + `\n(r${n})`, () => json(8.8));
  const out = await run(m.callAgent, plan, { maxRevisions: 1, maxFresh: 0, minImprovement: 0 });
  assert.equal(out.meta.status, 'quality_not_met');
  assert.equal(out.meta.quality, 'QUALITY_NOT_MET');
  assert.ok(out.meta.score! < 90);
});

let finished = false;
process.on('exit', () => { if (!finished) { console.error('interpret-task: exited early'); process.exitCode = 1; } });
async function main() {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); } catch (err) { failed++; console.error(`✗ ${name}\n`, err); }
  }
  finished = true;
  if (failed) { console.error(`interpret-task: ${failed}/${tests.length} failed`); process.exit(1); }
  console.log(`interpret-task passed (${tests.length} tests)`);
}
void main();
