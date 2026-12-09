/**
 * Deterministic task checks — mandatory publication rules that depend on what was asked, not on the
 * palace: does the draft answer the question first, use the routed methodology, state known knowledge
 * gaps, keep unrelated palace analysis from dominating, and get the almanac facts right?
 */
import type { ZiweiChart } from '@/lib/ziwei/types';
import type { DayAlmanac } from '@/lib/ziwei/almanac';
import { ZHIXING_VI } from '@/lib/ziwei/almanac';
import { viPalace } from '@/lib/i18n/vi';
import type { TaskPlan } from '@/lib/ai/intent';
import { ACTIVITY_DIMS } from '@/lib/ai/intent';
import { rootCauseOf, type Finding, type FindingCategory, type RootCause, type Severity } from './schema';

export const ALMANAC_LABEL = '[Lịch pháp · Trạch nhật]';
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const DIM_TOPIC: Record<string, string> = { career: 'sự nghiệp', wealth: 'tài vận', home: 'điền trạch', move: 'thiên di', love: 'tình cảm', health: 'sức khỏe' };

export interface TaskMetrics { chars: number; answerFirst: boolean; citesAlmanac: boolean; statesLimitation: boolean; offTaskPalaces: string[]; natalTopics: string[]; natalShare: number }
export interface TaskCheckInput { plan: TaskPlan; answer: string; chart: ZiweiChart; almanac?: DayAlmanac[] }

const VERDICT = /\b(?:nen|khong nen|tot|xau|dep|phu hop|thuan|bat loi|kieng|dung duoc|co the dung|de dat|than trong|can nhac|chua phai|khong hop|hop)\b/;
const LIMITATION = /khong co (?:quy tac|nguyen tac|tu lieu|du lieu|doan)|chi co cach|gioi han|han che|chua co (?:quy tac|tu lieu|du lieu)|la suy luan|chi la suy luan/;
const TIMING_LABEL = /\[(?:Lá số · (?:Lưu|Tiểu hạn|Đại hạn)|Lịch pháp)/u;
const HEDGE = /khac|neu|uu tien|chon|nen tim|tranh|khong phai/;

export function taskMetrics({ plan, answer, chart }: TaskCheckInput): TaskMetrics {
  const body = answer.replace(/^\s*\*\*【[^】]*】\*\*\s*$/gmu, '').trim();
  const lead = fold(body.split(/\n\s*\n/)[0] ?? '').slice(0, 600);
  const dates = plan.intent.dates.map(d => { const [, m, dd] = d.split('-').map(Number); return `${dd}/${m}`; });
  const mentionsDate = !dates.length || dates.some(d => lead.includes(d)) || /ngay (?:nay|do|tren)/.test(lead) || plan.intent.scope === 'range';
  const palaceLabel = new Map(chart.palaces.map(p => [`[Lá số · ${viPalace(p.name)}]`.toLowerCase(), p.name.replace(/宫$/, '')]));
  const relevant = new Set(plan.relevantPalaces);
  const offTask = new Set<string>(), topics = new Set<string>();
  const allowedTopics = (plan.intent.activity ? ACTIVITY_DIMS[plan.intent.activity] : []).map(d => DIM_TOPIC[d]).filter(Boolean);
  let cited = 0, natalOnly = 0;
  for (const s of body.split(/(?<=[.!?])\s+|\n+/u)) {
    const labels = s.match(/\[[^\]\n]+\]/g) ?? [];
    if (!labels.length) continue;
    cited++;
    for (const l of labels) {
      const p = palaceLabel.get(l.toLowerCase());
      if (p && relevant.size && !relevant.has(p)) offTask.add(viPalace(p));
      const t = /^\[Dataset v4 · (.+)\]$/u.exec(l)?.[1];
      if (t && !allowedTopics.includes(t.toLowerCase())) topics.add(t);
    }
    if (!labels.some(l => TIMING_LABEL.test(l))) natalOnly++;
  }
  return {
    chars: body.length, answerFirst: VERDICT.test(lead) && mentionsDate, citesAlmanac: answer.includes(ALMANAC_LABEL),
    statesLimitation: LIMITATION.test(fold(answer)), offTaskPalaces: [...offTask], natalTopics: [...topics],
    natalShare: cited ? Math.round((natalOnly / cited) * 100) / 100 : 0,
  };
}

