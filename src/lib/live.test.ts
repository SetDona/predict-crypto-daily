import { describe, expect, it } from 'vitest';
import { mergeLive } from './live';
import { parseWsKline } from '../api/binanceWs';
import type { Candle } from './types';
import type { MonthData } from '../api/binance';

const DAY = 86_400_000;
function candle(y: number, m: number, d: number, close: number, live = false): Candle {
  const t = Date.UTC(y, m - 1, d);
  return { openTime: t, closeTime: t + DAY - 1, year: y, month: m, day: d, open: 100, high: Math.max(100, close) + 1, low: Math.min(100, close) - 1, close, volume: 10, live };
}
function data(cs: Candle[], y: number, m: number): MonthData {
  return { all: cs, month: cs.filter((c) => c.year === y && c.month === m) };
}

describe('parseWsKline', () => {
  const msg = (over: object = {}) => JSON.stringify({
    e: 'kline', E: 1, s: 'ETHUSDT',
    k: { t: Date.UTC(2026, 9, 4), T: Date.UTC(2026, 9, 5) - 1, s: 'ETHUSDT', i: '1d', o: '2600.5', c: '2611', h: '2650', l: '2580', v: '1234.5', x: false, ...over },
  });
  it('converts Binance strings to numbers and maps x → live', () => {
    expect(parseWsKline(msg(), 'ETHUSDT')).toMatchObject({ day: 4, open: 2600.5, close: 2611, high: 2650, low: 2580, volume: 1234.5, live: true });
    expect(parseWsKline(msg({ x: true }), 'ethusdt')?.live).toBe(false);
  });
  it('ignores other symbols, intervals and junk', () => {
    expect(parseWsKline(msg(), 'BTCUSDT')).toBeNull();
    expect(parseWsKline(msg({ i: '1m' }), 'ETHUSDT')).toBeNull();
    expect(parseWsKline('not json', 'ETHUSDT')).toBeNull();
    expect(parseWsKline(msg({ c: 'abc' }), 'ETHUSDT')).toBeNull();
  });
});

describe('mergeLive', () => {
  const base = data([candle(2026, 10, 3, 101), candle(2026, 10, 4, 102, true)], 2026, 10);

  it('replaces today\'s candle with the streamed one', () => {
    const out = mergeLive(base, candle(2026, 10, 4, 110, true), 2026, 10);
    expect(out.month.at(-1)?.close).toBe(110);
    expect(out.all).toHaveLength(2);
  });

  it('returns the same object when nothing changed', () => {
    expect(mergeLive(base, base.all[1], 2026, 10)).toBe(base);
    expect(mergeLive(base, null, 2026, 10)).toBe(base);
  });

  it('appends a new day at the UTC rollover and closes the previous one', () => {
    const out = mergeLive(base, candle(2026, 10, 5, 103, true), 2026, 10);
    expect(out.month.map((c) => c.day)).toEqual([3, 4, 5]);
    expect(out.month[1].live).toBe(false);
    expect(out.month[2].live).toBe(true);
  });

  it('keeps a next-month candle out of the month list (still usable as "next day")', () => {
    const sep = data([candle(2026, 9, 29, 100), candle(2026, 9, 30, 101, true)], 2026, 9);
    const out = mergeLive(sep, candle(2026, 10, 1, 99, true), 2026, 9);
    expect(out.month.map((c) => c.day)).toEqual([29, 30]);
    expect(out.all.at(-1)?.month).toBe(10);
  });

  it('ignores late messages for older days', () => {
    expect(mergeLive(base, candle(2026, 10, 1, 50), 2026, 10)).toBe(base);
  });
});
