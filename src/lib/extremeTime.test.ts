import { describe, expect, it } from 'vitest';
import { extremeDay, findExtremeTime, pickFirst } from './extremeTime';
import type { RawKline } from '../api/binance';
import type { Candle } from './types';

const MIN = 60_000;
const HOUR = 60 * MIN;

function row(t: number, len: number, h: number, l: number): RawKline {
  return [t, '100', String(h), String(l), '100', '1', t + len - 1, '0', 0, '0', '0', '0'];
}

/** Synthetic day (not market data): the high 130 is first hit at 19:31 UTC and again at 21:05; the low 80 at 03:12. */
function fakeBinance(day: number): typeof fetch {
  const highAt = [day + 19 * HOUR + 31 * MIN, day + 21 * HOUR + 5 * MIN];
  const lowAt = day + 3 * HOUR + 12 * MIN;
  return (async (url: string) => {
    const u = new URL(url, 'http://x');
    const start = Number(u.searchParams.get('startTime'));
    const interval = u.searchParams.get('interval');
    const len = interval === '1h' ? HOUR : MIN;
    const n = interval === '1h' ? 24 : 60;
    const rows: RawKline[] = [];
    for (let i = 0; i < n; i++) {
      const t = start + i * len;
      const covers = (at: number) => at >= t && at < t + len;
      const h = highAt.some(covers) ? 130 : 110;
      const l = covers(lowAt) ? 80 : 95;
      rows.push(row(t, len, h, l));
    }
    return new Response(JSON.stringify(rows));
  }) as unknown as typeof fetch;
}

describe('findExtremeTime', () => {
  const day = Date.UTC(2026, 9, 1);

  it('finds the first minute the high was reached', async () => {
    const t = await findExtremeTime('ETHUSDT', day, 'high', 130, { fetchImpl: fakeBinance(day) });
    expect(new Date(t!).toISOString()).toBe('2026-10-01T19:31:00.000Z');
  });

  it('finds the minute of the low', async () => {
    const t = await findExtremeTime('ETHUSDT', day, 'low', 80, { fetchImpl: fakeBinance(day) });
    expect(new Date(t!).toISOString()).toBe('2026-10-01T03:12:00.000Z');
  });
});

describe('pickFirst / extremeDay', () => {
  const c = (day: number, high: number, low: number) => ({ openTime: day, high, low } as Candle);

  it('falls back to the most extreme candle when nothing matches exactly', () => {
    expect(pickFirst([c(1, 10, 5), c(2, 12, 4), c(3, 11, 6)], 'high', 99)?.openTime).toBe(2);
    expect(pickFirst([], 'low', 1)).toBeNull();
  });

  it('picks the first day on a tie', () => {
    expect(extremeDay([c(1, 10, 5), c(2, 12, 4), c(3, 12, 4)], 'high')?.openTime).toBe(2);
    expect(extremeDay([c(1, 10, 5), c(2, 12, 4), c(3, 12, 4)], 'low')?.openTime).toBe(2);
  });
});
