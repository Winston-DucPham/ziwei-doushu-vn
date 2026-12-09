import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import Module from 'node:module';
import path from 'node:path';
import { generateChart } from '../../lib/ziwei/algorithm';

async function main() {
  const cwd = process.cwd();
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ziwei-interpret-test-'));
  try {
    for (const asset of ['README.md', 'research']) await symlink(path.join(cwd, asset), path.join(tmp, asset));
    process.chdir(tmp);
    Object.assign(process.env, {
      AI_REVIEW_MODE: 'off', AI_PROVIDER: 'claude-code', AI_FALLBACK: '', TRACE_FILE: '0',
      LANGFUSE_PUBLIC_KEY: '', DATASET_V4_AUTO_DOWNLOAD: '0',
      CLAUDE_CODE_BIN: path.join(tmp, 'fake-claude'),
    });
    const cache = path.join(tmp, 'data/dataset-v4/cache');
    await mkdir(cache, { recursive: true });
    const k = '1990-05-15-6-female';
    await writeFile(path.join(cache, k + '.json'), JSON.stringify({ k, c: { move: '此为迁移宫测试原文。', love: '未选中的段落。', career: '事业测试原文。' } }));
    await writeFile(process.env.CLAUDE_CODE_BIN!, `#!/usr/bin/env node
const assert = require('node:assert/strict');
const prompt = process.argv[process.argv.indexOf('--system-prompt') + 1];
assert.ok(prompt.includes('所有解读（总览、主题、单宫、运限、追问）都必须'));
assert.ok(prompt.includes('相反信号并存时保留双方依据'));
assert.ok(prompt.includes('段末同时附支持该判断的命盘标签和对应原文标签'));
const headings = ['Tổng quan bản chất', 'Giải mã cách cục', 'Luận giải chuyên sâu', 'Mặt thuận và mặt nghịch', 'Diễn biến theo thời gian', 'Tổng kết mệnh lý'];
let previousHeading = -1;
for (const heading of headings) {
  const position = prompt.indexOf('**【' + heading + '】**');
  assert.ok(position > previousHeading);
  previousHeading = position;
}
assert.ok(prompt.includes('**【Luận giải】**'));
assert.ok(prompt.indexOf('**【Vì sao】**') > prompt.indexOf('**【Luận giải】**'));
const chart = JSON.parse(prompt.split('[Lá số]\\n')[1].split('\\n\\n')[0]);
assert.equal(chart.十二宫.length, 12);
const branches = '子丑寅卯辰巳午未申酉戌亥';
assert.equal(chart.十二宫.find(p => p.身宫所在).宫, chart.身宫所居);
for (const palace of chart.十二宫) {
  const at = offset => chart.十二宫.find(p => p.干支.endsWith(branches[(branches.indexOf(palace.干支.slice(-1)) + offset) % 12]));
  assert.deepEqual(palace.邻宫, [at(11).宫, at(1).宫]);
  assert.equal(palace.无正曜, !palace.星曜.some(s => s.类别 === 'major'));
  if (palace.无正曜) {
    assert.equal(palace.借自, at(6).宫);
    assert.deepEqual(palace.借星, at(6).星曜.filter(s => s.类别 === 'major').map(s => s.星));
  }
  if (process.env.TEST_FLYING === '1') {
    assert.equal(palace.宫干飞化.length, 4);
    for (const item of palace.宫干飞化) {
      assert.ok(chart.十二宫.find(p => p.宫 === item.落宫).星曜.some(s => s.星 === item.星));
      assert.equal(item.自化, palace.宫 === item.落宫);
    }
  } else assert.equal(palace.宫干飞化, undefined);
}
assert.deepEqual(chart.本命旬截.map(p => p.星).sort(), ['旬空', '副旬', '截空', '副截'].sort());
for (const marker of chart.本命旬截) {
  const palace = chart.十二宫.find(p => p.宫 === marker.宫);
  assert.equal(marker.地支, palace.干支.slice(-1));
  assert.ok(palace.星曜.some(s => s.星 === marker.星 && s.亮度 === marker.亮度));
}

assert.ok(chart.十二宫.every(p => /[一-龥]/.test(p.宫) && Array.isArray(p.星曜)));
if (chart.solarTiming) {
  const timing = chart.solarTiming;
  assert.ok(prompt.includes('[Dataset v4 · Sự nghiệp]'));
  if (timing.days.length === 1) {
    const day = timing.days[0];
    assert.equal(day.solar, '2026-11-25');
    assert.equal(day.lunarDay, 17);
    assert.equal(day.lunarMonth, '2026/10');
    assert.equal(day.dayGanzhi, '癸卯');
    assert.ok(day.dayPalace);
    assert.equal(Object.keys(day.dayTransforms).length, 4);
  } else {
    assert.equal(timing.days.length, 30);
    assert.equal(Object.keys(timing.months).length, 2);
  }
} else if (chart.阳历[0] === 1990) {
  assert.ok(prompt.includes('[Dataset v4 · Thiên di]\\n此为迁移宫测试原文。'));
} else {

  assert.ok(prompt.includes('[Thiên Kỷ · P37 ·'));
  assert.ok(prompt.includes('[Mẫu README · P37 ·'));
  assert.equal(chart.所问流月.年, 2026);
  assert.equal(chart.所问流月.月, 9);
  assert.equal(chart.所问流月.月干, '戊');
  assert.deepEqual(chart.所问流月.四化.map(item => item.星), ['贪狼', '太阴', '右弼', '天机']);
  assert.ok(prompt.includes('此问题没有可用的数据集原文'));
  assert.ok(!prompt.includes('此为迁移宫测试原文。'));
}
assert.ok(!prompt.includes('未选中的段落。'));
assert.ok(!prompt.includes('[Nguồn:'));
for (const delta of [{ type: 'thinking_delta', thinking: 'private analysis' }, { type: 'text_delta', text: 'Đã đối chiếu.' }]) {
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta } }));
}
`, { mode: 0o755 });

    // Next aliases server-only to an empty module in server builds. Reproduce
    // that resolution for this standalone test, including on Node 20.
    const testModules = path.join(tmp, 'node_modules');
    const marker = path.join(testModules, 'server-only');
    await mkdir(marker, { recursive: true });
    await writeFile(path.join(marker, 'index.js'), '');
    process.env.NODE_PATH = [testModules, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
    (Module as typeof Module & { _initPaths(): void })._initPaths();
    // Import after changing cwd so dataset lookup resolves the isolated fixture.
    const { POST } = await import('../../app/api/interpret/route');
    for (const year of [1990, 1949]) {
      const chart = generateChart({ year, month: 5, day: 15, hour: 6, gender: 'female' });
      const response = await POST(new Request('http://localhost/api/interpret', {
        method: 'POST', body: JSON.stringify({ chart, messages: year === 1990 ? [{ role: 'user', content: 'Thiên di' }] : [
          { role: 'user', content: 'Tôi muốn xem năm 2026' },
          { role: 'assistant', content: 'Bạn muốn xem tháng nào?' },
          { role: 'user', content: 'tháng 9 âm tôi cần lưu ý điều gì' },
        ] }),
      }));
      assert.equal(response.status, 200);
      assert.equal(await response.text(), 'data: {"delta":{"text":"Đã đối chiếu."}}\n\ndata: [DONE]\n\n');
    }
    process.env.TEST_FLYING = '1';
    try {
      const chart = generateChart({ year: 1990, month: 5, day: 15, hour: 6, gender: 'female' });
      const response = await POST(new Request('http://localhost/api/interpret', {
        method: 'POST', body: JSON.stringify({ chart, messages: [{ role: 'user', content: 'Tự hóa ở Thiên Di?' }] }),
      }));
      assert.match(await response.text(), /Đã đối chiếu/);
    } finally {
      delete process.env.TEST_FLYING;
    }
    const onboarding = { role: 'user', content: 'tháng 11 dương lịch năm 2026 ngày onboard công việc mới ngày nào tốt' };
    for (const messages of [[onboarding], [onboarding, { role: 'assistant', content: 'Hãy chọn một ngày.' },
      { role: 'user', content: 'ngày 25/11 có tốt không' }]]) {
      const chart = generateChart({ year: 1990, month: 5, day: 15, hour: 6, gender: 'female' });
      const response = await POST(new Request('http://localhost/api/interpret', {
        method: 'POST', body: JSON.stringify({ chart, messages }),
      }));
      assert.match(await response.text(), /Đã đối chiếu/);
    }
    // Keep the provider alive after its first delta so cancellation must reach the CLI.
    const pidFile = path.join(tmp, 'provider.pid');
    await writeFile(process.env.CLAUDE_CODE_BIN!, `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Đang đọc' } } }));
setInterval(() => {}, 1000);
`);
    const abort = new AbortController();
    const chart = generateChart({ year: 1949, month: 5, day: 15, hour: 6, gender: 'female' });
    const response = await POST(new Request('http://localhost/api/interpret', {
      method: 'POST', signal: abort.signal, body: JSON.stringify({ chart, messages: [{ role: 'user', content: 'Tổng quan' }] }),
    }));
    const reader = response.body!.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /Đang đọc/);
    abort.abort();
    assert.equal((await reader.read()).done, true);
    const pid = Number(await readFile(pidFile, 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    console.log('interpret-grounding passed');
  } finally {
    process.chdir(cwd);
    await rm(tmp, { recursive: true, force: true });
  }
}
void main();
