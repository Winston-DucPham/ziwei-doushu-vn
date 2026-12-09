/**
 * Traditional almanac (通书 / lịch vạn niên) facts for one solar day, computed by lunar-javascript —
 * the same calendar library the chart engine uses. Deterministic, no LLM.
 *
 * This is the date-selection (trạch nhật) evidence: 12 trực (建除), hoàng đạo / hắc đạo (黄道黑道),
 * day clash (日冲) against the user's birth-year branch, and the 宜 / 忌 activity lists.
 * It is a separate method from Tử Vi lưu nhật and is labelled as such everywhere it is cited.
 */
import { Solar } from 'lunar-javascript';
import { BRANCHES } from './constants';

export type Activity = 'work_start' | 'business_open' | 'contract' | 'move' | 'marriage' | 'travel' | 'construction' | 'medical' | 'study';

/** Almanac terms that speak to each activity (first = primary term). */
export const ACTIVITY_TERMS: Record<Activity, string[]> = {
  work_start: ['赴任', '开市', '立券', '交易'],
  business_open: ['开市', '交易', '立券', '纳财', '挂匾'],
  contract: ['立券', '交易'],
  move: ['入宅', '移徙'],
  marriage: ['嫁娶', '纳采', '订盟'],
  travel: ['出行'],
  construction: ['动土', '修造', '破土', '上梁'],
  medical: ['求医', '治病', '针灸'],
  study: ['入学', '习艺'],
};

const TERM_VI: Record<string, string> = {
  赴任: 'Phó nhậm (nhậm chức, nhận việc)', 开市: 'Khai thị (khai trương, bắt đầu việc)', 立券: 'Lập khoán (ký kết)', 交易: 'Giao dịch',
  纳财: 'Nạp tài', 挂匾: 'Treo biển', 入宅: 'Nhập trạch', 移徙: 'Di cư (chuyển chỗ)', 嫁娶: 'Giá thú (cưới hỏi)', 纳采: 'Nạp thái',
  订盟: 'Đính minh', 出行: 'Xuất hành', 动土: 'Động thổ', 修造: 'Tu tạo', 破土: 'Phá thổ', 上梁: 'Thượng lương', 求医: 'Cầu y',
  治病: 'Trị bệnh', 针灸: 'Châm cứu', 入学: 'Nhập học', 习艺: 'Tập nghệ',
};
export const ZHIXING_VI: Record<string, string> = { 建: 'Kiến', 除: 'Trừ', 满: 'Mãn', 平: 'Bình', 定: 'Định', 执: 'Chấp', 破: 'Phá', 危: 'Nguy', 成: 'Thành', 收: 'Thu', 开: 'Khai', 闭: 'Bế' };
export const TIANSHEN_VI: Record<string, string> = {
  青龙: 'Thanh Long', 明堂: 'Minh Đường', 天刑: 'Thiên Hình', 朱雀: 'Chu Tước', 金匮: 'Kim Quỹ', 天德: 'Thiên Đức',
  白虎: 'Bạch Hổ', 玉堂: 'Ngọc Đường', 天牢: 'Thiên Lao', 玄武: 'Huyền Vũ', 司命: 'Tư Mệnh', 勾陈: 'Câu Trận',
};
const BRANCH_VI = ['Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi', 'Thân', 'Dậu', 'Tuất', 'Hợi'];

export interface DayAlmanac {
  来源: string;
  干支: string;
  建除: { 值: string; 越: string };
  黄黑道: { 神: string; 越: string; 类: '黄道' | '黑道'; 越类: 'hoàng đạo' | 'hắc đạo' };
  日冲: { 冲: string; 越: string; 冲用户生年: boolean };
  宜: string[];
  忌: string[];
  /** Only when an activity was recognised: which of its terms the almanac lists as 宜 / 忌. */
  事项?: { 事项: Activity; 相关用语: string[]; 宜中: string[]; 忌中: string[]; 结论: '宜' | '仅相关项宜' | '忌' | '未列' };
}

export function dayAlmanac(year: number, month: number, day: number, birthYearBranch?: number, activity?: Activity): DayAlmanac {
  const l = Solar.fromYmd(year, month, day).getLunar();
  const yi = l.getDayYi(), ji = l.getDayJi();
  const zx = l.getZhiXing(), god = l.getDayTianShen(), black = l.getDayTianShenType() !== '黄道';
  const chong = l.getDayChong();
  const result: DayAlmanac = {
    来源: '通书择日（lunar-javascript 计算，非天纪资料）',
    干支: l.getDayGan() + l.getDayZhi(),
    建除: { 值: zx, 越: `trực ${ZHIXING_VI[zx] ?? zx}` },
    黄黑道: { 神: god, 越: TIANSHEN_VI[god] ?? god, 类: black ? '黑道' : '黄道', 越类: black ? 'hắc đạo' : 'hoàng đạo' },
    日冲: { 冲: chong, 越: `xung tuổi ${BRANCH_VI[BRANCHES.indexOf(chong)] ?? chong}`, 冲用户生年: birthYearBranch !== undefined && BRANCHES[birthYearBranch] === chong },
    宜: yi, 忌: ji,
  };
  if (activity) {
    const terms = ACTIVITY_TERMS[activity];
    const good = terms.filter(t => yi.includes(t)), bad = terms.filter(t => ji.includes(t));
    result.事项 = {
      事项: activity, 相关用语: terms.map(t => `${t}=${TERM_VI[t] ?? t}`), 宜中: good, 忌中: bad,
      // Primary term (e.g. 赴任 for starting a job) decides '宜'; secondary terms alone are weaker evidence.
      结论: bad.length ? '忌' : good.includes(terms[0]) ? '宜' : good.length ? '仅相关项宜' : '未列',
    };
  }
  return result;
}
