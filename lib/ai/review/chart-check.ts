/**
 * Deterministic validation of an interpretation against the chart engine (source of truth).
 *
 * No LLM involved. Checks only what can be verified objectively from the text:
 *  - citation labels exist in the sources actually supplied (fabricated citations);
 *  - explicit claims of star placement, brightness, natal Tứ Hóa, Tuần/Triệt position;
 *  - "star X is absent" claims contradicted by the four palaces of the focus palace;
 *  - for single-palace readings: main / transformed stars, Tuần/Triệt, tam phương tứ chính,
 *    required headings, palace dimensions, forbidden over-reach, unrequested practical advice.
 *
 * Patterns are deliberately narrow: a missed claim is left to the LLM reviewer, while a false
 * positive here would block a correct answer.
 */
import type { ZiweiChart, Palace } from '@/lib/ziwei/types';
import { viPalace, viStar, viSiHua, viBrightness } from '@/lib/i18n/vi';
import type { ChartFact, Finding, Severity, FindingCategory } from './schema';
import { rootCauseOf } from './schema';
import { PALACE_RULES, ADVICE_PATTERN, ASKS_ADVICE } from './palace-rules';

const base = (name: string) => name.replace(/宫$/, '').replace('仆役', '交友');

const HEADINGS = ['Tổng quan bản chất', 'Giải mã cách cục', 'Luận giải chuyên sâu', 'Mặt thuận và mặt nghịch', 'Diễn biến theo thời gian', 'Tổng kết mệnh lý'];
const KEY_MINOR = new Set(['左辅', '右弼', '文昌', '文曲', '天魁', '天钺', '禄存', '擎羊', '陀罗', '火星', '铃星', '地空', '地劫', '天马']);
const PAIRS: Record<string, string> = { 左辅: '右弼', 右弼: '左辅', 文昌: '文曲', 文曲: '文昌', 天魁: '天钺', 天钺: '天魁' };
const TUAN = new Set(['旬空', '副旬']);
const TRIET = new Set(['截空', '副截']);
const VOID = new Set([...TUAN, ...TRIET]);
/** Timing layers have their own stars / transformations → natal checks do not apply to the sentence. */
const TIMING = /lưu (?:niên|nguyệt|nhật|thời)|lưu [A-ZĐ]|đại hạn|đại vận|tiểu hạn|năm \d{4}|tháng \d|phi hóa|tự hóa|cung can|can cung|\[Lá số · (?:Lưu|Đại hạn|Tiểu hạn)/iu;
/** Negated / hypothetical sentences do not assert a chart fact. */
const HEDGED = /không (?:được |còn )?(?:áp dụng|phải|đúng|khớp)|chứ không|(?<![\p{L}])nếu(?![\p{L}])|giả sử|trường hợp/iu;
const BRIGHT = new Set(['庙', '旺', '得', '利']);
const DIM_SET = new Set(['陷']);
const VI_BRIGHT: Record<string, string> = { miếu: '庙', vượng: '旺', đắc: '得', lợi: '利', bình: '平', bất: '不', nhàn: '闲', hãm: '陷' };
const VI_HUA: Record<string, string> = { lộc: '禄', quyền: '权', khoa: '科', kỵ: '忌' };

/** Common alternative Vietnamese palace names → the label used by the app. */
const PALACE_ALIAS: Record<string, string> = { 'tử nữ': 'Tử Tức', 'tử tức': 'Tử Tức', 'giao hữu': 'Nô Bộc', 'bằng hữu': 'Nô Bộc', 'thiên di': 'Thiên Di', 'phúc đức': 'Phúc Đức', 'quan lộc': 'Quan Lộc', 'sự nghiệp': 'Quan Lộc', 'tài bạch': 'Tài Bạch', 'phụ mẫu': 'Phụ Mẫu', 'phu thê': 'Phu Thê', 'huynh đệ': 'Huynh Đệ', 'điền trạch': 'Điền Trạch', 'tật ách': 'Tật Ách', 'nô bộc': 'Nô Bộc', 'mệnh': 'Mệnh' };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (s: string) => `(?<![\\p{L}])${esc(s)}(?![\\p{L}])`;

/** Normalise spelling variants so patterns stay small. */
export function normalize(text: string) {
  return text.normalize('NFC').replace(/\*\*|__|`/g, '').replace(/hoá/giu, m => (m[0] === 'H' ? 'Hóa' : 'hóa'))
    .replace(/toạ/giu, m => (m[0] === 'T' ? 'Tọa' : 'tọa')).replace(/(?<![\p{L}])kị(?![\p{L}])/giu, 'kỵ');
}

function sentences(text: string) {
  return text.split(/(?<=[.!?。])\s+(?!\[)|\n+/u).map(s => s.trim()).filter(Boolean);
}

export interface CheckContext {
  skipPalaceRubric?: boolean;
  chart: ZiweiChart;
  answer: string;
  /** Latest user question (after follow-up resolution). */
  question: string;
  /** Citation labels the generator was actually given. */
  sourceLabels: string[];
}

export interface CheckResult {
  findings: Finding[];
  focus: string[];          // Hán base names of focus palaces
  palaceReading: boolean;
}

/** Palaces this question is about; `palaceReading` = the structured single-palace request. */
export function focusPalaces(chart: ZiweiChart, question: string) {
  const q = question.toLowerCase();
  const reading = chart.palaces.find(p => q.startsWith(`luận cung ${viPalace(p.name).toLowerCase()}`));
  if (reading) return { focus: [base(reading.name)], palaceReading: true };
  const named = chart.palaces.filter(p => new RegExp(`cung ${esc(viPalace(p.name).toLowerCase())}(?![\\p{L}])`, 'u').test(q));
  return { focus: named.map(p => base(p.name)), palaceReading: false };
}

const palaceByBase = (chart: ZiweiChart, name: string) => chart.palaces.find(p => base(p.name) === name);
const related = (chart: ZiweiChart, p: Palace) => [6, 4, 8].map(o => chart.palaces.find(x => x.branch === (p.branch + o) % 12)!).filter(Boolean);

/** Resolve a palace / star given in Hán or Vietnamese. */
export function resolvePalace(chart: ZiweiChart, name: string) {
  const n = name.trim().toLowerCase().replace(/^cung\s+/, '');
  return chart.palaces.find(p => base(p.name) === base(name.trim()) || viPalace(p.name).toLowerCase() === n || (n === 'nô bộc' && base(p.name) === '交友'));
}
const STAR_ALIAS: Record<string, string> = { triệt: '截空', 'triệt lộ': '截空', tuần: '旬空', 'tuần trung': '旬空', 'phó triệt': '副截', 'phó tuần': '副旬' };
function resolveStarName(chart: ZiweiChart, name: string) {
  const n = name.trim().toLowerCase();
  if (STAR_ALIAS[n]) return STAR_ALIAS[n];
  for (const p of chart.palaces) for (const s of p.stars) if (s.name === name.trim() || viStar(s.name).toLowerCase() === n) return s.name;
  return undefined;
}
const huaKey = (v: string) => VI_HUA[v.trim().toLowerCase().replace(/^hóa\s+/, '')] ?? v.trim().replace(/^化/, '');
const brightKey = (v: string) => VI_BRIGHT[v.trim().toLowerCase()] ?? v.trim();

export type FactCheck = { status: 'ok' } | { status: 'wrong'; reason: string } | { status: 'unknown'; reason: string };

/**
 * Re-check a chart fact asserted by an LLM agent against the engine. Agents cannot override the chart:
 * 'wrong' → the finding is discarded; 'unknown' (name the engine cannot resolve) → kept but not critical.
 */
export function verifyChartFact(chart: ZiweiChart, fact: ChartFact): FactCheck {
  const palace = resolvePalace(chart, fact.palace);
  if (!palace) return { status: 'unknown', reason: `không nhận ra cung "${fact.palace}"` };
  if (!fact.star) return { status: 'ok' };
  const starName = resolveStarName(chart, fact.star);
  if (!starName) return { status: 'unknown', reason: `không nhận ra sao "${fact.star}" trong lá số` };
  const star = palace.stars.find(s => s.name === starName);
  const wrong = (reason: string): FactCheck => ({ status: 'wrong', reason });
  if (fact.present === false) return star ? wrong(`${viStar(star.name)} thật ra có ở cung ${viPalace(palace.name)}`) : { status: 'ok' };
  if (!star) return wrong(`${viStar(starName)} không có ở cung ${viPalace(palace.name)}`);
  if (fact.si_hua && star.siHua !== huaKey(fact.si_hua)) return wrong(`${viStar(star.name)} ở ${viPalace(palace.name)} ${star.siHua ? 'là Hóa ' + viSiHua(star.siHua) : 'không có Hóa'} (bản mệnh)`);
  if (fact.brightness && star.brightnessRaw && star.brightnessRaw !== brightKey(fact.brightness)) return wrong(`${viStar(star.name)} ở ${viPalace(palace.name)} có độ sáng ${viBrightness(star.brightnessRaw)}`);
  return { status: 'ok' };
}

export function checkInterpretation(ctx: CheckContext): CheckResult {
  const { chart } = ctx;
  const text = normalize(ctx.answer);
  const findings: Finding[] = [];
  let n = 0;
  const add = (category: FindingCategory, severity: Severity, f: Pick<Finding, 'evidence' | 'explanation' | 'suggestion'> & Partial<Finding>) =>
    findings.push({ id: `det-${++n}`, category, severity, kind: 'objective', origin: 'deterministic', ...f, root_cause: rootCauseOf(category, f.root_cause) });

  // ── 1. citations ──
  const known = new Set(ctx.sourceLabels.map(l => l.toLowerCase()));
  const seen = new Set<string>();
  for (const m of text.matchAll(/\[(Lá số|Dataset v4|Thiên Kỷ|Mẫu README) · ([^\]\n]+)\]/giu)) {
    const label = m[0];
    if (seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    // "[Lá số · Huynh Đệ · Nô Bộc]" → every segment must be a real label.
    const parts = m[1].toLowerCase() === 'lá số' ? m[2].split(/\s*·\s*/).map(s => `[${m[1]} · ${s}]`) : [label];
    const missing = parts.filter(p => !known.has(p.toLowerCase()));
    // "[Lá số · Đại hạn 23–32 tuổi]" (extra detail) or "[Lá số · Tử Nữ]" (palace alias) = real label in
    // another form → format issue, not a fabricated source.
    const aliasOf = (p: string) => { const m = /^\[lá số · (.+)\]$/i.exec(p); const a = m && PALACE_ALIAS[m[1].toLowerCase()]; return a ? `[lá số · ${a.toLowerCase()}]` : ''; };
    const decorated = missing.length && missing.every(p => known.has(aliasOf(p)) || [...known].some(k => p.toLowerCase().startsWith(k.slice(0, -1) + ' ')));
    if (decorated) add('source', 'minor', {
      claim: label, source_ref: label,
      evidence: 'Nhãn nguồn phải khớp nguyên văn để giao diện liên kết được trích đoạn.',
      explanation: `Nhãn ${label} có thêm chi tiết so với nhãn gốc.`,
      suggestion: `Dùng đúng nhãn gốc, đưa chi tiết vào câu văn.`,
    });
    else if (missing.length) add('source', 'critical', {
      claim: label, source_ref: label,
      evidence: `Nhãn được cung cấp: ${ctx.sourceLabels.slice(0, 40).join(', ') || '(không có)'}`,
      explanation: `Trích dẫn ${missing.join(', ')} không có trong tư liệu đã cấp — nguồn bịa hoặc gán sai.`,
      suggestion: `Bỏ hoặc thay ${label} bằng nhãn có thật hỗ trợ đúng đoạn đó; nếu không có nguồn, nói rõ đó là suy luận.`,
    });
  }

  // ── 2. explicit star claims ──
  const stars = new Map<string, { name: string; palaces: Palace[] }>();
  for (const p of chart.palaces) for (const s of p.stars) {
    const vi = viStar(s.name);
    if (vi === s.name) continue; // no Vietnamese name → cannot match safely
    const e = stars.get(vi) ?? { name: s.name, palaces: [] };
    e.palaces.push(p);
    stars.set(vi, e);
  }
  const palaceNames = chart.palaces.map(p => ({ p, vi: viPalace(p.name) }));
  const palaceAlt = palaceNames.map(({ vi }) => (vi === 'Mệnh' ? 'cung Mệnh' : `(?:cung )?${esc(vi)}`)).join('|');
  const brightAlt = Object.keys(VI_BRIGHT).join('|');
  const flagged = new Set<string>();
  const sents = sentences(text);
  for (const s of sents) {
    if (TIMING.test(s)) continue;
    for (const [vi, info] of stars) {
      if (VOID.has(info.name)) continue;
      const head = `${word(vi)}`;
      // placement: "Thái Âm (hãm) (Hóa Khoa) tọa thủ (tại) cung Huynh Đệ"
      const place = new RegExp(`${head}(?:\\s+(?:${brightAlt})(?:\\s+địa)?)?(?:\\s+hóa\\s+(?:lộc|quyền|khoa|kỵ))?\\s*(?:\\([^)]{0,40}\\))?\\s*,?\\s*(?:đang\\s+)?(?:tọa thủ|tọa|cư|đóng|nằm|thủ|ở|tại)\\s+(?:tại\\s+|ở\\s+)?(${palaceAlt})(?![\\p{L}])(?!\\s+(?:lưu|đại hạn|tiểu hạn|của năm))`, 'iu');
      const pm = s.match(place);
      if (pm && !/không\s+(?:tọa|cư|đóng|nằm|ở)|mượn|vay|chiếu|xung|hội/iu.test(s)) {
        const claimed = palaceNames.find(({ vi: pv }) => pm[1].toLowerCase().replace(/^cung /, '') === pv.toLowerCase())?.p;
        if (claimed && !claimed.stars.some(x => x.name === info.name) && !flagged.has(`p:${vi}:${claimed.name}`)) {
          flagged.add(`p:${vi}:${claimed.name}`);
          add('structural', 'critical', {
            claim: s.slice(0, 300), chart_fact: { palace: claimed.name, star: info.name, present: false },
            evidence: `Lá số: ${vi} ở cung ${info.palaces.map(p => viPalace(p.name)).join(', ')}; cung ${viPalace(claimed.name)} không có ${vi}.`,
            explanation: `Sai vị trí sao: ${vi} không tọa ở cung ${viPalace(claimed.name)}.`,
            suggestion: `Sửa vị trí ${vi} theo lá số (cung ${info.palaces.map(p => viPalace(p.name)).join(', ')}) và bỏ các luận điểm dựa trên vị trí sai.`,
          });
        }
      }
      if (info.palaces.length !== 1 || HEDGED.test(s)) continue; // brightness / hua checks need a unique natal star + a plain assertion
      const star = info.palaces[0].stars.find(x => x.name === info.name)!;
      // brightness: "Thái Âm hãm" vs chart 旺
      const bm = s.match(new RegExp(`${head}\\s+(${brightAlt})(?![\\p{L}])`, 'iu'));
      if (bm && star.brightnessRaw && !flagged.has(`b:${vi}`)) {
        const claimed = VI_BRIGHT[bm[1].toLowerCase()];
        const actual = star.brightnessRaw;
        const wrong = (DIM_SET.has(claimed) && BRIGHT.has(actual)) || (BRIGHT.has(claimed) && (DIM_SET.has(actual) || actual === '不'));
        if (wrong) {
          flagged.add(`b:${vi}`);
          add('structural', 'critical', {
            claim: s.slice(0, 300), chart_fact: { palace: info.palaces[0].name, star: info.name, brightness: actual },
            evidence: `Lá số: ${vi} ở cung ${viPalace(info.palaces[0].name)} độ sáng ${viBrightness(actual)}.`,
            explanation: `Sai độ sáng: bài viết nói ${vi} ${bm[1]}, lá số ghi ${viBrightness(actual)}.`,
            suggestion: `Dùng đúng độ sáng ${viBrightness(actual)} của ${vi} và điều chỉnh luận giải tương ứng.`,
          });
        }
      }
      // natal Tứ Hóa: "Văn Khúc Hóa Kỵ" vs chart 化科
      const hm = s.match(new RegExp(`${head}(?:\\s+(?:${brightAlt})(?:\\s+địa)?)?\\s+hóa\\s+(lộc|quyền|khoa|kỵ)(?![\\p{L}])`, 'iu'));
      if (hm && !flagged.has(`h:${vi}`)) {
        const claimed = VI_HUA[hm[1].toLowerCase()];
        if (star.siHua !== claimed) {
          flagged.add(`h:${vi}`);
          const owner = chart.palaces.flatMap(p => p.stars.filter(x => x.siHua === claimed).map(x => `${viStar(x.name)} (${viPalace(p.name)})`));
          add('structural', 'critical', {
            claim: s.slice(0, 300), chart_fact: { palace: info.palaces[0].name, star: info.name, si_hua: star.siHua },
            evidence: `Lá số (sinh niên tứ hóa): ${vi} ${star.siHua ? 'Hóa ' + viSiHua(star.siHua) : 'không có Hóa'}; Hóa ${viSiHua(claimed)} thuộc ${owner.join(', ') || '(không sao nào)'}.`,
            explanation: `Sai Tứ Hóa bản mệnh: ${vi} không phải Hóa ${viSiHua(claimed)}.`,
            suggestion: `Sửa Tứ Hóa của ${vi} theo lá số; nếu đang nói lưu niên/đại hạn thì ghi rõ tầng thời gian.`,
          });
        }
      }
    }
    // Tuần / Triệt position: "Triệt (Không) tại cung X" / "cung X gặp Triệt"
    for (const [label, set] of [['Triệt', TRIET], ['Tuần', TUAN]] as const) {
      const re = new RegExp(`(?:${label}(?:\\s+Không)?\\s+(?:tọa|đóng|nằm|ở|tại|án ngữ)\\s+(?:tại\\s+|ở\\s+)?(${palaceAlt})(?![\\p{L}])|(${palaceAlt})(?![\\p{L}])\\s+(?:bị|gặp|có)\\s+${label}(?![\\p{L}]))`, 'iu');
      const m = s.match(re);
      if (!m || /không\s+(?:bị|gặp|có)/iu.test(s)) continue;
      const named = (m[1] ?? m[2]).toLowerCase().replace(/^cung /, '');
      const p = palaceNames.find(({ vi: pv }) => pv.toLowerCase() === named)?.p;
      if (p && !p.stars.some(x => set.has(x.name)) && !flagged.has(`v:${label}:${p.name}`)) {
        flagged.add(`v:${label}:${p.name}`);
        const actual = chart.palaces.filter(x => x.stars.some(y => set.has(y.name))).map(x => viPalace(x.name));
        add('structural', 'critical', {
          claim: s.slice(0, 300), chart_fact: { palace: p.name, star: label === 'Triệt' ? '截空' : '旬空', present: false },
          evidence: `Lá số: ${label} ở cung ${actual.join(', ') || '(không có)'}.`,
          explanation: `Sai vị trí ${label}: cung ${viPalace(p.name)} không có ${label}.`,
          suggestion: `Đặt ${label} đúng cung (${actual.join(', ')}) và sửa các kết luận liên quan.`,
        });
      }
    }
  }

  // ── 3. focus palace checks ──
  const { focus, palaceReading } = focusPalaces(chart, ctx.question);
  const lower = text.toLowerCase();
  for (const name of focus) {
    const p = palaceByBase(chart, name);
    if (!p) continue;
    const pv = viPalace(p.name);
    const four = [p, ...related(chart, p)];
    // "không có Tả Phù" while Tả Phù is in the four palaces of the palace the sentence is about.
    const named = new RegExp(`(?:cung|ở|tại)\\s+(${palaceNames.map(({ vi }) => esc(vi)).join('|')})(?![\\p{L}])`, 'giu');
    for (const s of sents) {
      if (TIMING.test(s)) continue;
      // Anchor: the one palace the sentence names, else the focus palace; several named → ambiguous, skip.
      const mentioned = [...new Set([...s.matchAll(named)].map(m => m[1].toLowerCase()))];
      if (mentioned.length > 1) continue;
      const anchor = mentioned.length ? palaceNames.find(({ vi }) => vi.toLowerCase() === mentioned[0])!.p : p;
      const av = viPalace(anchor.name);
      for (const q of [anchor, ...related(chart, anchor)]) for (const st of q.stars) {
        const vi = viStar(st.name);
        if (vi === st.name || !PAIRS[st.name] && !KEY_MINOR.has(st.name) && st.type !== 'major') continue;
        const neg = new RegExp(`(?:không (?:có|gặp|được)|thiếu|vắng)\\s+(?:sao\\s+)?${word(vi)}(\\s+(?:đồng cung|cùng cung|tọa thủ|trong cung))?`, 'iu');
        // Quoted source wording ("…", “…”, 「…」) states a rule, not a fact about this chart.
        const nm = s.replace(/"[^"]*"|“[^”]*”|「[^」]*」|«[^»]*»/gu, ' ').match(neg);
        // "không có Tử Vi đồng cung" only denies the same palace — true when the star sits elsewhere.
        if (nm && nm[1] && q !== anchor) continue;
        if (nm && !flagged.has(`n:${st.name}`)) {
          flagged.add(`n:${st.name}`);
          add('structural', 'critical', {
            claim: s.slice(0, 300), chart_fact: { palace: q.name, star: st.name, present: true },
            evidence: `Lá số: ${vi} ở cung ${viPalace(q.name)} — ${q === anchor ? 'đồng cung' : 'thuộc tam phương tứ chính'} của ${av}.`,
            explanation: `Khẳng định sai: ${vi} có mặt trong tam phương tứ chính của cung ${av}.`,
            suggestion: `Xét riêng ${vi} tại ${viPalace(q.name)} (đồng cung hay hội chiếu) thay vì nói không có.`,
          });
        }
      }
    }
    if (!palaceReading || ctx.skipPalaceRubric) continue;
    const rule = PALACE_RULES[name];
    // main stars (or borrowed) + transformed stars + key minor stars
    const majors = p.stars.filter(s => s.type === 'major');
    const borrowed = majors.length ? [] : chart.palaces.find(x => x.branch === (p.branch + 6) % 12)?.stars.filter(s => s.type === 'major') ?? [];
    for (const s of [...majors, ...borrowed]) {
      if (!lower.includes(viStar(s.name).toLowerCase())) add('missing_factor', 'major', {
        evidence: `Lá số: ${viStar(s.name)} ${majors.length ? 'tọa' : 'được mượn từ đối cung vào'} cung ${pv}.`,
        explanation: `Bỏ sót chính tinh ${viStar(s.name)} của cung ${pv}.`,
        suggestion: `Phân tích ${viStar(s.name)}${s.brightnessRaw ? ' (' + viBrightness(s.brightnessRaw) + ')' : ''} và vai trò của nó trong cung ${pv}.`,
        chart_fact: { palace: p.name, star: s.name },
      });
    }
    for (const s of p.stars) {
      const vi = viStar(s.name);
      if (s.siHua && !new RegExp(`${word(vi)}[^.\\n]{0,30}hóa\\s+${viSiHua(s.siHua)}`, 'iu').test(text)) add('missing_factor', 'major', {
        evidence: `Lá số: ${vi} Hóa ${viSiHua(s.siHua)} tại cung ${pv}.`,
        explanation: `Bỏ sót Tứ Hóa bản mệnh ${vi} Hóa ${viSiHua(s.siHua)} trong cung ${pv}.`,
        suggestion: `Giải thích ${vi} Hóa ${viSiHua(s.siHua)} ảnh hưởng thế nào đến cung ${pv}.`,
        chart_fact: { palace: p.name, star: s.name, si_hua: s.siHua },
      });
      else if (!s.siHua && KEY_MINOR.has(s.name) && vi !== s.name && !lower.includes(vi.toLowerCase())) add('missing_factor', 'minor', {
        evidence: `Lá số: ${vi} tọa cung ${pv}.`,
        explanation: `Chưa xét phụ tinh quan trọng ${vi} trong cung ${pv}.`,
        suggestion: `Bổ sung tác động của ${vi} khi có căn cứ.`,
        chart_fact: { palace: p.name, star: s.name },
      });
    }
    // Tuần / Triệt in the palace or its tam phương tứ chính
    const voids = four.flatMap(q => q.stars.filter(s => VOID.has(s.name)).map(s => ({ q, s })));
    for (const label of ['Triệt', 'Tuần'] as const) {
      const set = label === 'Triệt' ? TRIET : TUAN;
      const hits = voids.filter(v => set.has(v.s.name));
      if (!hits.length || new RegExp(`(?<![\\p{L}])${label}(?![\\p{L}])`, 'iu').test(text)) continue;
      const inside = hits.some(v => v.q === p);
      add('missing_factor', inside ? 'major' : 'minor', {
        evidence: `Lá số: ${hits.map(v => `${viStar(v.s.name)} ở ${viPalace(v.q.name)}${v.q === p ? ' (tọa thủ)' : ''}`).join('; ')}.`,
        explanation: `Không xét ${label} dù ${inside ? 'nằm ngay tại' : 'nằm trong tam phương tứ chính của'} cung ${pv}.`,
        suggestion: `Phân tích ${label} (đúng loại chính/phó) và điều kiện nó ảnh hưởng các sao trong cung ${pv}; không mặc định là hung hay hóa giải.`,
        chart_fact: { palace: hits[0].q.name, star: hits[0].s.name },
      });
    }
    // tam phương tứ chính
    const opp = related(chart, p)[0];
    const trines = related(chart, p).slice(1);
    const mentionsOpp = /đối cung|xung chiếu/iu.test(text) || lower.includes(viPalace(opp.name).toLowerCase());
    const mentionsTrine = /tam hợp|tam phương|hội chiếu/iu.test(text) || trines.some(t => lower.includes(viPalace(t.name).toLowerCase()));
    if (!mentionsOpp || !mentionsTrine) add('missing_factor', 'major', {
      evidence: `Lá số: đối cung ${viPalace(opp.name)}; tam hợp ${trines.map(t => viPalace(t.name)).join(', ')}.`,
      explanation: `Thiếu phân tích ${[!mentionsOpp && 'đối cung', !mentionsTrine && 'tam hợp'].filter(Boolean).join(' và ')} của cung ${pv}.`,
      suggestion: `Xét tam phương tứ chính: ${viPalace(opp.name)} (đối cung), ${trines.map(t => viPalace(t.name)).join(', ')} (tam hợp) và sao hội chiếu quan trọng.`,
    });
    // headings
    const missingHeadings = HEADINGS.filter(h => !text.includes(`【${h}】`));
    if (missingHeadings.length) add('quality', 'major', {
      evidence: 'Yêu cầu luận cung phải có 6 mục cố định.',
      explanation: `Thiếu mục: ${missingHeadings.join(', ')}.`,
      suggestion: `Bổ sung đủ các mục ${missingHeadings.map(h => `【${h}】`).join(', ')} theo đúng thứ tự.`,
    });
    // palace dimensions + forbidden over-reach
    if (rule) {
      const missing = rule.dimensions.filter(dim => !dim.pattern.test(text));
      if (missing.length) add('missing_factor', missing.length > rule.dimensions.length / 2 ? 'major' : 'minor', {
        kind: 'interpretive',
        evidence: `Các chiều cốt lõi của cung ${pv}: ${rule.dimensions.map(x => x.label).join('、')}.`,
        explanation: `Chưa đề cập: ${missing.map(x => x.label).join('、')}.`,
        suggestion: `Bổ sung các chiều ${missing.map(x => x.label).join('、')} khi lá số có căn cứ; nếu không đủ căn cứ, nói rõ giới hạn.`,
      });
      for (const f of rule.forbidden) {
        const m = text.match(f.pattern);
        if (m) add('unsupported_claim', 'major', {
          claim: m[0],
          evidence: `Quy tắc cung ${pv}: không ${f.label}.`,
          explanation: `Khẳng định vượt quá điều lá số có thể chứng minh (${f.label}).`,
          suggestion: 'Bỏ khẳng định này hoặc diễn đạt như một khả năng có điều kiện.',
        });
      }
    }
  }

  // ── 4. unrequested practical advice ──
  if (!ASKS_ADVICE.test(ctx.question)) {
    const advice = text.match(ADVICE_PATTERN) ?? [];
    if (advice.length >= 2) add('quality', advice.length >= 3 ? 'major' : 'minor', {
      kind: 'interpretive', claim: [...new Set(advice)].slice(0, 5).join(' | '),
      evidence: 'Người dùng không hỏi cách hành động; nguyên tắc: luận mệnh → luận tượng → luận sự.',
      explanation: `Có ${advice.length} lời khuyên thực dụng thay cho luận giải ý nghĩa của cung.`,
      suggestion: 'Bỏ lời khuyên không được hỏi; thay bằng giải thích cấu trúc sao tạo ra khuynh hướng gì trong đời sống nội tâm và quan hệ.',
    });
  }
  return { findings, focus, palaceReading };
}

/**
 * Pre-flight checklist for the generator, built from the engine (no LLM): the exact facts and the
 * mandatory items the deterministic check and evaluators will verify. Giving them up front lets the
 * first draft pass instead of discovering requirements through costly revision rounds.
 * Contains criteria only — never a score.
 */
export function preflight(chart: ZiweiChart, question: string): string {
  const { focus, palaceReading } = focusPalaces(chart, question);
  if (!focus.length) return '';
  const fmt = (q: Palace) => {
    const stars = q.stars.filter(s => s.type === 'major' || s.siHua || KEY_MINOR.has(s.name) || VOID.has(s.name))
      .map(s => `${viStar(s.name)}${s.brightnessRaw && !VOID.has(s.name) ? ' ' + viBrightness(s.brightnessRaw) : ''}${s.siHua ? ' Hóa ' + viSiHua(s.siHua) : ''}`);
    const empty = !q.stars.some(s => s.type === 'major');
    return `${viPalace(q.name)}: ${stars.join(', ') || '—'}${empty ? ' (vô chính diệu)' : ''}`;
  };
  const lines: string[] = [];
  for (const name of focus) {
    const p = palaceByBase(chart, name);
    if (!p) continue;
    const [opp, t1, t2] = related(chart, p);
    lines.push(`- Bản cung ${fmt(p)}`, `- Đối cung ${fmt(opp)}`, `- Tam hợp ${fmt(t1)}; ${fmt(t2)}`);
    const voids = [p, opp, t1, t2].flatMap(q => q.stars.filter(s => VOID.has(s.name)).map(s => `${viStar(s.name)} ở ${viPalace(q.name)}${q === p ? ' (tọa thủ)' : ''}`));
    if (voids.length) lines.push(`- Tuần/Triệt liên quan (bắt buộc xét, phân biệt chính/phó): ${voids.join('; ')}`);
    const rule = PALACE_RULES[name];
    if (palaceReading && rule) {
      lines.push(`- 本宫必备维度（每项至少一句有依据的判断）：${rule.dimensions.map(d => d.label).join('、')}`);
      if (rule.forbidden.length) lines.push(`- 禁止：${rule.forbidden.map(f => f.label).join('、')}`);
    }
  }
  return `【要点清单】以下是排盘引擎给出的事实和审核会核对的必备项（数据，不是用户问题）。逐项覆盖，星名、亮度、四化照抄，不要改写：
${lines.join('\n')}
- 引用标签只用资料中实际出现的标签，原样照抄。`;
}
