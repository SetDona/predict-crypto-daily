import type { MonthData } from '../api/binance';
import type { Candle } from './types';
import { monthRangeUTC } from './dates';

/**
 * Put the latest streamed candle into the fetched data:
 * - same day as an existing candle → replace it (today's numbers moved, or it just closed);
 * - a newer day → append it (midnight UTC rollover);
 * - an older day than we have → ignore (a late message).
 * Returns the original object when nothing changes, so React can skip work.
 */
export function mergeLive(data: MonthData, live: Candle | null, year: number, month: number): MonthData {
  if (!live || !data.all.length) return data;
  const all = data.all;
  const last = all[all.length - 1];
  let next: Candle[];
  const i = all.findIndex((c) => c.openTime === live.openTime);
  if (i >= 0) {
    const cur = all[i];
    if (cur.close === live.close && cur.high === live.high && cur.low === live.low && cur.volume === live.volume && cur.live === live.live) {
      return data;
    }
    next = all.slice();
    next[i] = live;
  } else if (live.openTime > last.openTime) {
    // The previous candle is complete once a newer one exists.
    next = [...all.slice(0, -1), { ...last, live: false }, live];
  } else {
    return data;
  }
  const { start, end } = monthRangeUTC(year, month);
  return { all: next, month: next.filter((c) => c.openTime >= start && c.openTime <= end) };
}
