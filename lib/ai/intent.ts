/**
 * Task-aware routing for /api/interpret — deterministic, before any generation.
 *
 *   classifyIntent  → which kind of question this is (natal, fortune cycle, date selection, compatibility)
 *   methodPlan      → the domain methodology: mandatory objectives, evidence, what to leave out
 *   sufficiency     → does the approved material actually contain what that method needs?
 *
 * Root cause this fixes (trace a17bd0be, "25/11 này có phải ngày tốt để onboard không"): the date
 * question was routed like a natal reading — all 13 natal dataset topics were retrieved, reviewers
 * graded natal-palace completeness, and six revisions asked for knowledge the library does not have.
 */
import type { ZiweiChart } from '@/lib/ziwei/types';
import type { Activity } from '@/lib/ziwei/almanac';

export type IntentKind = 'natal' | 'fortune' | 'date_selection' | 'compatibility';
export type DatasetDimName = 'career' | 'overview' | 'personality' | 'love' | 'wealth' | 'health' | 'family' | 'children' | 'move' | 'friends' | 'home' | 'spirit' | 'parents';

export interface Intent {
  primary: IntentKind;
  kinds: IntentKind[];
  activity?: Activity;
  /** Resolved solar dates (YYYY-MM-DD) the question asks about. */
  dates: string[];
  /** One named date vs. "which day in month X". */
  scope: 'single' | 'range' | 'none';
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

const ACTIVITY_PATTERNS: [Activity, RegExp][] = [
  ['work_start', /onboard|nhan viec|vao lam|di lam (?:ngay dau|buoi dau)|bat dau (?:cong viec|lam viec|di lam)|nham chuc|nhan chuc|cong viec moi|cho lam moi|ngay dau di lam/],
  ['business_open', /khai truong|mo (?:cua hang|quan|shop|cong ty)|khai ban|ra mat cong ty/],
  ['contract', /ky (?:hop dong|ket|giay to)|ky hd\b/],
  ['move', /chuyen nha|nhap trach|don (?:nha|ve)|ve nha moi|chuyen van phong/],
  ['marriage', /dam cuoi|cuoi hoi|an hoi|dam hoi|ket hon|ruoc dau|\bcuoi\b/],
  ['travel', /xuat hanh|di xa|di du lich|len duong|bay (?:di|ve)/],
  ['construction', /dong tho|xay (?:nha|dung)|sua nha|cat noc|do mong/],
  ['medical', /phau thuat|mo (?:mat|tim|ruot|thua)|nhap vien|kham benh|chua benh/],
  ['study', /nhap hoc|di thi|thi cu|khai giang/],
];
const DATE_WORDS = /ngay (?:nao|gi) (?:tot|dep|hop)|ngay (?:tot|dep|xau|hoang dao|hac dao)|co (?:phai|la) ngay (?:tot|dep)|(?:chon|xem) ngay|trach nhat|ngay nao (?:thi|de|nen)|ngay \d{1,2}.{0,40}(?:tot|dep|xau|nen|hop)|\d{1,2}\s*[/.-]\s*\d{1,2}.{0,40}(?:tot|dep|xau|nen|hop)|(?:tot|dep|nen).{0,30}ngay \d{1,2}/;
const FORTUNE_WORDS = /luu nien|luu nguyet|nam nay|nam toi|nam sau|nam \d{4}|thang (?:nay|toi|sau|\d)|dai han|tieu han|van han|van nam|sap toi|thoi gian toi/;
const COMPAT_WORDS = /hop tuoi|xung tuoi voi|hop nhau|xem tuoi|tuoi (?:cua )?(?:anh|chi|em|ban|vo|chong|nguoi yeu).{0,20}(?:hop|ky)|hop voi (?:anh|chi|em|ban|vo|chong|nguoi yeu)|hop tac voi nguoi sinh/;

export function classifyIntent(question: string, timing: { days?: { solar: string }[]; month?: boolean; year?: boolean } = {}): Intent {
  const q = fold(question);
  const activity = ACTIVITY_PATTERNS.find(([, re]) => re.test(q))?.[0];
  const dates = timing.days?.map(d => d.solar) ?? [];
  const kinds: IntentKind[] = [];
  // A day question about an activity, or explicit "good day" wording, is date selection.
  if (DATE_WORDS.test(q) || (activity && (dates.length || /\bngay\b/.test(q)))) kinds.push('date_selection');
  if (COMPAT_WORDS.test(q)) kinds.push('compatibility');
  if (!kinds.includes('date_selection') && (FORTUNE_WORDS.test(q) || timing.month || timing.year)) kinds.push('fortune');
  if (!kinds.length || /(?:ban menh|la so goc|luan cung|luan menh)/.test(q)) kinds.push('natal');
  const primary = (['date_selection', 'compatibility', 'fortune', 'natal'] as IntentKind[]).find(k => kinds.includes(k))!;
  const scope = primary !== 'date_selection' ? 'none' : dates.length === 1 ? 'single' : dates.length > 1 ? 'range' : 'none';
  return { primary, kinds, activity, dates, scope };
}

/** Palaces (base names) that actually bear on each activity. */
export const ACTIVITY_PALACES: Record<Activity, string[]> = {
  work_start: ['官禄', '命宫', '迁移', '财帛'], business_open: ['财帛', '官禄', '命宫'], contract: ['财帛', '官禄'],
  move: ['田宅', '迁移'], marriage: ['夫妻', '命宫'], travel: ['迁移', '命宫'], construction: ['田宅'],
  medical: ['疾厄', '命宫'], study: ['官禄', '父母', '命宫'],
};
/** Natal dataset topics worth retrieving as background for each activity (instead of all 13). */
export const ACTIVITY_DIMS: Record<Activity, DatasetDimName[]> = {
  work_start: ['career'], business_open: ['career', 'wealth'], contract: ['wealth', 'career'], move: ['home', 'move'],
  marriage: ['love'], travel: ['move'], construction: ['home'], medical: ['health'], study: ['career'],
};
const ACTIVITY_VI: Record<Activity, string> = {
  work_start: 'nhận việc / bắt đầu công việc mới', business_open: 'khai trương', contract: 'ký kết', move: 'chuyển nhà / nhập trạch',
  marriage: 'cưới hỏi', travel: 'xuất hành', construction: 'động thổ / xây sửa', medical: 'khám chữa bệnh', study: 'nhập học / thi cử',
};

export interface Sufficiency {
  status: 'sufficient' | 'partial' | 'insufficient';
  have: string[];
  /** Ids of required material that is not available: never worth another revision round. */
  missing: ('date' | 'almanac' | 'liuri_rules' | 'other_chart' | 'period_facts')[];
  /** Vietnamese sentence the answer must convey when something is missing. */
  limitation?: string;
}

export interface SufficiencyInput { almanac: boolean; knowledge: string; hasPeriodFacts: boolean; otherChart?: boolean }

/** Approved Thiên Kỷ material counts as a daily-judging rule only if it judges (吉凶/宜忌/化忌) a 流日, not just how to lay it out. */
export const hasLiuRiRules = (knowledge: string) => /流日[^。\n]{0,40}(?:吉|凶|宜|忌|化忌|化禄)|(?:吉|凶|宜|忌)[^。\n]{0,40}流日/.test(knowledge);

export function sufficiency(intent: Intent, input: SufficiencyInput): Sufficiency {
  const have: string[] = [], missing: Sufficiency['missing'] = [], notes: string[] = [];
  if (intent.primary === 'date_selection') {
    if (intent.dates.length) have.push('Lưu nhật (engine)'); else { missing.push('date'); notes.push('chưa xác định được ngày dương lịch cụ thể cần xem'); }
    if (input.almanac && intent.dates.length) have.push('Trạch nhật (lịch vạn niên)');
    else if (!input.almanac) { missing.push('almanac'); notes.push('không có quy tắc trạch nhật truyền thống (trực, hoàng đạo/hắc đạo, nên/kỵ)'); }
    if (hasLiuRiRules(input.knowledge)) have.push('quy tắc luận lưu nhật (Thiên Kỷ)');
    else { missing.push('liuri_rules'); notes.push('tư liệu Thiên Kỷ chỉ có cách an cung lưu nhật, không có quy tắc xác định ngày tốt cho việc này'); }
  }
  if (intent.kinds.includes('compatibility')) {
    if (!input.otherChart) { missing.push('other_chart'); notes.push('chỉ có lá số của bạn, chưa có ngày giờ sinh của người kia nên không thể so hợp tuổi bằng lá số'); }
  }
  if (intent.primary === 'fortune') {
    if (input.hasPeriodFacts) have.push('vận hạn (engine)'); else { missing.push('period_facts'); notes.push('chưa xác định được năm/tháng cần xem'); }
  }
  const blocking = missing.includes('date') || missing.includes('almanac') || missing.includes('period_facts')
    || (intent.primary === 'compatibility' && missing.includes('other_chart'));
  return {
    status: !missing.length ? 'sufficient' : blocking ? 'insufficient' : 'partial',
    have, missing,
    limitation: notes.length ? `Giới hạn phương pháp: ${notes.join('; ')}.` : undefined,
  };
}

export interface TaskPlan {
  intent: Intent;
  sufficiency: Sufficiency;
  /** Palaces (base names) the answer may analyse; others are off-task background. */
  relevantPalaces: string[];
  targetChars: number;
  /** Prompt block for the generator (Chinese, like SYSTEM_PROMPT). Empty for natal questions. */
  generator: string;
  /** Criteria block for evaluators. Empty for natal questions. */
  evaluator: string;
}

const palaceBase = (n: string) => n.replace(/宫$/, '');

export function methodPlan(intent: Intent, suff: Sufficiency, chart: ZiweiChart, dayPalaces: string[] = []): TaskPlan {
  const lim = suff.limitation ? `\n- 资料局限（必须用一句话告诉用户，不得假装已有）：${suff.limitation}` : '';
  if (intent.primary === 'date_selection') {
    const act = intent.activity;
    const actPalaces = act ? ACTIVITY_PALACES[act] : ['命宫'];
    const day = [...new Set(dayPalaces.map(palaceBase))];
    // Day palace + its opposite and trines are part of the 流日 method; the activity palaces are the subject.
    const around = day.flatMap(n => {
      const p = chart.palaces.find(x => palaceBase(x.name) === n);
      return p ? [0, 4, 6, 8].map(o => chart.palaces.find(x => x.branch === (p.branch + o) % 12)!.name) : [];
    });
    const relevant = [...new Set([...actPalaces, ...around].map(palaceBase))];
    const actText = act ? `「${ACTIVITY_VI[act]}」` : '所问之事';
    const what = intent.scope === 'range' ? `在所给日期中为${actText}比较并挑出最合适的二至三天（排除今天以前的日期），逐日说明理由` : `所问日期是否适合${actText}`;
    const generator = `【任务路由】本题是择日问题（trạch nhật），不是本命单宫解读。上文“先论命再论象”与六段宫位标题不适用于本题，改用以下结构。
1. 第一段直接回答：${what}。点明所问事项是否被通书直接列宜或列忌，再说明是否值得优先选。仅相关事项列宜或原文未列时，直接说没有足够依据把它列为该事项的吉日；也不能据此称为禁忌。不要默认回答“用也可以、不用也可以”。
2. 通书择日依据：用 days 中的 择日 字段——建除值日、黄道/黑道、日冲是否冲用户生年、所问事项相关用语是否在宜/忌（看 事项.结论；“仅相关项宜”只算弱支持，不能说成该日宜此事）。引用 [Lịch pháp · Trạch nhật]，并说明这是传统通书口径。
3. ${suff.missing.includes('liuri_rules') ? '已知缺少以紫微流日判断该事项吉凶的原文；此时只按通书作择日判断，一句交代紫微的局限，无须展开本命宫位、四化、薪酬或心态。' : '用所给流日规则核对日化与事项宫。明确区分坐守与三合或对宫，引用 [Lá số · Lưu nhật]，仅在有依据时说明它怎样改变通书结论。'}${lim}
不要：解读与此事无关的本命宫位、逐宫罗列星曜、用本命性格描述代替该日吉凶依据、把一般工作日当吉日证据。答复以两段为宜，结论在首句，只保留改变判断的依据，避免重复；全文目标 900 字符以内。`;
    const evaluator = `【本题评审口径】任务类型：择日（${act ? ACTIVITY_VI[act] : '未指明事项'}）。按以下标准评分，不按本命单宫解读标准：
- palace_relevance 在本题表示“是否直接回答所问日期/事项并使用正确方法”：第一段未直接给出结论、用本命宫位解读代替择日、无关宫位分析占据篇幅，均应扣分（category=off_task 或 methodology）。
- completeness 只按以下必备项衡量：①直接结论 ②通书择日依据（建除、黄黑道、日冲、事项宜忌）③${suff.missing.includes('liuri_rules') ? '如实说明没有可用于断该日吉凶的紫微依据，检查有无超出资料的推断' : '用实际流日规则验证当天影响'} ④不确定性与资料局限。不要求逐一分析其他宫位或每一个四化落点；不得因未罗列无关宫位而扣分。
- 相关宫位：${relevant.map(n => `「${n}」`).join('')}。
- 已知资料缺口（不是作者遗漏，不要再要求补充；只检查答复是否如实说明）：${suff.missing.length ? suff.limitation : '无'}
- 每条 finding 填写 root_cause：calculation（盘面/通书事实算错或来源伪造）、unsupported_interpretation（推论无据）、omission（资料中有却遗漏）、missing_methodology（方法不对或答非所问）、missing_knowledge（所需规则资料根本没有提供）、presentation（结构、冗长、未先给结论）。`;
    return { intent, sufficiency: suff, relevantPalaces: relevant, targetChars: 900, generator, evaluator };
  }
  if (intent.primary === 'compatibility') {
    const generator = `【任务路由】本题问的是合婚/合作的相合程度。${suff.missing.includes('other_chart') ? '只有用户本人的命盘，没有对方的出生资料：第一段如实说明无法用命盘比较两人，并请用户提供对方的公历出生日期、时辰和性别；可简短说明本人夫妻/交友宫所显示的相处倾向（引用对应宫标签），但不得断言两人合或不合。' : '比较两张命盘相关宫位。'}${lim}`;
    const evaluator = `【本题评审口径】任务类型：合婚/合作比较。没有对方命盘时，正确做法是说明局限并请求资料；断言两人合或不合属 unsupported_interpretation。已知资料缺口：${suff.limitation ?? '无'}。每条 finding 填写 root_cause（见上）。`;
    return { intent, sufficiency: suff, relevantPalaces: ['夫妻', '仆役', '命宫'], targetChars: 1400, generator, evaluator };
  }
  if (intent.primary === 'fortune') {
    const generator = `【任务路由】本题是运限问题：先用一两句直接回答所问时段（写明年/月）的整体倾向，再用该时段的大限、流年或流月事实（命宫、四化落宫）说明依据；不要用本命单宫解读或当前大限代替所问时段，不逐宫罗列。${lim}`;
    const evaluator = `【本题评审口径】任务类型：运限。检查是否用了所问时段的运限层（大限/流年/流月）而非本命或当前大限替代、是否先直接回答所问时段；不要求完整的本命单宫六段解读。已知资料缺口：${suff.limitation ?? '无'}。每条 finding 填写 root_cause（calculation / unsupported_interpretation / omission / missing_methodology / missing_knowledge / presentation）。`;
    return { intent, sufficiency: suff, relevantPalaces: [], targetChars: 2000, generator, evaluator };
  }
  return { intent, sufficiency: suff, relevantPalaces: [], targetChars: 2400, generator: '', evaluator: '' };
}
