import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateChart } from '../../lib/ziwei/algorithm';

async function main() {
  const cwd = process.cwd();
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ziwei-general-'));
  try {
    for (const asset of ['README.md', 'research']) await symlink(path.join(cwd, asset), path.join(tmp, asset));
    process.chdir(tmp);
    const { DATASET_DIMS, datasetKey } = await import('../../lib/ai/dataset-v4');
    const { knowledgeBlock, readingQuestion } = await import('../../lib/ai/knowledge');
    const chart = generateChart({ year: 2001, month: 7, day: 25, hour: 1, gender: 'male' });
    const { prepareQuestion } = await import('../../lib/ai/prepare-question');
    const historyTurns = [
      { role: 'user' as const, content: 'luan giai cung huynh de' },
      { role: 'assistant' as const, content: 'Nguồn ghi "luan giai".' },
      { role: 'user' as const, content: 'Nói rõ hơn, ngắn gonj' },
    ];
    const prepared = prepareQuestion(chart, historyTurns);
    assert.equal(historyTurns[0].content, 'luan giai cung huynh de');
    assert.equal(prepared.turns[1].content, historyTurns[1].content);
    assert.equal(prepared.messages.at(-1)?.content, 'Câu hỏi hiện tại:\nNói rõ hơn, ngắn gọn\n\nCâu hỏi trước được nhắc tiếp:\nluận giải cung Huynh Đệ');
    const literal = '“onboard” [Dataset v4 · Sự nghiệp] https://example.com/onboard 25/11/2026';
    assert.equal(prepareQuestion(chart, [{ role: 'user', content: literal }]).question, literal);
    const key = datasetKey(chart);
    const cache = path.join(tmp, 'data/dataset-v4/cache');
    await mkdir(cache, { recursive: true });
    const topics = Object.fromEntries(DATASET_DIMS.map(dim => [dim, `原文（${dim}）。`.repeat(600)]));
    for (const dim of DATASET_DIMS) topics[dim] += '\n\n建议先核对资料。';
    topics.parents += '\n\n**【流月】**\n\n月度原文测试，须核对条件。';
    topics.overview += '\n\n旬空与截空的测试段落。';
    topics.family += '\n\n太阴落陷遇截空。\n\n右弼与左辅会照。\n\n文曲化科。';
    await writeFile(path.join(cache, key + '.json'), JSON.stringify({ k: key, c: topics }));

    for (const question of ['tháng 9 âm tôi cần lưu ý điều gì', 'Con đường sắp tới của tôi thế nào?']) {
      const { stats, text } = await knowledgeBlock(chart, question);
      assert.deepEqual(stats.dataset.dims, [...DATASET_DIMS]);
      assert.ok(text.includes('旬空与截空的测试段落。'));
      assert.ok(stats.dataset.chars <= 8000);
      for (const dim of DATASET_DIMS) assert.ok(text.includes(`原文（${dim}）。`));
    }
    const siblings = await knowledgeBlock(chart, 'Luận cung Huynh Đệ của tôi: đối cung Nô Bộc, tam hợp Điền Trạch và Tật Ách.');
    const family = siblings.sources['[Dataset v4 · Huynh đệ]'].excerpt;
    for (const passage of ['太阴落陷遇截空。', '右弼与左辅会照。', '文曲化科。']) assert.ok(family.includes(passage));
    assert.ok(siblings.stats.dataset.chars <= 8000);
    const focused = await knowledgeBlock(chart, 'Tháng 9 âm cần lưu ý gì về công việc?');
    assert.deepEqual(focused.stats.dataset.dims, ['career']);
    const multiple = await knowledgeBlock(chart, 'Hôn nhân, công việc và sức khỏe ra sao?');
    assert.deepEqual(multiple.stats.dataset.dims.sort(), ['career', 'health', 'love']);
    const { lunarMonthContext, annualContext } = await import('../../lib/ai/lunar-month-context');
    const question = 'Tháng 9 âm 2026 cần lưu ý gì về công việc?';
    const month = lunarMonthContext(chart, [{ role: 'user', content: question }]);
    assert.ok(month && '流月命宫' in month);
    assert.equal(month.流月命宫.地支, '戌');
    assert.equal(month.小限?.年, 2026);
    assert.equal(month.小限?.虚岁, 26);
    assert.equal(month.小限?.地支, '申');
    assert.equal(annualContext({ ...chart, birthInfo: { ...chart.birthInfo, gender: 'female' } }, 'Tiểu hạn 2026')?.小限?.地支, '午');
    assert.equal(annualContext(chart, 'Tiểu hạn 2000')?.小限, undefined);
    assert.equal(month.流年.命宫地支, '午');
    assert.equal(month.流年.四化.length, 4);
    assert.ok(month.所问年大限);
    const monthly = await knowledgeBlock(chart, question, undefined, month);
    assert.ok(monthly.text.includes('月度原文测试，须核对条件。'));
    assert.ok(monthly.sources['[Dataset v4 · Cha mẹ]'].excerpt.includes('月度原文测试，须核对条件。'));
    assert.ok(Object.keys(monthly.sources).some(label => label.startsWith('[Mẫu README · P37 ·')));
    assert.ok(monthly.text.includes('本命提醒（并非流月断语）'));
    assert.ok(monthly.stats.dataset.chars <= 8000);
    const summary = await knowledgeBlock(chart, 'Công việc ra sao?', undefined, undefined, true);
    assert.equal(summary.stats.dataset.dims.length, DATASET_DIMS.length);
    const history = ['Tình cảm năm 2030 thế nào?', 'Sự nghiệp năm 2028 ra sao?'];
    const followup = readingQuestion(chart, 'Nói rõ hơn', history);
    assert.match(followup, /Tình cảm/);
    assert.equal(annualContext(chart, followup)?.年, 2030);
    assert.equal(Object.keys(annualContext(chart, followup)!.四化).length, 4);
    assert.equal(annualContext(chart, 'Tôi sinh năm 2001, tính cách thế nào?'), undefined);
    assert.equal(readingQuestion(chart, 'Công việc ra sao?', history), 'Công việc ra sao?');
    assert.equal(readingQuestion(chart, 'Xem tổng quan', history), 'Xem tổng quan');
    console.log('interpret-general passed');
  } finally {
    process.chdir(cwd);
    await rm(tmp, { recursive: true, force: true });
  }
}
void main();
