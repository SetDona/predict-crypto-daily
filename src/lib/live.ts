import type { MonthData } from '../api/binance';
import type { Candle } from './types';
import { monthRangeUTC } from './dates';

/**
 * Put the latest streamed candle into a list of daily candles (oldest first):
 * - same day as an existing candle → replace it (today's numbers moved, or it just closed);
 * - a newer day → append it (midnight UTC rollover) and mark the previous candle complete;
 * - an older day than we have → ignore (a late message).
 * Returns the same array when nothing changes, so React can skip work.
 */
export function mergeLiveCandles(all: Candle[], live: Candle | null): Candle[] {
  if (!live || !all.length) return all;
  const last = all[all.length - 1];
  const i = all.findIndex((c) => c.openTime === live.openTime);
  if (i >= 0) {
    const cur = all[i];
    if (cur.close === live.close && cur.high === live.high && cur.low === live.low && cur.volume === live.volume && cur.live === live.live) {
      return all;
    }
    const next = all.slice();
    next[i] = live;
    return next;
  }
  if (live.openTime > last.openTime) return [...all.slice(0, -1), { ...last, live: false }, live];
  return all;
}

/** Same as `mergeLiveCandles`, for a month's data (keeps the month list in step). */
export function mergeLive(data: MonthData, live: Candle | null, year: number, month: number): MonthData {
  const next = mergeLiveCandles(data.all, live);
  if (next === data.all) return data;
  const { start, end } = monthRangeUTC(year, month);
  return { all: next, month: next.filter((c) => c.openTime >= start && c.openTime <= end) };
}
