import { DEFAULT_TIMEZONE, MAX_RECORD_YEARS_BACK } from './constants';

const MS_PER_DAY = 86_400_000;
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatISODate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatUTCISODate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function parseIsoParts(isoDate: string): { year: number; month: number; day: number } {
  const [yearText = '0', monthText = '0', dayText = '0'] = isoDate.split('-');
  return {
    year: Number(yearText),
    month: Number(monthText),
    day: Number(dayText),
  };
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function todayInTimeZone(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value ?? '1970';
  const month = parts.find((part) => part.type === 'month')?.value ?? '01';
  const day = parts.find((part) => part.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function todayISO(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  return todayInTimeZone(timeZone, now);
}

export function nowStampInTimeZone(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value ?? '1970';
  const month = parts.find((part) => part.type === 'month')?.value ?? '01';
  const day = parts.find((part) => part.type === 'day')?.value ?? '01';
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '00';
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '00';
  const second = parts.find((part) => part.type === 'second')?.value ?? '00';
  return `${year}-${month}-${day}T${hour}:${minute}:${second}`;
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const { year, month, day } = parseIsoParts(value);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

export function isIsoYearMonth(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value)) return false;
  const [yearText = '0', monthText = '0'] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  return Number.isInteger(year) && year >= 1900 && month >= 1 && month <= 12;
}

export function isStamp(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)
  ) {
    return false;
  }
  return isIsoDate(value.slice(0, 10));
}

export function addDays(isoDate: string, deltaDays: number): string {
  const { year, month, day } = parseIsoParts(isoDate);
  const utcDate = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatUTCISODate(utcDate);
}

export function daysBetween(startIso: string, endIso: string): number {
  const start = parseIsoParts(startIso);
  const end = parseIsoParts(endIso);
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endMs - startMs) / MS_PER_DAY);
}

export function shiftYears(isoDate: string, deltaYears: number): string {
  const { year, month, day } = parseIsoParts(isoDate);
  const targetYear = year + deltaYears;
  const candidate = new Date(Date.UTC(targetYear, month - 1, day));
  if (candidate.getUTCMonth() !== month - 1) {
    return formatUTCISODate(new Date(Date.UTC(targetYear, month, 0)));
  }
  return formatUTCISODate(candidate);
}

export function addMonths(yearMonth: string, deltaMonths: number): string {
  const [yearText = '0', monthText = '1'] = yearMonth.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const utcDate = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return `${utcDate.getUTCFullYear()}-${pad2(utcDate.getUTCMonth() + 1)}`;
}

export function minRecordDate(today: string): string {
  return shiftYears(today, -MAX_RECORD_YEARS_BACK);
}

export function dayTitle(isoDate: string, today: string): string {
  if (isoDate === today) return '今天';
  if (isoDate === addDays(today, -1)) return '昨天';
  const { month, day } = parseIsoParts(isoDate);
  return `${month}月${day}日`;
}

export function describeDay(isoDate: string, today: string): string {
  const { year, month, day } = parseIsoParts(isoDate);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAY_LABELS[utcDate.getUTCDay()] ?? '周一';
  let prefix = '';
  if (isoDate === today) prefix = '今天 · ';
  else if (isoDate === addDays(today, -1)) prefix = '昨天 · ';
  return `${prefix}${year}年${month}月${day}日 ${weekday}`;
}

export function describeMonth(yearMonth: string, today: string): string {
  const [yearText = '0', monthText = '1'] = yearMonth.split('-');
  const label = `${yearText}年${Number(monthText)}月`;
  return yearMonth === today.slice(0, 7) ? `本月 · ${label}` : label;
}

export function buildCalendar(yearMonth: string): Array<string | null> {
  const [yearText = '0', monthText = '1'] = yearMonth.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const firstDayUtc = new Date(Date.UTC(year, month - 1, 1));
  const leadingBlanks = (firstDayUtc.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: leadingBlanks }, () => null);
  for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber += 1) {
    cells.push(`${yearMonth}-${pad2(dayNumber)}`);
  }
  return cells;
}
