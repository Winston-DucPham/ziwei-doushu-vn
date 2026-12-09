/**
 * First-pass quality benchmark for task routing.
 *
 *   npx tsx scripts/bench/first-pass.mts            # offline: prompt routing + deterministic task gate (no LLM calls)
 *   npx tsx scripts/bench/first-pass.mts --live     # live: POST each case to a running dev server with review on
 *        [--url http://localhost:3000] [--runs 3]   #   (start it with AI_REVIEW_EXPOSE=1 to get per-iteration scores)
 *
 * Live mode spends real provider calls (Claude Code / Codex quota). Run it once on the old commit and once on
 * the new one with identical cases and compare first-pass score, iterations, tokens and latency.
 * Baseline from local traces (old pipeline, 25/11 onboarding): first LLM score 76.5 (3c571a65) and 78
 * (a17bd0be, after a deterministic block), best 79.5 after 5 revisions, 38.6k output tokens, $1.76.
 */
import { generateChart } from '../../lib/ziwei/algorithm';
import { dayAlmanac } from '../../lib/ziwei/almanac';
import { classifyIntent, sufficiency, methodPlan } from '../../lib/ai/intent';
import { checkTask, taskMetrics } from '../../lib/ai/review/task-check';
import { QUESTION, OLD_FIRST, OLD_FINAL, GOOD } from '../regression/fixtures/onboarding-2026-11-25';

const chart = generateChart({ year: 2001, month: 7, day: 25, hour: 1, gender: 'male' });
const CASES = [
  { name: 'onboard-25-11', question: '25/11/2026 này có phải ngày tốt để onboard không' },
  { name: 'onboard-27-11', question: 'ngày 27/11/2026 có phải ngày đẹp onboard k' },
  { name: 'onboard-month', question: 'tháng 12 dương lịch năm 2026 ngày onboard công việc mới ngày nào tốt' },
  { name: 'huynh-de', question: 'Luận cung Huynh Đệ của tôi' },
];
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };

if (!process.argv.includes('--live')) {
  const intent = classifyIntent(QUESTION, { days: [{ solar: '2026-11-25' }] });
  const plan = methodPlan(intent, sufficiency(intent, { almanac: true, knowledge: '', hasPeriodFacts: true }), chart, ['子女']);
  const almanac = [dayAlmanac(2026, 11, 25, chart.lunarInfo.yearBranch, intent.activity)];
  console.log('Routing', { intent: intent.primary, activity: intent.activity, sufficiency: plan.sufficiency.status, missing: plan.sufficiency.missing });
  console.log('Offline replay: historical drafts vs. a hand-written reference. No new model score is measured.');
  for (const [name, draft] of Object.entries({ 'old first draft': OLD_FIRST, 'old best (79.5)': OLD_FINAL, 'answer-first reference': GOOD })) {
    const m = taskMetrics({ plan, answer: draft, chart });
    const f = checkTask({ plan, answer: draft, chart, almanac }).filter(x => x.severity !== 'minor');
    console.log(`\n${name}: ${m.chars} chars · answer-first ${m.answerFirst} · almanac ${m.citesAlmanac} · limitation ${m.statesLimitation} · natal-only ${Math.round(m.natalShare * 100)}% · off-task ${[...m.offTaskPalaces, ...m.natalTopics].join(', ') || '—'}`);
    console.log(`  task gate: ${f.length ? f.map(x => `${x.severity}/${x.category}(${x.root_cause})`).join(', ') : 'pass'}`);
  }
} else {
  const url = arg('--url') ?? 'http://localhost:3000';
  const runs = Number(arg('--runs') ?? 1);
  const rows = [];
  for (const c of CASES.filter(c => !arg('--case') || c.name === arg('--case'))) for (let r = 0; r < runs; r++) {
    const t0 = Date.now();
    const res = await fetch(`${url}/api/interpret`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chart, review: true, messages: [{ role: 'user', content: c.question }] }) });
    let review: Record<string, any> | undefined;
    for (const line of (await res.text()).split('\n\n')) {
      if (!line.startsWith('data: {')) continue;
      const ev = JSON.parse(line.slice(6));
      if (ev.review) review = ev.review;
    }
    const first = review?.history?.[0];
    rows.push({ case: c.name, run: r + 1, intent: review?.intent, firstPassScore: review?.firstPassScore ?? (first?.llmReviewed ? first.score : null), firstPassIteration: first?.iteration ?? null,
      status: review?.status, score: review?.score, iterations: review?.iterations, termination: review?.termination, rootCause: review?.rootCause,
      tokens: review?.usage ? review.usage.totals.input + review.usage.totals.output : null, seconds: Math.round((Date.now() - t0) / 100) / 10 });
  }
  console.table(rows);
  const pct = (p: number) => { const s = rows.map(r => r.seconds).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  console.log({ firstPassAcceptance: rows.filter(r => r.iterations === 1 && r.status === 'validated').length / rows.length, p50: pct(0.5), p95: pct(0.95) });
}
