import { describe, expect, it } from 'vitest';
import { INTERVALS, intervalMs, isIntraday, DEFAULT_VIEW } from './intervals';
import { klineStreamUrl, parseWsKline } from '../api/binanceWs';
import { mergeByOpenTime } from '../hooks/useIntradayCandles';
import { mergeLiveCandles } from './live';
import type { Candle } from './types';

const candle = (openTime: number, close = 1, live = false): Candle => ({
  openTime, closeTime: openTime + 899_999, year: 2026, month: 10, day: 20, open: 1, high: 2, low: 0.5, close, volume: 1, live,
});
const evt = (i: string) => JSON.stringify({ e: 'kline', E: 1, s: 'ETHUSDT', k: { t: 1_000, T: 2_000, s: 'ETHUSDT', i, o: '1', c: '2', h: '3', l: '0.5', v: '4', x: false } });

describe('intervals', () => {
  it('has consistent ms and defaults', () => {
    expect(intervalMs('15m')).toBe(900_000);
    expect(intervalMs('1d')).toBe(86_400_000);
    expect(isIntraday('1d')).toBe(false);
    expect(isIntraday('1h')).toBe(true);
    for (const i of INTERVALS) expect(DEFAULT_VIEW[i.id]).toBeGreaterThanOrEqual(10);
  });
  it('builds the stream URL and parses only the matching interval', () => {
    expect(klineStreamUrl('BTCUSDT', 'wss://x/ws', '15m')).toBe('wss://x/ws/btcusdt@kline_15m');
    expect(klineStreamUrl('BTCUSDT', 'wss://x/ws')).toBe('wss://x/ws/btcusdt@kline_1d');
    expect(parseWsKline(evt('15m'), 'ETHUSDT', '15m')?.close).toBe(2);
    expect(parseWsKline(evt('15m'), 'ETHUSDT')).toBeNull();
    expect(parseWsKline(evt('1d'), 'ETHUSDT', '15m')).toBeNull();
  });
  it('merges pages by open time, fresh wins, sorted', () => {
    const merged = mergeByOpenTime([candle(2, 1), candle(3, 1)], [candle(1, 9), candle(3, 7)]);
    expect(merged.map((c) => [c.openTime, c.close])).toEqual([[1, 9], [2, 1], [3, 7]]);
  });
  it('a live tick replaces the forming candle and a new one appends', () => {
    const base = [candle(0, 1), candle(900_000, 1, true)];
    expect(mergeLiveCandles(base, candle(900_000, 5, true))[1].close).toBe(5);
    const next = mergeLiveCandles(base, candle(1_800_000, 3, true));
    expect(next).toHaveLength(3);
    expect(next[1].live).toBe(false);
  });
});
