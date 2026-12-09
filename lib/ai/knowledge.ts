import type { ZiweiChart } from '@/lib/ziwei/types';
import { cornellReferences } from './cornell';
import type { AnswerSources } from './read-answer';
import { viPalace, viStar } from '@/lib/i18n/vi';
import { DATASET_DIMS, lookupDataset, type DatasetRow, type DatasetDim } from '@/lib/ai/dataset-v4';
import type { lunarMonthContext } from './lunar-month-context';
import type { Trace, Observation } from '@/lib/ai/trace';

const BUDGET_DATASET_PER_DIM = 4000;
const BUDGET_DATASET_TOTAL = 8000;

/** Tên cung gốc không có chữ 宫, gộp 仆役/交友. */
const base = (name: string) => name.replace(/宫$/, '').replace('仆役', '交友');

/** Từ khóa tiếng Việt trong câu hỏi → cung (tên Hán gốc). */
const QUESTION_PALACES: [RegExp, string][] = [
  [/cung mệnh|mệnh cách|chủ mệnh|cách cục/i, '命'],
  [/huynh đệ|anh chị em|anh em|đối tác|hợp tác/i, '兄弟'],
  [/phu thê|tình cảm|tình yêu|hôn nhân|vợ|chồng|người yêu|kết hôn|cưới|ly hôn/i, '夫妻'],
  [/tử tức|con cái|sinh con|con tôi|con của|cấp dưới/i, '子女'],
  [/tài bạch|tài vận|tiền|thu nhập|giàu|tài chính|đầu tư/i, '财帛'],
  [/tật ách|sức khỏe|bệnh|ốm|tai nạn|phẫu thuật/i, '疾厄'],
  [/thiên di|đi xa|xuất ngoại|di chuyển|định cư|ra ngoài/i, '迁移'],
  [/nô bộc|bạn bè|quý nhân|tiểu nhân|giao hữu/i, '交友'],
  [/quan lộc|onboard|nhận việc|đi làm|sự nghiệp|công việc|nghề|đổi việc|thăng chức|kinh doanh|khởi nghiệp/i, '官禄'],
  [/điền trạch|nhà|đất|bất động sản/i, '田宅'],
  [/phúc đức|tinh thần|phúc phần/i, '福德'],
  [/phụ mẫu|cha mẹ|bố mẹ|giấy tờ|hợp đồng/i, '父母'],
];

/** Cung → chủ đề trong dataset v4. */
const PALACE_DIM: Record<string, DatasetDim> = {
  '命': 'overview', '兄弟': 'family', '夫妻': 'love', '子女': 'children', '财帛': 'wealth', '疾厄': 'health',
  '迁移': 'move', '交友': 'friends', '官禄': 'career', '田宅': 'home', '福德': 'spirit', '父母': 'parents',
};
const DIM_LABEL: Record<DatasetDim, string> = {
  overview: 'Tổng quan mệnh cách', personality: 'Tính cách', love: 'Tình cảm', career: 'Sự nghiệp',
  wealth: 'Tài vận', health: 'Sức khỏe', family: 'Huynh đệ', children: 'Con cái', move: 'Thiên di',
  friends: 'Bạn bè', home: 'Điền trạch', spirit: 'Phúc đức', parents: 'Cha mẹ',
};

const VOID_MARKERS = new Set(['旬空', '副旬', '截空', '副截']);

export function tuanTrietPlacements(chart: ZiweiChart) {
  return chart.palaces.flatMap(p => p.stars.filter(s => VOID_MARKERS.has(s.name))
    .map(s => ({ star: s.name, palace: p.name, branch: p.branch, brightness: s.brightnessRaw })));
}

const READING_TERMS: [RegExp, string[]][] = [
  [/vô chính diệu|mượn sao|借星|空宫/iu, ['空宫', '借星', '借对宫']],
  [/thân cư|cung thân|身宫/iu, ['身宫']],
  [/tam hợp|tam phương|hội chiếu/iu, ['三方', '会照']],
  [/đối cung|xung chiếu/iu, ['对宫']],
  [/giáp cung|hai cung giáp/iu, ['夹宫', '夹命']],
  [/cách cục|phá cách/iu, ['格局', '破格']],
  [/miếu|vượng|hãm địa/iu, ['庙旺', '落陷']],
  [/tự hoá|tự hóa|自化/iu, ['自化']],
  [/phi hoá|phi hóa|phi tinh|飞化/iu, ['飞化']],
];
export function readingTerms(question: string) {
  return READING_TERMS.flatMap(([pattern, terms]) => pattern.test(question) ? terms : []);
}