export function checkTask(input: TaskCheckInput): Finding[] {
  const { plan, answer, almanac } = input;
  const out: Finding[] = [];
  const add = (category: FindingCategory, severity: Severity, root: RootCause, f: Pick<Finding, 'explanation' | 'suggestion' | 'evidence'> & Partial<Finding>) =>
    out.push({ id: `task-${out.length + 1}`, category, severity, kind: 'objective', origin: 'deterministic', ...f, root_cause: rootCauseOf(category, root) });
  const firstParagraph = answer.replace(/^\s*\*\*【[^】]*】\*\*\s*$/gmu, '').trim().split(/\n\s*\n/)[0] ?? '';
  const plain = fold(firstParagraph).replace(/\[[^\]\n]+\]|\*+/g, '').trim();
  if (/^(?:(?:nhin chung|tong the|ngay nay)[:, ]+)?(?:co ca mat tot va mat xau|co the tot cung co the xau|(?:chon|khong chon) cung duoc[, ]+(?:khong chon|chon) cung duoc|con tuy (?:hoan canh|tinh hinh))[.! ]*$/u.test(plain)) {
    add('quality', 'major', 'presentation', {
      evidence: firstParagraph,
      explanation: 'Đoạn mở chỉ nêu hai khả năng hoặc nói tùy hoàn cảnh mà chưa trả lời câu hỏi.',
      suggestion: 'Nêu điều có căn cứ trực tiếp nhất; nếu hai cách hiểu chưa phân định được, chỉ ra dữ kiện còn thiếu.',
    });
  }
  if (plan.intent.primary === 'natal') return out;
  const m = taskMetrics(input);
  const suff = plan.sufficiency;

  if (!m.answerFirst) add('off_task', 'major', 'presentation', {
    evidence: `Câu hỏi: ${plan.intent.primary}${plan.intent.dates.length ? ' · ' + plan.intent.dates.join(', ') : ''}`,
    explanation: 'Đoạn đầu không trả lời thẳng câu hỏi được hỏi.',
    suggestion: 'Mở bài bằng kết luận có điều kiện cho đúng ngày/việc được hỏi, rồi mới nêu căn cứ.',
  });
  if (suff.missing.length && !m.statesLimitation) add('methodology', 'major', 'presentation', {
    evidence: suff.limitation ?? '', explanation: 'Không nói rõ giới hạn tư liệu đã biết của phương pháp.',
    suggestion: `Thêm một câu nêu giới hạn: ${suff.limitation ?? ''}`.slice(0, 200),
  });

  if (plan.intent.primary === 'date_selection') {
    if (suff.have.some(h => h.startsWith('Trạch nhật')) && !m.citesAlmanac) add('methodology', 'major', 'missing_methodology', {
      evidence: ALMANAC_LABEL, explanation: 'Câu hỏi chọn ngày nhưng không dùng căn cứ trạch nhật đã cung cấp (trực, hoàng/hắc đạo, xung, nên/kỵ).',
      suggestion: `Nêu trực, hoàng đạo/hắc đạo, ngày xung và mục nên/kỵ liên quan đến việc được hỏi, kèm ${ALMANAC_LABEL}.`,
    });
    // Unrelated natal analysis dominating: several off-task palaces / natal topics, or mostly natal-only sentences.
    const sprawl = m.offTaskPalaces.length + m.natalTopics.length;
    if (sprawl >= 3 || (m.natalShare > 0.5 && m.chars > plan.targetChars)) add('off_task', 'major', 'missing_methodology', {
      evidence: `Cung không liên quan: ${m.offTaskPalaces.join(', ') || '—'}; chủ đề bản mệnh: ${m.natalTopics.join(', ') || '—'}; ${Math.round(m.natalShare * 100)}% câu có trích dẫn chỉ dựa vào bản mệnh.`,
      explanation: 'Phân tích bản mệnh không liên quan đến ngày được hỏi chiếm phần lớn bài.',
      suggestion: 'Bỏ các đoạn luận cung/chủ đề bản mệnh không gắn với ngày; chỉ giữ cung lưu nhật, Tứ Hóa ngày vào cung liên quan và căn cứ trạch nhật.',
    });
    if (m.chars > plan.targetChars * 1.75) add('quality', 'minor', 'presentation', {
      evidence: `${m.chars} ký tự (mục tiêu ~${plan.targetChars})`, explanation: 'Bài quá dài so với câu hỏi chọn ngày.',
      suggestion: 'Rút gọn còn kết luận, 2–3 căn cứ quyết định và giới hạn.',
    });
    // Almanac facts are engine facts: contradicting them is a calculation error (single named day only).
    const day = plan.intent.scope === 'single' ? almanac?.[0] : undefined;
    if (day) {
      for (const s of answer.split(/(?<=[.!?])\s+|\n+/u)) {
        const f = fold(s);
        if (HEDGE.test(f)) continue;
        const claimsYellow = /\bhoang dao\b/.test(f) && !/hac dao/.test(f), claimsBlack = /\bhac dao\b/.test(f) && !/hoang dao/.test(f);
        if ((claimsYellow && day.黄黑道.类 === '黑道') || (claimsBlack && day.黄黑道.类 === '黄道')) add('structural', 'critical', 'calculation', {
          claim: s.slice(0, 300), evidence: `Lịch: ${day.黄黑道.越} — ${day.黄黑道.越类}`,
          explanation: `Sai: ngày này là ${day.黄黑道.越类} (${day.黄黑道.越}).`, suggestion: `Sửa thành ${day.黄黑道.越类} ${day.黄黑道.越}.`,
        });
        const truc = /\btruc (kien|tru|man|binh|dinh|chap|pha|nguy|thanh|thu|khai|be)\b/.exec(f)?.[1];
        const actual = fold(ZHIXING_VI[day.建除.值] ?? '');
        if (truc && actual && truc !== actual) add('structural', 'critical', 'calculation', {
          claim: s.slice(0, 300), evidence: `Lịch: ${day.建除.越}`, explanation: `Sai trực: ngày này là ${day.建除.越}.`, suggestion: `Sửa thành ${day.建除.越}.`,
        });
      }
    }
  }
  if (plan.intent.primary === 'compatibility' && suff.missing.includes('other_chart') && !/ngay sinh|gio sinh|thong tin sinh|ngay thang nam sinh/.test(fold(answer))) {
    add('methodology', 'major', 'missing_methodology', {
      evidence: 'Chỉ có một lá số', explanation: 'So hợp tuổi khi chưa có lá số người kia.', suggestion: 'Nói rõ cần ngày giờ sinh của người kia; không kết luận hợp hay không hợp.',
    });
  }
  return out;
}
