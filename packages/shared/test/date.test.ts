import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  buildCalendar,
  dayTitle,
  daysBetween,
  describeDay,
  describeMonth,
  isIsoDate,
  isIsoYearMonth,
  isStamp,
  isValidTimeZone,
  minRecordDate,
  nowStampInTimeZone,
  shiftYears,
  todayInTimeZone,
} from '../src/index';

describe('date and timezone utilities', () => {
  it('computes today and timestamp according to family timezone (F6)', () => {
    const instant = new Date('2026-10-27T18:05:09Z');
    expect(todayInTimeZone('Asia/Shanghai', instant)).toBe('2026-10-28');
    expect(todayInTimeZone('UTC', instant)).toBe('2026-10-27');
    expect(todayInTimeZone('America/New_York', instant)).toBe('2026-10-27');
    expect(nowStampInTimeZone('Asia/Shanghai', instant)).toBe('2026-10-28T02:05:09');
  });

  it('validates IANA timezone identifiers', () => {
    expect(isValidTimeZone('Asia/Shanghai')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Invalid/Zone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('validates real calendar dates, year-months, and local timestamps', () => {
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2026-02-31')).toBe(false);
    expect(isIsoYearMonth('2026-12')).toBe(true);
    expect(isIsoYearMonth('2026-13')).toBe(false);
    expect(isStamp('2026-10-28T09:30:00')).toBe(true);
    expect(isStamp('2026-02-30T09:30:00')).toBe(false);
    expect(isStamp('2026-10-28T24:00:00')).toBe(false);
  });

  it('shifts days, months, and leap years deterministically', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(daysBetween('2026-10-01', '2026-10-31')).toBe(30);
    expect(shiftYears('2024-02-29', -5)).toBe('2019-02-28');
    expect(minRecordDate('2026-10-28')).toBe('2021-10-28');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });

  it('formats human titles and Monday-first monthly calendar cells', () => {
    const today = '2026-10-28';
    expect(dayTitle('2026-10-28', today)).toBe('今天');
    expect(dayTitle('2026-10-27', today)).toBe('昨天');
    expect(dayTitle('2026-10-05', today)).toBe('10月5日');
    expect(describeDay('2026-10-28', today)).toBe('今天 · 2026年10月28日 周三');
    expect(describeMonth('2026-10', today)).toBe('本月 · 2026年10月');
    expect(describeMonth('2026-09', today)).toBe('2026年9月');

    const cells = buildCalendar('2026-10');
    expect(cells.slice(0, 4)).toEqual([null, null, null, '2026-10-01']);
    expect(cells[cells.length - 1]).toBe('2026-10-31');
    expect(cells.length).toBe(34);
  });
});
