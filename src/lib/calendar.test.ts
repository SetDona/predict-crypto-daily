import { describe, expect, it } from 'vitest';
import type { Bet, BetEnd } from './bets';
import { compareMonth, dailyTotals, formatYearMonth, monthCells, monthOf, parseYearMonth, shiftMonth, sumDays } from './calendar';

const DAY = 86_400_000;
const oct4 = Date.UTC(2026, 9, 4);
const oct5 = Date.UTC(2026, 9, 5);

let n = 0;
/** A minimal closed position (synthetic, not market data). */
function bet(dayOpen: number, reason: BetEnd | undefined, pnl: number | undefined, status: Bet['status'] = 'settled'): Bet {
  n += 1;
  return {
    id: `b${n}`, coin: 'ETH', side: 'high', amount: 2000, entry: 2000, qty: 1, placedAt: dayOpen + 3_600_000,
    dayOpen, dayClose: dayOpen + DAY - 1, dayHighAtEntry: 2000, dayLowAtEntry: 2000, maxSince: 2000, minSince: 2000,
    checkedUntil: dayOpen, status, ...(reason ? { reason } : {}), ...(pnl !== undefined ? { pnl } : {}),
    ...(status === 'settled' ? { settledAt: dayOpen + 7_200_000 } : {}),
  };
}

describe('dailyTotals', () => {
  it('groups closed positions by UTC day and splits TP / SL / the rest', () => {
    const days = dailyTotals([
      bet(oct4, 'target', 30.1), bet(oct4, 'target', 19.95), bet(oct4, 'stop', -12.4),
      bet(oct4, 'close', 3.2), bet(oct4, 'manual', -1.05), bet(oct4, 'liquidated', -100),
      bet(oct5, 'stop', -8),
    ]);
    expect([...days.keys()]).toEqual([oct4, oct5]);
    const d = days.get(oct4)!;
    expect(d.tp).toEqual({ count: 2, pnl: 50.05 });
    expect(d.sl).toEqual({ count: 1, pnl: -12.4 });
    expect(d.close).toEqual({ count: 1, pnl: 3.2 });
    expect(d.manual).toEqual({ count: 1, pnl: -1.05 });
    expect(d.liq).toEqual({ count: 1, pnl: -100 });
    expect(d.count).toBe(6);
    expect(d.wins).toBe(3);
    expect(d.net).toBe(-60.2);
    expect(days.get(oct5)).toMatchObject({ sl: { count: 1, pnl: -8 }, net: -8, count: 1, wins: 0 });
  });

  it('leaves out open, waiting, cancelled and expired orders', () => {
    const days = dailyTotals([bet(oct4, undefined, undefined, 'open'), bet(oct4, undefined, undefined, 'pending'), bet(oct4, undefined, undefined, 'cancelled')]);
    expect(days.size).toBe(0);
  });

  it('treats a missing reason as the day close and a missing pnl as 0', () => {
    const d = dailyTotals([bet(oct4, undefined, undefined)]).get(oct4)!;
    expect(d.close).toEqual({ count: 1, pnl: 0 });
    expect(d.wins).toBe(0);
  });

  it('adds cents without float drift', () => {
    const d = dailyTotals(Array.from({ length: 10 }, () => bet(oct4, 'target', 0.1))).get(oct4)!;
    expect(d.tp.pnl).toBe(1);
    expect(d.net).toBe(1);
  });
});

describe('sumDays', () => {
  it('adds the month and counts green / red days, best and worst', () => {
    const oct6 = oct5 + DAY;
    const days = [...dailyTotals([bet(oct4, 'target', 40), bet(oct4, 'stop', -10), bet(oct5, 'stop', -25), bet(oct6, 'close', 0)]).values()];
    const t = sumDays(days);
    expect(t.tp).toEqual({ count: 1, pnl: 40 });
    expect(t.sl).toEqual({ count: 2, pnl: -35 });
    expect(t.net).toBe(5);
    expect(t.count).toBe(4);
    expect(t.days).toBe(3);
    expect(t.greenDays).toBe(1);
    expect(t.redDays).toBe(1);
    expect(t.best?.dayOpen).toBe(oct4);
    expect(t.worst?.dayOpen).toBe(oct5);
  });

  it('is empty for no days', () => {
    expect(sumDays([])).toMatchObject({ net: 0, count: 0, days: 0, best: null, worst: null });
  });
});

describe('months', () => {
  it('lays out October 2026 from Monday, in whole weeks', () => {
    const cells = monthCells({ year: 2026, month: 10 });
    // Oct 1, 2026 is a Thursday: Mon-Wed blank.
    expect(cells.slice(0, 4)).toEqual([null, null, null, Date.UTC(2026, 9, 1)]);
    expect(cells.length % 7).toBe(0);
    expect(cells.filter((c) => c != null)).toHaveLength(31);
    expect(cells.includes(oct5)).toBe(true);
  });

  it('handles a month that starts on Monday and February in a leap year', () => {
    const jun = monthCells({ year: 2026, month: 6 }); // Jun 1, 2026 is a Monday
    expect(jun[0]).toBe(Date.UTC(2026, 5, 1));
    expect(monthCells({ year: 2028, month: 2 }).filter((c) => c != null)).toHaveLength(29);
  });

  it('shifts across years and compares', () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth({ year: 2026, month: 10 }, -22)).toEqual({ year: 2024, month: 12 });
    expect(compareMonth({ year: 2026, month: 10 }, { year: 2026, month: 9 })).toBe(1);
    expect(monthOf(oct5 + DAY - 1)).toEqual({ year: 2026, month: 10 });
  });

  it('parses and formats YYYY-MM', () => {
    expect(formatYearMonth({ year: 2026, month: 3 })).toBe('2026-03');
    expect(parseYearMonth('2026-03')).toEqual({ year: 2026, month: 3 });
    expect(parseYearMonth('2026-3')).toEqual({ year: 2026, month: 3 });
    for (const bad of ['', '2026', '2026-13', '2026-00', '26-10', '1999-01', 'abc']) expect(parseYearMonth(bad)).toBeNull();
  });
});
