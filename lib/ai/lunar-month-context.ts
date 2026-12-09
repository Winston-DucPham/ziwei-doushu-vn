import { Solar } from 'lunar-javascript';
import { lunarMonthDayCount } from '@/lib/ziwei/lunar-solar';
import { getLiuNianSiHua, getLiuRiSiHua, getLiuYueSiHua, getYearStemIndex } from '@/lib/ziwei/sihua';
import { SCHOOL_AX } from '@/lib/ziwei/school-tables.generated';
import { BRANCHES } from '@/lib/ziwei/constants';
import { getDaXianIndexForYear } from '@/lib/ziwei/yunxian-context';
import type { ZiweiChart } from '@/lib/ziwei/types';
import type { ChatTurn } from './cli-providers';

const monthNames = ['gieng', 'hai', 'ba', 'tu', 'nam', 'sau', 'bay', 'tam', 'chin', 'muoi', 'muoi mot', 'chap'];
const monthPattern = /\bthang\s+(\d{1,2}|gieng|mot|hai|ba|tu|bon|nam|sau|bay|tam|chin|muoi hai|muoi mot|muoi|chap)\b/;
const lunarCalendar = /\b(am|luu nguyet|nhuan)\b/;
const yearOnly = /^(?:nam\s+)?((?:19|20)\d{2})[.!?\s]*$/;

function normalize(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim();
}

function monthOf(text: string) {
  const term = monthPattern.exec(text)?.[1];
  if (!term) return undefined;
  if (/^\d/.test(term)) return Number(term);
  if (term === 'mot') return 1;
  if (term === 'bon') return 4;
  if (term === 'muoi hai') return 12;
  return monthNames.indexOf(term) + 1;
}

function yearOf(text: string) {
  const bare = yearOnly.exec(text);
  const period = /\b(?:nam|(?:am|duong)(?: lich)?|luu nien)\s+((?:19|20)\d{2})\b/.exec(text);
  const monthYear = /\bthang\s+\d{1,2}\s*[/\-]\s*((?:19|20)\d{2})\b/.exec(text);
  const value = (bare ?? monthYear ?? period)?.[1];
  return value ? Number(value) : undefined;
}

function currentLunarYear() {
  const date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const [year, month, day] = date.split('-').map(Number);
  return Solar.fromYmd(year, month, day).getLunar().getYear();
}

// XIAOXIAN uses one-based branches. Age one starts at the table entry.
export function minorLimit(chart: ZiweiChart, year: number) {
  const age = year - chart.lunarInfo.lunarYear + 1;
  const start = SCHOOL_AX.XIAOXIAN[chart.lunarInfo.yearBranch + 1];
  if (!Number.isInteger(age) || age < 1 || !start) return;
  const step = chart.birthInfo.gender === 'male' ? 1 : -1;
  const branch = (start - 1 + step * ((age - 1) % 12) + 12) % 12;
  return { 年: year, 虚岁: age, 地支: BRANCHES[branch], 本命宫: chart.palaces.find(p => p.branch === branch)?.name };
}

/** Year-level evidence also applies when no month or day has been selected. */
export function annualContext(chart: ZiweiChart, question: string) {
  const text = normalize(question).replace(/\bsinh (?:vao )?nam \d{4}\b/g, '');
  const match = /\b(?:nam|luu nien|tieu han)\s+(\d{4}|nay|sau|toi|truoc)\b/.exec(text);
  if (!match && !/\b(?:luu nien|tieu han)\b/.test(text)) return;
  const term = match?.[1];
  const year = term && /^\d{4}$/.test(term) ? Number(term) : currentLunarYear()
    + (term === 'truoc' ? -1 : term === 'sau' || term === 'toi' ? 1 : 0);
  if (year < 1900 || year > 2100) return;
  const branch = (year - 4) % 12;
  return { 年: year, 小限: minorLimit(chart, year), 大限: chart.daXians[getDaXianIndexForYear(chart, year)],
    流年命宫: chart.palaces.find(p => p.branch === branch)?.name,
    四化: getLiuNianSiHua(year).transforms };
}

/** Only user-specified periods select overlays; assistant citations are never dates of reference. */
export function lunarMonthContext(chart: ZiweiChart, messages: ChatTurn[]) {
  const turns = messages.filter(m => m.role === 'user').map(m => normalize(m.content)).reverse();
  const [latest, previous = ''] = turns;
  if (!latest) return;
  const previousWasLunar = lunarCalendar.test(previous) && monthOf(previous) !== undefined;
  const refersBack = previousWasLunar && (yearOnly.test(latest) || /\bthang (do|ay)\b/.test(latest));
  const period = refersBack ? previous : latest;
  if (!lunarCalendar.test(period) && !(previousWasLunar && !period.includes('duong'))) return;

  const month = monthOf(period);
  if (!month || month > 12) return;
  const priorPeriod = turns.slice(1).find(t => !/\bsinh\b/.test(t) &&
    (yearOnly.test(t) || /\b(nam|luu nien|thang)\b/.test(t)) && yearOf(t));
  const specified = yearOf(latest) ?? (/\bnam nay\b/.test(latest) ? currentLunarYear() : yearOf(priorPeriod ?? ''));
  const year = specified ?? currentLunarYear();
  const leap = /\bnhuan\b/.test(period);
  return monthFacts(chart, year, month, leap, specified === undefined);
}

