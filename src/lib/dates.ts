export const DAY_MS = 86_400_000;

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Number of days in a month (month is 1-12). Handles leap years. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** [start, end] of a calendar month in UTC ms, inclusive. Binance daily candles are UTC. */
export function monthRangeUTC(year: number, month: number): { start: number; end: number } {
  const start = Date.UTC(year, month - 1, 1);
  const end = Date.UTC(year, month, 1) - 1;
  return { start, end };
}

/** Today's UTC year/month/day. Pass `now` in tests. */
export function todayUTC(now: number = Date.now()): { year: number; month: number; day: number } {
  const d = new Date(now);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export function isFutureMonth(year: number, month: number, now: number = Date.now()): boolean {
  const t = todayUTC(now);
  return year > t.year || (year === t.year && month > t.month);
}

export function isCurrentMonth(year: number, month: number, now: number = Date.now()): boolean {
  const t = todayUTC(now);
  return year === t.year && month === t.month;
}

/** e.g. "Mon, Oct 5, 2026" — always formatted in UTC so it matches the candle. */
const DAY_LONG = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const DAY_SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function formatDayUTC(year: number, month: number, day: number, withWeekday = true): string {
  // Cached formatters (building one per call is slow; the chart formats many dates per frame).
  return (withWeekday ? DAY_LONG : DAY_SHORT).format(Date.UTC(year, month - 1, day));
}