function datasetDims(chart: ZiweiChart, question: string): DatasetDim[] {
  const palaces = new Set<string>();
  for (const [pattern, palace] of QUESTION_PALACES) {
    if (pattern.test(question)) palaces.add(palace);
  }
  for (const palace of chart.palaces) {
    if (question.includes(viPalace(palace.name))) palaces.add(base(palace.name));
  }
  const dims: DatasetDim[] = [];
  if (/tính cách/i.test(question)) dims.push('personality');
  for (const palace of palaces) {
    const dim = PALACE_DIM[palace];
    if (dim && !dims.includes(dim) && !(dim === 'overview' && dims.includes('personality'))) dims.push(dim);
  }
  dims.sort((a, b) => Number(a === 'overview') - Number(b === 'overview'));
  return dims.length ? dims : [...DATASET_DIMS];
}

/** Resolve a short follow-up against the latest topical user question in this thread. */
export function readingQuestion(chart: ZiweiChart, question: string, previous: string[]) {
  const focused = (text: string) => datasetDims(chart, text).length < DATASET_DIMS.length
    || chart.palaces.some(p => p.stars.some(s => text.toLowerCase().includes(viStar(s.name).toLowerCase())));
  if (focused(question) || /tổng quan|toàn bộ|chủ đề khác|câu hỏi mới/i.test(question)) return question;
  const follows = /(?:nói|giải thích|phân tích|luận) (?:rõ|kỹ|thêm|tiếp)|thì sao|vậy|điều đó|điểm này|có tốt|có nên|lưu ý|tháng|ngày|năm|đại hạn/i.test(question);
  if (!follows) return question;
  for (const prior of previous) {
    if (focused(prior) || readingTerms(prior).length) return question + '\n' + prior;
    if (/tổng quan|toàn bộ|chủ đề khác|câu hỏi mới/i.test(prior)) break;
  }
  return question;
}

interface TraceCtx { trace: Trace; parent: Observation }

type MonthContext = ReturnType<typeof lunarMonthContext>;