function monthFacts(chart: ZiweiChart, year: number, month: number, leap: boolean, defaultYear: boolean) {
  const days = lunarMonthDayCount(year, month, leap);
  if (!days) return { 年: year, 月: month, 闰月: leap, 状态: '此年月不在历表内或不存在，不能排流月。' };

  const yearBranch = (year - 4) % 12;
  const palaceAt = (branch: number) => chart.palaces.find(p => p.branch === branch)?.name;
  const dx = chart.daXians[getDaXianIndexForYear(chart, year)];
  const placements = (transforms: Record<string, string>) => Object.entries(transforms).map(([化, 星]) => ({
    化, 星, 本命宫: chart.palaces.find(p => p.stars.some(s => s.name === 星))?.name,
  }));
  const overlay = (day: number) => {
    const flow = getLiuYueSiHua(getYearStemIndex(year), month, {
      isLeapMonth: leap, liuriDay: day, nextYearStem: getYearStemIndex(year + 1),
    });
    // Đẩu Quân: từ chi lưu niên lùi theo tháng sinh, tiến theo giờ sinh và tháng đang xem.
    const monthBranch = (yearBranch - Math.abs(chart.lunarInfo.lunarMonth) + chart.birthInfo.hour
      + month + (leap && day > 15 ? 1 : 0) + 12) % 12;
    return {
      流月命宫: { 地支: BRANCHES[monthBranch], 本命宫: palaceAt(monthBranch),
        对宫: palaceAt((monthBranch + 6) % 12), 三合: [palaceAt((monthBranch + 4) % 12), palaceAt((monthBranch + 8) % 12)] },
      月干: flow.stemName,
      四化: placements(flow.transforms),
    };
  };
  return {
    年: year, 月: month, 闰月: leap, 默认当年: defaultYear,
    小限: minorLimit(chart, year), 所问年大限: dx && { 宫: dx.palaceName, 起岁: dx.startAge, 止岁: dx.endAge },
    流年: { 命宫地支: BRANCHES[yearBranch], 本命宫: palaceAt(yearBranch), 四化: placements(getLiuNianSiHua(year).transforms) },
    ...(leap ? { 初一至十五: overlay(1), 十六至月底: overlay(16) } : overlay(1)),
  };
}

/** Gregorian dates in a single month may belong to different lunar months. */
export function solarTimingContext(chart: ZiweiChart, messages: ChatTurn[], now = new Date()) {
  const users = messages.filter(m => m.role === 'user');
  const latest = normalize(users[users.length - 1]?.content ?? '');
  const previous = normalize(users[users.length - 2]?.content ?? '');
  if ((!latest.includes('duong') && lunarCalendar.test(latest)) || /\bngay sinh\b/.test(latest)) return;
  const date = /(?:^|[^\d/])(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}))?(?![\d/])/.exec(latest);
  const selected = date ?? /\bngay (\d{1,2}) thang (\d{1,2})\b/.exec(latest);
  const month = selected ? Number(selected[2]) : monthOf(latest);
  if (!month || month > 12) return;
  if (!selected && !latest.includes('duong') && !/\b(chon ngay|ngay nao|onboard)\b/.test(latest)) return;
  if (!latest.includes('duong') && lunarCalendar.test(previous) && !previous.includes('duong')) return;
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const priorYear = /\b(thang|duong lich|onboard)\b/.test(previous) ? yearOf(previous) : undefined;
  const year = Number(selected?.[3] ?? yearOf(latest) ?? (latest.includes('nam nay') ? undefined : priorYear) ?? today.slice(0, 4));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const first = selected ? Number(selected[1]) : 1;
  const end = selected ? first : last;
  if (year < 1901 || year > 2050 || first < 1 || first > last) return;
  const months: Record<string, ReturnType<typeof monthFacts>> = {};
  const days = [];
  for (let day = first; day <= end; day++) {
    const lunar = Solar.fromYmd(year, month, day).getLunar();
    const ly = lunar.getYear(), lm = lunar.getMonth(), ld = lunar.getDay();
    const key = `${ly}/${lm}`;
    const facts = months[key] ??= monthFacts(chart, ly, Math.abs(lm), lm < 0, false);
    const layer = '流月命宫' in facts ? facts : '初一至十五' in facts ? (ld <= 15 ? facts.初一至十五 : facts.十六至月底) : undefined;
    if (!layer) continue;
    const branch = (BRANCHES.indexOf(layer.流月命宫.地支) + ld - 1) % 12;
    days.push({
      solar: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      weekday: '日一二三四五六'[new Date(Date.UTC(year, month - 1, day)).getUTCDay()],
      lunarMonth: key, lunarDay: ld, dayGanzhi: lunar.getDayGan() + lunar.getDayZhi(),
      dayPalace: chart.palaces.find(p => p.branch === branch)?.name,
      dayTransforms: getLiuRiSiHua(ly, Math.abs(lm), ld, lm < 0)?.transforms,
    });
  }
  if (days.length) return { today, year, month, months, days };
}
