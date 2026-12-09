/**
 * Route-level regression for the 25/11 onboarding question: what the generator actually receives.
 * (The year is written out so the test does not depend on today's date.)
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import Module from 'node:module';
import path from 'node:path';
import { generateChart } from '../../lib/ziwei/algorithm';

async function main() {
  const cwd = process.cwd();
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ziwei-task-route-'));
  try {
    for (const asset of ['README.md', 'research']) await symlink(path.join(cwd, asset), path.join(tmp, asset));
    process.chdir(tmp);
    const promptFile = path.join(tmp, 'prompt.txt');
    Object.assign(process.env, {
      AI_PROVIDER: 'claude-code', AI_FALLBACK: '', TRACE_FILE: '0', LANGFUSE_PUBLIC_KEY: '', DATASET_V4_AUTO_DOWNLOAD: '0',
      AI_REVIEW_MODE: 'off', CLAUDE_CODE_BIN: path.join(tmp, 'fake-claude'),
    });
    const cache = path.join(tmp, 'data/dataset-v4/cache');
    await mkdir(cache, { recursive: true });
    const k = '2001-07-25-1-male';
    await writeFile(path.join(cache, k + '.json'), JSON.stringify({ k, c: {
      career: '事业测试原文：七杀在官禄。', love: '感情测试原文。', friends: '交友测试原文。', parents: '父母测试原文。', overview: '总览测试原文。',
    } }));
    await writeFile(process.env.CLAUDE_CODE_BIN!, `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(promptFile)}, process.argv[process.argv.indexOf('--system-prompt') + 1]);
require('node:fs').writeFileSync(${JSON.stringify(path.join(tmp, 'transcript.txt'))}, require('node:fs').readFileSync(0));
const text = 'Ngày này dùng được nhưng nên dè dặt [Lịch pháp · Trạch nhật] [Lá số · Lưu niên].';
console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } }));
`, { mode: 0o755 });
    const testModules = path.join(tmp, 'node_modules');
    await mkdir(path.join(testModules, 'server-only'), { recursive: true });
    await writeFile(path.join(testModules, 'server-only', 'index.js'), '');
    process.env.NODE_PATH = [testModules, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
    (Module as typeof Module & { _initPaths(): void })._initPaths();
    const { POST } = await import('../../app/api/interpret/route');

    const chart = generateChart({ year: 2001, month: 7, day: 25, hour: 1, gender: 'male' });
    chart.palaces[0].stars.push({ name: 'FORGED_STAR', type: 'major' });
    const response = await POST(new Request('http://localhost/api/interpret', {
      // mode 'summary' = the Insight panel's general box, where the regression happened (it reads every topic).
      method: 'POST', body: JSON.stringify({ chart, mode: 'summary', messages: [{ role: 'user', content: '25/11/2026 này có phải ngày tốt để onboard k?' }] }),
    }));
    const sse = await response.text();
    const prompt = await readFile(promptFile, 'utf8');

    assert.equal(await readFile(path.join(tmp, 'transcript.txt'), 'utf8'), '25/11/2026 này có phải ngày tốt để nhận việc không?');
    // Method selection: date-selection route, answer-first, natal palace format switched off.
    assert.match(prompt, /【任务路由】本题是择日问题/);
    assert.match(prompt, /第一段直接回答：所问日期是否适合「nhận việc/);
    // Almanac facts for the asked day are in the chart block.
    const facts = JSON.parse(prompt.split('[Lá số]\n')[1].split('\n\n')[0]);
    assert.ok(!prompt.includes('FORGED_STAR'));
    const day = facts.solarTiming.days[0];
    assert.equal(day.日化与事项宫.事项宫, '官禄');
    assert.ok(day.日化与事项宫.落点.some((p: { 化: string; 关系: string }) => p.化 === '忌' && p.关系 === '三合'));
    assert.equal(day.solar, '2026-11-25');
    assert.equal(day.dayPalace, '子女');
    assert.equal(day.择日.建除.越, 'trực Định');
    assert.equal(day.择日.黄黑道.越类, 'hắc đạo');
    assert.equal(day.择日.事项.结论, '仅相关项宜');
    // Knowledge: only the activity's natal topic, no layout lectures, explicit gap.
    assert.ok(prompt.includes('事业测试原文'));
    for (const unrelated of ['感情测试原文', '交友测试原文', '父母测试原文', '总览测试原文']) assert.ok(!prompt.includes(unrelated), unrelated);
    assert.ok(!prompt.includes('斗君起法'), 'no 斗君/流日 layout lecture when the engine supplies the day facts');
    assert.ok(prompt.includes('chỉ có cách an cung lưu nhật'), 'sufficiency gate limitation reaches the generator');
    // Citations: almanac and year-layer labels are real sources (no false "fabricated source").
    const event = JSON.parse(sse.split('\n\n')[0].slice(6));
    assert.ok(event.sources['[Lịch pháp · Trạch nhật]'].excerpt.includes('玄武'));
    assert.ok(event.sources['[Lá số · Lưu niên]'], 'year transforms inside month timing are citable as Lưu niên');

    // Natal question: unchanged flow, no task route.
    await POST(new Request('http://localhost/api/interpret', {
      method: 'POST', body: JSON.stringify({ chart, messages: [{ role: 'user', content: 'Luận cung Huynh Đệ của tôi' }] }),
    })).then(r => r.text());
    assert.ok(!(await readFile(promptFile, 'utf8')).includes('【任务路由】'));
    const before = await readFile(promptFile, 'utf8');
    process.env.AI_ALMANAC = '0';
    const limited = await POST(new Request('http://localhost/api/interpret', {
      method: 'POST', body: JSON.stringify({ chart, messages: [{ role: 'user', content: 'Ngày 25/11/2026 nhận việc có tốt không?' }] }),
    }));
    const result = await limited.text();
    assert.match(result, /knowledge_insufficient/);
    assert.match(result, /"iterations":0/);
    assert.equal(await readFile(promptFile, 'utf8'), before, 'no model invocation for missing methodology');
    console.log('interpret-task-route passed');
  } finally {
    process.chdir(cwd);
    await rm(tmp, { recursive: true, force: true });
  }
}
void main().catch(err => { console.error(err); process.exit(1); });
