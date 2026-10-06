import { beforeEach, describe, expect, it } from 'vitest';
import { BinanceError, clearCache, fetchMonthWithHistory, parseFuturesSymbols, parseKline, type RawKline } from './binance';

const DAY = 86_400_000;

/** Synthetic rows in Binance's exact wire format (strings for prices). Not real market data. */
function row(openTime: number, o: number, h: number, l: number, c: number, v: number): RawKline {
  return [openTime, String(o), String(h), String(l), String(c), String(v), openTime + DAY - 1, '0', 0, '0', '0', '0'];
}

function fakeFetch(rows: unknown, status = 200): typeof fetch {
  return (async () => new Response(JSON.stringify(rows), { status })) as unknown as typeof fetch;
}

describe('parseKline', () => {
  it('converts strings to numbers and reads the UTC date', () => {
    const t = Date.UTC(2026, 8, 30);
    const c = parseKline(row(t, 2600.5, 2650, 2580.25, 2611, 123456.7), t + 2 * DAY);
    expect(c).toMatchObject({ year: 2026, month: 9, day: 30, open: 2600.5, high: 2650, low: 2580.25, close: 2611, volume: 123456.7, live: false });
  });

  it('marks a candle live while its close time is in the future', () => {
    const t = Date.UTC(2026, 9, 4);
    expect(parseKline(row(t, 1, 1, 1, 1, 1), t + 3600_000).live).toBe(true);
  });
});

describe('fetchMonthWithHistory', () => {
  beforeEach(() => clearCache());

  it('splits the month from its history and the following day', async () => {
    const rows: RawKline[] = [];
    // Aug 1 → Oct 1 2026
    for (let t = Date.UTC(2026, 7, 1); t <= Date.UTC(2026, 9, 1); t += DAY) rows.push(row(t, 10, 11, 9, 10, 1));
    const data = await fetchMonthWithHistory('ETHUSDT', 2026, 9, { fetchImpl: fakeFetch(rows), now: Date.UTC(2026, 9, 4) });
    expect(data.month).toHaveLength(30);
    expect(data.month[0].day).toBe(1);
    expect(data.month[29].day).toBe(30);
    expect(data.all.at(-1)?.month).toBe(10); // Oct 1 kept for checking the last forecast
  });

  it('maps HTTP errors to readable kinds', async () => {
    await expect(fetchMonthWithHistory('ETHUSDT', 2026, 8, { fetchImpl: fakeFetch([], 429) })).rejects.toMatchObject({ kind: 'rate-limited' });
    clearCache();
    await expect(fetchMonthWithHistory('ETHUSDT', 2026, 8, { fetchImpl: fakeFetch([], 451) })).rejects.toBeInstanceOf(BinanceError);
  });

  it('recognises an unknown pair', async () => {
    const res = fetchMonthWithHistory('XYZQUSDT', 2026, 8, { fetchImpl: fakeFetch({ code: -1121, msg: 'Invalid symbol.' }, 400) });
    await expect(res).rejects.toMatchObject({ kind: 'invalid-symbol' });
  });
});

describe('combined stream (live prices for other coins)', () => {
  it('builds one URL for several coins and reads wrapped messages', async () => {
    const { combinedKlineUrl, parseCombinedKline } = await import('./binanceWs');
    expect(combinedKlineUrl(['BTCUSDT', 'XAUUSDT'], 'wss://fstream.binance.com/market/ws'))
      .toBe('wss://fstream.binance.com/market/stream?streams=btcusdt@kline_1d/xauusdt@kline_1d');
    const t = Date.UTC(2026, 9, 4);
    const raw = JSON.stringify({ stream: 'btcusdt@kline_1d', data: { e: 'kline', E: 1, s: 'BTCUSDT', k: { t, T: t + DAY - 1, s: 'BTCUSDT', i: '1d', o: '60000', c: '60150', h: '60200', l: '59900', v: '5', x: false } } });
    expect(parseCombinedKline(raw)).toMatchObject({ symbol: 'BTCUSDT', candle: { close: 60150, live: true } });
    expect(parseCombinedKline('junk')).toBeNull();
  });
});

describe('parseFuturesSymbols', () => {
  const sym = (symbol: string, baseAsset: string, contractType = 'PERPETUAL', status = 'TRADING', quoteAsset = 'USDT') =>
    ({ symbol, baseAsset, quoteAsset, contractType, status });
  it('keeps trading USDT perpetuals (crypto and TradFi) and drops the rest', () => {
    const list = parseFuturesSymbols({
      symbols: [
        sym('XAUUSDT', 'XAU', 'TRADIFI_PERPETUAL'),
        sym('BTCUSDT', 'BTC'),
        sym('1000SHIBUSDT', '1000SHIB'),
        sym('TONUSDT', 'TON', 'PERPETUAL', 'SETTLING'),
        sym('BTCUSDT_261225', 'BTC', 'CURRENT_QUARTER'),
        sym('ETHUSDC', 'ETH', 'PERPETUAL', 'TRADING', 'USDC'),
      ],
    });
    expect(list).toEqual([
      { coin: '1000SHIB', kind: 'crypto' },
      { coin: 'BTC', kind: 'crypto' },
      { coin: 'XAU', kind: 'tradfi' },
    ]);
  });
  it('copes with a missing or empty body', () => {
    expect(parseFuturesSymbols(undefined)).toEqual([]);
    expect(parseFuturesSymbols({})).toEqual([]);
  });
});
