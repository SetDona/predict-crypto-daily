import { fetchKlines } from '../api/binance';
import type { Candle } from './types';
import { DAY_MS } from './dates';

const HOUR_MS = 3_600_000;

export type ExtremeKind = 'high' | 'low';

/**
 * Daily candles don't say *when* the high or low happened. To find out, drill down on the day of the extreme:
 * 24 hourly candles → the hour that reached it → 60 one-minute candles → the minute.
 * Two small requests, minute precision. Returns the open time (ms) of the FIRST minute that reached the value,
 * or null if Binance doesn't return finer data for that day.
 */
export async function findExtremeTime(
  symbol: string,
  dayOpenTime: number,
  kind: ExtremeKind,
  value: number,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<number | null> {
  const hours = await fetchKlines(
    { symbol, interval: '1h', startTime: dayOpenTime, endTime: dayOpenTime + DAY_MS - 1, limit: 24, signal: opts.signal },
    opts.fetchImpl,
  );
  const hour = pickFirst(hours, kind, value);
  if (!hour) return null;
  const minutes = await fetchKlines(
    { symbol, interval: '1m', startTime: hour.openTime, endTime: hour.openTime + HOUR_MS - 1, limit: 60, signal: opts.signal },
    opts.fetchImpl,
  );
  return pickFirst(minutes, kind, value)?.openTime ?? hour.openTime;
}

/**
 * First candle whose high (or low) reaches `value`. Binance builds daily candles from the same trades,
 * so an exact match normally exists; if not (rounding, or the value moved since), fall back to the most extreme one.
 */
export function pickFirst(candles: Candle[], kind: ExtremeKind, value: number): Candle | null {
  if (!candles.length) return null;
  const hit = candles.find((c) => (kind === 'high' ? c.high >= value : c.low <= value));
  if (hit) return hit;
  return candles.reduce((best, c) => ((kind === 'high' ? c.high > best.high : c.low < best.low) ? c : best));
}

/** The first day in the list that holds the month's high (or low). */
export function extremeDay(candles: Candle[], kind: ExtremeKind): Candle | null {
  if (!candles.length) return null;
  return candles.reduce((best, c) => ((kind === 'high' ? c.high > best.high : c.low < best.low) ? c : best));
}
