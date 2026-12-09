/**
 * /api/interpret with the review pipeline enabled, end to end through the real route and a fake
 * `claude` CLI (generator answers / reviewer JSON chosen from the system prompt).
 * Checks SSE compatibility: same `delta` / `sources` / `[DONE]` contract, extra `stage` / `review`
 * events ignored by readAnswer, and AI_REVIEW_MODE unset keeps the old token streaming.
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import Module from 'node:module';
import path from 'node:path';
import { generateChart } from '../../lib/ziwei/algorithm';
import { readAnswer } from '../../lib/ai/read-answer';
import { VALID } from './fixtures/huynh-de-2001';

async function main() {
  const cwd = process.cwd();
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ziwei-review-route-'));
  try {
    for (const asset of ['README.md', 'research']) await symlink(path.join(cwd, asset), path.join(tmp, asset));
    process.chdir(tmp);
    const bin = path.join(tmp, 'fake-claude');
    const answerFile = path.join(tmp, 'answer.txt');
    const logFile = path.join(tmp, 'calls.log');
    Object.assign(process.env, {
      AI_PROVIDER: 'claude-code', AI_FALLBACK: '', TRACE_FILE: '0', LANGFUSE_PUBLIC_KEY: '', DATASET_V4_AUTO_DOWNLOAD: '0',
      CLAUDE_CODE_BIN: bin, AI_REVIEWER_MODEL: 'reviewer-model-x',
    });
    const { datasetKey } = await import('../../lib/ai/dataset-v4');
    const chart = generateChart({ year: 2001, month: 7, day: 25, hour: 1, gender: 'male' });
    const cache = path.join(tmp, 'data/dataset-v4/cache');
    await mkdir(cache, { recursive: true });
    await writeFile(path.join(cache, datasetKey(chart) + '.json'), JSON.stringify({ k: datasetKey(chart), c: { family: '太阴落陷遇截空，手足缘薄。' } }));
    await writeFile(answerFile, VALID);
    await writeFile(bin, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv;
const system = args[args.indexOf('--system-prompt') + 1];
const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : '';
const reviewer = system.includes('独立审核员');
fs.appendFileSync(${JSON.stringify(logFile)}, (reviewer ? 'reviewer' : 'generator') + ':' + model + '\\n');
const text = reviewer
  ? JSON.stringify({ verdict: 'PASS', scores: { structural_accuracy: 10, completeness: 9.5, reasoning: 9.5, palace_relevance: 9.5, source_reliability: 10, uncertainty: 10 }, findings: [] })
  : fs.readFileSync(${JSON.stringify(answerFile)}, 'utf8');
for (const part of text.match(/[\\s\\S]{1,200}/g)) console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: part } } }));
console.log(JSON.stringify({ type: 'result', usage: { input_tokens: 10, output_tokens: 5 }, total_cost_usd: 0.01 }));
`, { mode: 0o755 });

    const testModules = path.join(tmp, 'node_modules');
    await mkdir(path.join(testModules, 'server-only'), { recursive: true });
    await writeFile(path.join(testModules, 'server-only/index.js'), '');
    process.env.NODE_PATH = [testModules, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
    (Module as typeof Module & { _initPaths(): void })._initPaths();
    const { POST } = await import('../../app/api/interpret/route');
    const ask = () => POST(new Request('http://localhost/api/interpret', {
      method: 'POST', body: JSON.stringify({ chart, messages: [{ role: 'user', content: 'Luận cung Huynh Đệ của tôi' }] }),
    }));
    const events = (raw: string) => raw.split('\n\n').filter(Boolean).map(l => l.slice(6)).filter(l => l !== '[DONE]').map(l => JSON.parse(l));

    // 1. Review mode, valid answer → validated, single final delta, same SSE contract.
    process.env.AI_REVIEW_MODE = 'review';
    let res = await ask();
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('x-trace-id'));
    let raw = await res.text();
    assert.ok(raw.endsWith('data: [DONE]\n\n'));
    let ev = events(raw);
    const deltas = ev.filter(e => e.delta);
    assert.equal(deltas.length, 1);
    assert.equal(deltas[0].delta.text, VALID);
    assert.ok(deltas[0].sources['[Lá số · Huynh Đệ]'] && deltas[0].sources['[Dataset v4 · Huynh đệ]'] && deltas[0].sources['[Lá số · Tuần/Triệt]']);
    assert.deepEqual(ev.filter(e => e.stage).map(e => e.stage), ['generating', 'checking', 'reviewing']);
    const review = ev.find(e => e.review).review;
    assert.equal(review.status, 'validated');
    assert.equal(review.score, 97); // 25 + 23.75 + 19 + 14.25 + 10 + 5
    assert.equal(review.findings, undefined, 'findings must not leak without AI_REVIEW_EXPOSE');
    let text = '';
    for await (const t of readAnswer(new Response(raw).body!)) text += t;
    assert.equal(text, VALID, 'readAnswer (frontend) sees exactly the answer');
    const { readFileSync, writeFileSync } = await import('node:fs');
    const calls = readFileSync(logFile, 'utf8').trim().split('\n');
    assert.deepEqual(calls.sort(), ['generator:', 'reviewer:reviewer-model-x', 'reviewer:reviewer-model-x'], 'per-agent model, 2 parallel lanes');

    // 2. Wrong star placement that never gets fixed → BLOCK, withheld, debug details only when exposed.
    writeFileSync(answerFile, VALID.replace('Thái Âm hãm tọa thủ cung Huynh Đệ', 'Thái Âm hãm tọa thủ cung Phu Thê'));
    writeFileSync(logFile, '');
    process.env.AI_REVIEW_EXPOSE = '1';
    raw = await (await ask()).text();
    ev = events(raw);
    const shown = ev.filter(e => e.delta).map(e => e.delta.text).join('');
    assert.match(shown, /không hiển thị/);
    assert.ok(!shown.includes('cung Phu Thê,'));
    const blocked = ev.find(e => e.review).review;
    assert.equal(blocked.status, 'blocked');
    assert.ok(blocked.review.critical_errors.length >= 1);
    assert.ok(!readFileSync(logFile, 'utf8').includes('reviewer'), 'objective errors skip the LLM reviewer');
    delete process.env.AI_REVIEW_EXPOSE;

    // 3. Mode off → original token streaming, no review events (backward compatibility).
    process.env.AI_REVIEW_ALLOW_CLIENT = '1';
    process.env.AI_REVIEW_MODE = 'off';
    writeFileSync(answerFile, VALID);
    raw = await (await ask()).text();
    ev = events(raw);
    assert.ok(ev.filter(e => e.delta).length > 1, 'streams in chunks as before');
    assert.ok(!ev.some(e => e.review || e.stage));
    // 4. UI toggle: request `review` overrides the env default both ways, unless locked; GET reports the default.
    const { GET } = await import('../../app/api/interpret/route');
    assert.deepEqual(await GET().json(), { review: 'off', locked: false });
    const askWith = (review: boolean) => POST(new Request('http://localhost/api/interpret', {
      method: 'POST', body: JSON.stringify({ chart, review, messages: [{ role: 'user', content: 'Luận cung Huynh Đệ của tôi' }] }),
    }));
    ev = events(await (await askWith(true)).text());
    assert.equal(ev.find(e => e.review)?.review.status, 'validated', 'toggle on → reviewed although env is off');
    process.env.AI_REVIEW_MODE = 'review';
    ev = events(await (await askWith(false)).text());
    assert.ok(!ev.some(e => e.review) && ev.filter(e => e.delta).length > 1, 'toggle off → plain streaming although env is on');
    process.env.AI_REVIEW_ALLOW_CLIENT = '0';
    assert.deepEqual(await GET().json(), { review: 'review', locked: true });
    ev = events(await (await askWith(false)).text());
    assert.ok(ev.some(e => e.review), 'locked server ignores the toggle');
    delete process.env.AI_REVIEW_ALLOW_CLIENT;
    console.log('interpret-review-route passed');
  } finally {
    process.chdir(cwd);
    delete process.env.AI_REVIEW_MODE;
    await rm(tmp, { recursive: true, force: true });
  }
}
main().catch(err => { console.error(err); process.exit(1); });