// Search the entire matching row before normal topic excerpts are truncated.
function monthlyPassages(row: DatasetRow, preferred: DatasetDim[], month: NonNullable<MonthContext>) {
  const monthly = /流月|月限|斗君|月运|月運|流月四化|lưu nguyệt/i;
  const candidates = [];
  const overlays = '四化' in month ? month.四化 : '初一至十五' in month
    ? [...month.初一至十五.四化, ...month.十六至月底.四化] : [];
  for (const dim of DATASET_DIMS) {
    let heading = '';
    for (const block of (row.c[dim] ?? '').split(/\n\s*\n/)) {
      const lines = block.trim().split('\n');
      if (/^(?:#{1,6}\s|\*\*【)/.test(lines[0])) heading = lines.shift()!;
      const body = lines.join('\n').trim();
      if (!body || !monthly.test(heading + body)) continue;
      const excerpt = [heading, body].filter(Boolean).join('\n');
      const matches = overlays.filter(item => excerpt.includes(item.星)).length;
      const score = matches * 2 + Number(preferred.includes(dim)) + Number(monthly.test(body));
      candidates.push({ dim, excerpt, score });
    }
  }
  return candidates.sort((a, b) => b.score - a.score);
}

/**
 * `opts.dims` — task routing override (e.g. a date-selection question about starting a job reads only the
 * career topic instead of all 13). `opts.timingNotes: false` skips the 斗君/流月/流日 layout lectures
 * when the engine already supplies the computed day facts.
 */
export async function knowledgeBlock(chart: ZiweiChart, question: string, tr?: TraceCtx, month?: MonthContext, summary = false, daily = false, opts: { dims?: DatasetDim[]; timingNotes?: boolean } = {}) {
  const span = tr?.trace.span('knowledge.dataset-v4', { parent: tr.parent });
  const lookup = await lookupDataset(chart);
  const wantedDims = opts.dims ?? datasetDims(chart, question);
  const relevantBranches = new Set(chart.palaces
    .filter(p => wantedDims.includes(PALACE_DIM[base(p.name)]))
    .flatMap(p => [0, 4, 6, 8].map(offset => (p.branch + offset) % 12)));
  const markerTerms = new Set(tuanTrietPlacements(chart)
    .filter(p => relevantBranches.has(p.branch)).map(p => p.star));
  if (markerTerms.has('截空') || markerTerms.has('副截')) markerTerms.add('截路');
  if (markerTerms.has('副旬')) markerTerms.add('旬空');
  if (markerTerms.has('副截')) markerTerms.add('截空');
  const techniques = readingTerms(question);
  const passageTerms = [...techniques, ...markerTerms];
  const usedDims: DatasetDim[] = [];
  const sections: string[] = [];
  let monthlyChars = 0;
  if (month && !month.状态 && lookup.row) {
    const seen = new Set<string>();
    for (const { dim, excerpt } of monthlyPassages(lookup.row, wantedDims, month)) {
      const section = `[Dataset v4 · ${DIM_LABEL[dim]}]
${excerpt}`;
      if (seen.has(excerpt) || monthlyChars + section.length + 2 > BUDGET_DATASET_TOTAL / 2) continue;
      seen.add(excerpt);
      sections.push(section);
      monthlyChars += section.length + 2;
      if (!usedDims.includes(dim)) usedDims.push(dim);
    }
  }
  // A natal caution stays useful as background when a month-specific interpretation is absent.
  // Pick it from the topic of the actual monthly palace, preserving its original wording.
  if (month && lookup.row && /lưu ý|chú ý|nhắc nhở|nên|lời khuyên|đề phòng/i.test(question)) {
    const flows = '流月命宫' in month ? [month] : '初一至十五' in month ? [month.初一至十五, month.十六至月底] : [];
    const dims = new Set(flows.map(f => PALACE_DIM[base(f.流月命宫.本命宫 ?? '')]).filter(Boolean));
    for (const dim of dims) {
      const paragraphs = lookup.row.c[dim]?.split(/\n\s*\n/) ?? [];
      const advice = paragraphs.find(p => p.length <= 1000 && /建议|提醒|留意|注意|不要急/.test(p) && !p.trim().startsWith('#') && !p.trim().startsWith('**'));
      if (!advice) continue;
      const section = `[Dataset v4 · ${DIM_LABEL[dim]}] 本命提醒（并非流月断语）\n${advice}`;
      sections.push(section);
      monthlyChars += section.length + 2;
      if (!usedDims.includes(dim)) usedDims.push(dim);
    }
  }
  // A routed task (opts.dims) wins over summary mode: an overview of every topic is noise for e.g. a date question.
  const dimsToRead = summary && !opts.dims ? [...new Set([...wantedDims, ...DATASET_DIMS])] : wantedDims;
  const topics = dimsToRead.flatMap(dim => {
    const source = lookup.row?.c[dim]?.trim();
    return source ? [{ dim, source }] : [];
  });
  // A broad question gets an excerpt from each available topic in this chart's row.
  // Share the same context budget across topics, including their citation labels.
  // In a palace reading the other three palaces qualify the main topic.
  const mainPalace = chart.palaces.find(p => question.toLowerCase().startsWith(
    'luận cung ' + viPalace(p.name).toLowerCase() + ' của tôi'));
  const mainDim = mainPalace && PALACE_DIM[base(mainPalace.name)];
  const topicWeight = topics.length + Number(topics.some(t => t.dim === mainDim));
  const share = (BUDGET_DATASET_TOTAL - monthlyChars) / Math.max(topicWeight, 1);
  for (const { dim, source } of topics) {
    const label = `[Dataset v4 · ${DIM_LABEL[dim]}]`;
    const budget = Math.min(BUDGET_DATASET_PER_DIM, Math.floor(share * (dim === mainDim ? 2 : 1)) - label.length - 3);
    // Keep complete lines so truncation cannot drop a qualification mid-sentence.
    let excerpt = source;
    if (source.length > budget) {
      const palace = chart.palaces.find(p => PALACE_DIM[base(p.name)] === dim);
      const stars = palace?.stars.filter(s => s.type === 'major' || s.type === 'sha' || s.siHua
        || ['左辅', '右弼'].includes(s.name)) ?? [];
      const prefix = source.slice(0, budget);
      const candidates = source.split(/\n\s*\n/).map(part => part.trim()).filter(part =>
        part && part.length <= budget / 2 && !prefix.includes(part) && !/^#+ [^\n]+$/.test(part))
        .map(part => ({ part, score: passageTerms.filter(term => part.includes(term)).length * 3
          + stars.filter(star => part.includes(star.name)).length
          + stars.filter(star => star.siHua && part.includes(star.name + '化' + star.siHua)).length }))
        .filter(hit => hit.score > 0).sort((a, b) => b.score - a.score);
      const extra: string[] = [];
      let extraChars = 0;
      for (const { part } of candidates) {
        if (extra.includes(part) || extraChars + part.length + 2 > budget / 2) continue;
        extra.push(part);
        extraChars += part.length + 2;
      }
      const lead = source.slice(0, budget - extraChars);
      const end = Math.max(lead.lastIndexOf('\n'), lead.lastIndexOf('。') + 1);
      excerpt = [lead.slice(0, end).trim(), ...extra].filter(Boolean).join('\n\n');
    }
    if (!excerpt) continue;
    if (!usedDims.includes(dim)) usedDims.push(dim);
    sections.push(`${label}\n${excerpt}`);
  }
  const datasetText = sections.join('\n\n');
  const terms = new Map<string, number>();
  for (const [pattern, palace] of QUESTION_PALACES) {
    if (pattern.test(question)) terms.set(palace.length === 1 ? palace + '宫' : palace, 6);
  }
  for (const palace of chart.palaces) {
    for (const star of palace.stars) {
      if (question.toLowerCase().includes(viStar(star.name).toLowerCase())) terms.set(star.name, 8);
      else if (star.type === 'major' && palace.isMingGong && !terms.has(star.name)) terms.set(star.name, 1);
    }
  }
  for (const marker of markerTerms) terms.set(marker, 3);
  for (const term of techniques) terms.set(term, 8);
  if ((month || daily) && opts.timingNotes !== false) for (const term of ['斗君', '月令', '流月']) terms.set(term, 12);
  if (daily && opts.timingNotes !== false) for (const term of ['流日', '十二天', '一个月里的日子']) terms.set(term, 16);
  if (/tiểu hạn/i.test(question)) terms.set('小限', 6);
  if (/đại hạn/i.test(question)) terms.set('大限', 6);
  if (/lưu niên|năm/i.test(question)) terms.set('流年', 6);
  const notes = await cornellReferences(terms).catch(error => {
    console.error('[interpret] Không đọc được thư viện Thiên Kỷ:', error);
    return [];
  });
  const text = [datasetText || '此问题没有可用的数据集原文。缺少数据集依据时不要伪造出处。',
    ...notes.map(note => [note.label, note.text, ...note.visuals].join('\n'))].join('\n\n');
  const stats = { dataset: { key: lookup.key, source: lookup.source, dims: usedDims, chars: datasetText.length },
    references: notes.map(note => note.label), totalChars: text.length };
  span?.end({
    output: { hit: !!lookup.row, chars: stats.dataset.chars },
    metadata: { key: lookup.key, source: lookup.source, wantedDims, usedDims, monthlyChars },
    level: lookup.source === 'error' ? 'ERROR' : sections.length ? 'DEFAULT' : 'WARNING',
  });
  const sources: AnswerSources = {};
  for (const section of sections) {
    const label = section.match(/^\[Dataset v4 · [^\]]+\]/)?.[0];
    if (!label) continue;
    const excerpt = section.slice(label.length).trim();
    sources[label] = { excerpt: [sources[label]?.excerpt, excerpt].filter(Boolean).join('\n\n') };
  }
  for (const note of notes) {
    const url = note.text.match(/\]\((https:\/\/www\.bilibili\.com\/video\/[^)]+)\)/)?.[1];
    sources[note.label] = { excerpt: [note.text, ...note.visuals].join('\n'), url };
  }
  return { text, stats, sources };
}
