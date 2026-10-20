import type { Bet } from './bets';
import { DAY_MS, daysInMonth } from './dates';

/**
 * The P/L calendar: closed positions grouped by UTC trading day, split by how they ended.
 *
 * A position belongs to the UTC day it closed on (`settledAt`), the day its result landed in the wallet: positions
 * can stay open for days. Older positions without a close time fall back to their `dayOpen`. Waiting / cancelled / expired
 * orders have no result and are left out. Totals are sums of each position's net result (`pnl`: after fees and
 * funding), the same number Order History and the wallet use.
 */

export interface Bucket {
  count: number;
  pnl: number;
}

export interface DayTotals {
  /** 00:00 UTC of the day, ms. */
  dayOpen: number;
  /** Ended at the take profit. */
  tp: Bucket;
  /** Ended at the stop loss. */
  sl: Bucket;
  /** Settled at the day close (no TP / SL hit). */
  close: Bucket;
  /** Closed by you. */
  manual: Bucket;
  /** Liquidated. */
  liq: Bucket;
  /** Every closed position of the day. */
  net: number;
  count: number;
  /** Positions with a net result above 0 (the app's Win). */
  wins: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const empty = (): Bucket => ({ count: 0, pnl: 0 });
const add = (k: Bucket, pnl: number) => {
  k.count += 1;
  k.pnl = round2(k.pnl + pnl);
};

export const emptyDay = (dayOpen: number): DayTotals => ({
  dayOpen, tp: empty(), sl: empty(), close: empty(), manual: empty(), liq: empty(), net: 0, count: 0, wins: 0,
});

/** 00:00 UTC of the day a position traded on. */
/** The UTC day a closed position counts in: the day it closed (when its result reached the wallet). */
export const tradeDay = (b: Pick<Bet, 'dayOpen' | 'settledAt'>): number => Math.floor((b.settledAt ?? b.dayOpen) / DAY_MS) * DAY_MS;

/** Closed positions only (they have a result). */
export const isClosed = (b: Bet): boolean => b.status === 'settled';

/** Totals per UTC day (the day each closed), for closed positions only. */
export function dailyTotals(bets: Bet[]): Map<number, DayTotals> {
  const days = new Map<number, DayTotals>();
  for (const b of bets) {
    if (!isClosed(b)) continue;
    const key = tradeDay(b);
    let d = days.get(key);
    if (!d) days.set(key, (d = emptyDay(key)));
    const pnl = b.pnl ?? 0;
    const reason = b.reason ?? 'close';
    add(reason === 'target' ? d.tp : reason === 'stop' ? d.sl : reason === 'liquidated' ? d.liq : reason === 'manual' ? d.manual : d.close, pnl);
    d.net = round2(d.net + pnl);
    d.count += 1;
    if (pnl > 0) d.wins += 1;
  }
  return days;
}

export interface PeriodTotals extends Omit<DayTotals, 'dayOpen'> {
  /** Days with at least one closed position. */
  days: number;
  /** Days that ended above / below 0 net. */
  greenDays: number;
  redDays: number;
  best: DayTotals | null;
  worst: DayTotals | null;
}

/** Add up several days (e.g. a month). */
export function sumDays(days: DayTotals[]): PeriodTotals {
  const t: PeriodTotals = { ...emptyDay(0), days: 0, greenDays: 0, redDays: 0, best: null, worst: null };
  for (const d of days) {
    if (!d.count) continue;
    for (const k of ['tp', 'sl', 'close', 'manual', 'liq'] as const) {
      t[k] = { count: t[k].count + d[k].count, pnl: round2(t[k].pnl + d[k].pnl) };
    }
    t.net = round2(t.net + d.net);
    t.count += d.count;
    t.wins += d.wins;
    t.days += 1;
    if (d.net > 0) t.greenDays += 1;
    if (d.net < 0) t.redDays += 1;
    if (!t.best || d.net > t.best.net) t.best = d;
    if (!t.worst || d.net < t.worst.net) t.worst = d;
  }
  return t;
}

export interface YearMonth {
  year: number;
  /** 1-12 */
  month: number;
}

export const monthOf = (ms: number): YearMonth => {
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
};

export function shiftMonth(ym: YearMonth, delta: number): YearMonth {
  const i = ym.year * 12 + (ym.month - 1) + delta;
  return { year: Math.floor(i / 12), month: (i % 12) + 1 };
}

export const compareMonth = (a: YearMonth, b: YearMonth) => (a.year - b.year) * 12 + (a.month - b.month);

/** "2026-10" */
export const formatYearMonth = (ym: YearMonth) => `${ym.year}-${String(ym.month).padStart(2, '0')}`;

/** "2026-10" / "2026-1" → { year, month }; anything else (or a year outside 2000-2999) → null. */
export function parseYearMonth(s: string): YearMonth | null {
  const m = /^(\d{4})-(\d{1,2})$/.exec(s.trim());
  if (!m) return null;
  const year = +m[1];
  const month = +m[2];
  return year >= 2000 && year <= 2999 && month >= 1 && month <= 12 ? { year, month } : null;
}

/**
 * The month as calendar rows, weeks starting on Monday: each cell is a day's 00:00 UTC (ms) or null for the blanks
 * before the 1st and after the last day. Always whole weeks (length is a multiple of 7).
 */
export function monthCells(ym: YearMonth): (number | null)[] {
  const first = Date.UTC(ym.year, ym.month - 1, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7; // Monday = 0
  const n = daysInMonth(ym.year, ym.month);
  const cells: (number | null)[] = Array.from({ length: lead }, () => null);
  for (let i = 0; i < n; i++) cells.push(first + i * DAY_MS);
  while (cells.length % 7) cells.push(null);
  return cells;
}
