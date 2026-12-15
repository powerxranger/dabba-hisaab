import type { Meal } from '../shared/types.js';

export const TZ = 'Asia/Kolkata';

export const LUNCH_CUTOFF_MIN = 11 * 60; // 11:00 IST — orders before this default to today's lunch
export const DINNER_CUTOFF_MIN = 18 * 60; // 18:00 IST — orders before this default to today's dinner
export const EVENING_SWITCH_MIN = 16 * 60; // "aaj" without a meal defaults to dinner after 4pm

export const HOURS = 60 * 60 * 1000;

export const WEEKDAY_HI = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
export const WEEKDAY_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTH_HI = [
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
];
export const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const MEAL_LABEL_HI: Record<Meal, string> = { lunch: 'लंच', dinner: 'डिनर' };
export const MEAL_LABEL_EN: Record<Meal, string> = { lunch: 'Lunch', dinner: 'Dinner' };

export interface IstParts {
  date: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
  minutes: number;
}

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function istParts(now: Date = new Date()): IstParts {
  const parts = partsFormatter.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  const second = Number(get('second'));
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    date,
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: weekdayOf(date),
    minutes: hour * 60 + minute,
  };
}

export function istToday(now: Date = new Date()): string {
  return istParts(now).date;
}

/** Parse YYYY-MM-DD as a pure calendar date (UTC noon avoids DST surprises). */
export function dateToUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

export function weekdayOf(dateStr: string): number {
  return dateToUtc(dateStr).getUTCDay();
}

export function addDays(dateStr: string, days: number): string {
  const dt = dateToUtc(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function diffDays(from: string, to: string): number {
  return Math.round((dateToUtc(to).getTime() - dateToUtc(from).getTime()) / 86400000);
}

/** Inclusive list of calendar dates from start to end. Empty if start > end. */
export function datesInclusive(start: string, end: string): string[] {
  const days = diffDays(start, end);
  if (days < 0) return [];
  const out: string[] = [];
  for (let i = 0; i <= days; i++) out.push(addDays(start, i));
  return out;
}

export function isPastDate(dateStr: string, today: string): boolean {
  return diffDays(today, dateStr) < 0;
}

export function isWithinHorizon(dateStr: string, today: string, horizon = 7): boolean {
  const d = diffDays(today, dateStr);
  return d >= 0 && d <= horizon;
}

export function dateParts(dateStr: string): { year: number; monthIndex: number; day: number } {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { year: y, monthIndex: m - 1, day: d };
}

/** "आज, मंगलवार 15 दिसंबर" / "today, Tue 15 Dec" */
export function dateLabel(dateStr: string, today: string, lang: 'hi' | 'en'): string {
  const { day, monthIndex } = dateParts(dateStr);
  const delta = diffDays(today, dateStr);
  const wd = weekdayOf(dateStr);
  if (lang === 'hi') {
    const prefix = delta === 0 ? 'आज, ' : delta === 1 ? 'कल, ' : delta === 2 ? 'परसों, ' : '';
    return `${prefix}${WEEKDAY_HI[wd]} ${day} ${MONTH_HI[monthIndex]}`;
  }
  const prefix = delta === 0 ? 'today, ' : delta === 1 ? 'tomorrow, ' : delta === 2 ? 'day after, ' : '';
  return `${prefix}${WEEKDAY_EN[wd]} ${day} ${MONTH_EN[monthIndex]}`;
}

/** "15 दिसंबर" / "15 Dec" */
export function dateShort(dateStr: string, lang: 'hi' | 'en'): string {
  const { day, monthIndex } = dateParts(dateStr);
  return lang === 'hi' ? `${day} ${MONTH_HI[monthIndex]}` : `${day} ${MONTH_EN[monthIndex]}`;
}

/** "मंगलवार 15 दिसंबर" */
export function dateFull(dateStr: string, lang: 'hi' | 'en'): string {
  const { day, monthIndex } = dateParts(dateStr);
  const wd = weekdayOf(dateStr);
  return lang === 'hi'
    ? `${WEEKDAY_HI[wd]} ${day} ${MONTH_HI[monthIndex]}`
    : `${WEEKDAY_EN[wd]} ${day} ${MONTH_EN[monthIndex]}`;
}

export function timeLabelIST(iso: string): string {
  const parts = istParts(new Date(iso));
  const h12 = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
  const ampm = parts.hour < 12 ? 'am' : 'pm';
  return `${h12}:${String(parts.minute).padStart(2, '0')} ${ampm}`;
}

/** ISO timestamp for an IST wall-clock time on a given date. */
export function istIso(dateStr: string, hour: number, minute = 0): string {
  // IST is UTC+05:30 year-round.
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour, minute, 0) - 330 * 60 * 1000).toISOString();
}

export function formatRupees(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  return `${sign}₹${Math.abs(amount).toLocaleString('en-IN')}`;
}

export function formatRupeesSpeech(amount: number, lang: 'hi' | 'en'): string {
  const abs = Math.abs(amount).toLocaleString('en-IN');
  if (amount < 0) return lang === 'hi' ? `minus ${abs} रुपये` : `minus ${abs} rupaye`;
  return lang === 'hi' ? `${abs} रुपये` : `${abs} rupaye`;
}

/**
 * Turn an absolute day + month name (e.g. "15 December") into a date in the
 * current or next month, never in the past. Used only for explicit dates.
 */
export function nextDateForDayMonth(day: number, monthIndex: number, today: string): string | null {
  if (day < 1 || day > 31 || monthIndex < 0 || monthIndex > 11) return null;
  const todayParts = dateParts(today);
  let year = todayParts.year;
  const make = (y: number) => {
    const dt = new Date(Date.UTC(y, monthIndex, day, 12));
    if (dt.getUTCMonth() !== monthIndex || dt.getUTCDate() !== day) return null;
    return dt.toISOString().slice(0, 10);
  };
  let candidate = make(year);
  if (!candidate) return null;
  if (diffDays(today, candidate) < 0) {
    year += 1;
    candidate = make(year);
  }
  return candidate;
}
