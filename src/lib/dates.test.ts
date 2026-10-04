import { describe, expect, it } from 'vitest';
import { daysInMonth, isCurrentMonth, isFutureMonth, monthRangeUTC, todayUTC } from './dates';

describe('dates', () => {
  it('counts days including leap Februaries', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2026, 9)).toBe(30);
    expect(daysInMonth(2026, 10)).toBe(31);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('gives an inclusive UTC month range', () => {
    const { start, end } = monthRangeUTC(2026, 2);
    expect(new Date(start).toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(new Date(end).toISOString()).toBe('2026-02-28T23:59:59.999Z');
    const dec = monthRangeUTC(2025, 12);
    expect(new Date(dec.end).toISOString()).toBe('2025-12-31T23:59:59.999Z');
  });

  it('uses UTC, not local time, for "today"', () => {
    // 2026-10-04 23:30 UTC is already Oct 5 in Phnom Penh (UTC+7), but Binance is still on Oct 4.
    const now = Date.UTC(2026, 9, 4, 23, 30);
    expect(todayUTC(now)).toEqual({ year: 2026, month: 10, day: 4 });
    expect(isCurrentMonth(2026, 10, now)).toBe(true);
    expect(isFutureMonth(2026, 11, now)).toBe(true);
    expect(isFutureMonth(2026, 9, now)).toBe(false);
  });
});
