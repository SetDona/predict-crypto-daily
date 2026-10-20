import type { Candle } from '../lib/types';
import { DAY_MS, monthRangeUTC } from '../lib/dates';
import type { Interval } from '../lib/intervals';

/**
 * Binance USDⓈ-M futures market data (`/fapi/v1/...`). In dev, `/binance` is proxied to https://fapi.binance.com
 * (vite.config.ts); a production build can point VITE_BINANCE_BASE straight at it (it allows CORS).
 */
const BASE: string = (import.meta.env?.VITE_BINANCE_BASE as string | undefined) ?? '/binance';

/** Raw kline row as Binance returns it: numbers for times, strings for prices. */
export type RawKline = [
  number, string, string, string, string, string, number, string, number, string, string, string,
];

export class BinanceError extends Error {
  constructor(
    message: string,
    public readonly kind: 'rate-limited' | 'region-blocked' | 'invalid-symbol' | 'bad-request' | 'network' | 'server',
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'BinanceError';
  }
}

/** Convert one raw kline into a Candle. Binance sends prices/volume as strings. */
export function parseKline(row: RawKline, now: number = Date.now()): Candle {
  const openTime = row[0];
  const closeTime = row[6];
  const d = new Date(openTime);
  return {
    openTime,
    closeTime,
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    live: closeTime > now,
  };
}

function errorFor(status: number, body?: { code?: number; msg?: string }, symbol?: string): BinanceError {
  // Binance answers an unknown pair with HTTP 400 and {"code":-1121,"msg":"Invalid symbol."}
  if (status === 400 && body?.code === -1121) {
    return new BinanceError(
      `${symbol ?? 'This pair'} isn't a Binance USDⓈ-M futures pair. Check the spelling (some coins are listed per 1000, e.g. 1000SHIB).`,
      'invalid-symbol',
      status,
    );
  }
  if (status === 429 || status === 418) {
    return new BinanceError('Binance is rate-limiting requests. Wait a minute and retry.', 'rate-limited', status);
  }
  if (status === 451 || status === 403) {
    return new BinanceError('Binance blocks market data from this region. Try a different network or a proxy.', 'region-blocked', status);
  }
  if (status >= 400 && status < 500) {
    return new BinanceError(`Binance rejected the request (HTTP ${status}).`, 'bad-request', status);
  }
  return new BinanceError(`Binance had a server error (HTTP ${status}). Retry shortly.`, 'server', status);
}

export interface KlineQuery {
  symbol: string; // e.g. ETHUSDT
  /** Binance interval; daily by default. */
  interval?: Interval;
  /** Both optional: with neither, Binance returns the latest `limit` candles. */
  startTime?: number;
  endTime?: number;
  limit?: number; // max 1000
  signal?: AbortSignal;
}

/** Fetch klines (daily unless `q.interval` says otherwise). The day fields describe each kline's UTC open. */
export async function fetchKlines(q: KlineQuery, fetchImpl: typeof fetch = fetch): Promise<Candle[]> {
  const params = new URLSearchParams({
    symbol: q.symbol,
    interval: q.interval ?? '1d',
    limit: String(q.limit ?? 1000),
  });
  if (q.startTime != null) params.set('startTime', String(q.startTime));
  if (q.endTime != null) params.set('endTime', String(q.endTime));
  let res: Response;
  try {
    res = await fetchImpl(`${BASE}/fapi/v1/klines?${params}`, { signal: q.signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new BinanceError('Could not reach Binance. Check your connection and retry.', 'network');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw errorFor(res.status, body, q.symbol);
  }
  const rows = (await res.json()) as RawKline[];
  const now = Date.now();
  return rows.map((r) => parseKline(r, now));
}

export const fetchDailyKlines = (q: KlineQuery, fetchImpl?: typeof fetch) => fetchKlines({ ...q, interval: '1d' }, fetchImpl);

/** How many days before the month start we also fetch, so the forecast and backtest have history. */
export const HISTORY_DAYS = 62;

export interface MonthData {
  /** Candles inside the selected month, day 1 → last available day. */
  month: Candle[];
  /** Every fetched candle (history + month + the day after the month), oldest first. */
  all: Candle[];
}

/**
 * One request per (coin, month): the month itself plus ~2 months of history before it.
 * Past months never change, so they are cached for the session.
 */
const cache = new Map<string, MonthData>();

export async function fetchMonthWithHistory(
  symbol: string,
  year: number,
  month: number,
  opts: { signal?: AbortSignal; fetchImpl?: typeof fetch; now?: number } = {},
): Promise<MonthData> {
  const key = `${symbol}-${year}-${String(month).padStart(2, '0')}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const { start, end } = monthRangeUTC(year, month);
  const all = await fetchDailyKlines(
    // +1 day at the end so the forecast for the month's last day can be checked against what happened next.
    { symbol, startTime: start - HISTORY_DAYS * DAY_MS, endTime: end + DAY_MS, signal: opts.signal },
    opts.fetchImpl,
  );
  const data: MonthData = {
    all,
    month: all.filter((c) => c.openTime >= start && c.openTime <= end),
  };
  // Only cache a month once it is fully closed; the current month keeps changing.
  const closed = end < (opts.now ?? Date.now());
  if (closed) cache.set(key, data);
  return data;
}

export function clearCache(): void {
  cache.clear();
}

/**
 * The last `days` daily candles up to now (today's live candle included), for the forecast.
 * Independent of the month on screen, because the forecast is always for tomorrow.
 */
export async function fetchRecentDays(
  symbol: string,
  opts: { days?: number; signal?: AbortSignal; fetchImpl?: typeof fetch; now?: number } = {},
): Promise<Candle[]> {
  const now = opts.now ?? Date.now();
  const d = new Date(now);
  const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return fetchDailyKlines(
    { symbol, startTime: today - (opts.days ?? HISTORY_DAYS) * DAY_MS, endTime: now, signal: opts.signal },
    opts.fetchImpl,
  );
}

/** Binance's server time in ms (GET /fapi/v1/time). Used to show "Binance time" and the UTC day close accurately. */
export async function fetchServerTime(signal?: AbortSignal): Promise<number> {
  const res = await fetch(`${BASE}/fapi/v1/time`, { signal });
  if (!res.ok) throw new BinanceError(`Binance time request failed (HTTP ${res.status}).`, 'server', res.status);
  const body = (await res.json()) as { serverTime?: number };
  if (typeof body.serverTime !== 'number') throw new BinanceError('Binance time response was malformed.', 'server');
  return body.serverTime;
}

/** One tradable USDT-margined perpetual, as the coin picker needs it. */
export interface FuturesSymbol {
  /** Base asset as the app uses it, e.g. "BTC", "1000SHIB", "XAU". */
  coin: string;
  /** Crypto perpetual, or a TradFi one (gold, silver, oil…). */
  kind: 'crypto' | 'tradfi';
}

interface RawExchangeSymbol {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  contractType: string;
  status: string;
  underlyingType?: string;
}

/**
 * Pick the pairs the app can use from GET /fapi/v1/exchangeInfo: quote USDT, perpetual (crypto or TradFi),
 * status TRADING (so SETTLING / delisted ones are left out). Sorted by coin.
 */
export function parseFuturesSymbols(body: { symbols?: RawExchangeSymbol[] } | undefined, quote = 'USDT'): FuturesSymbol[] {
  const out: FuturesSymbol[] = [];
  for (const s of body?.symbols ?? []) {
    if (s.quoteAsset !== quote || s.status !== 'TRADING') continue;
    if (s.contractType !== 'PERPETUAL' && s.contractType !== 'TRADIFI_PERPETUAL') continue;
    if (s.symbol !== `${s.baseAsset}${quote}`) continue;
    out.push({ coin: s.baseAsset, kind: s.contractType === 'TRADIFI_PERPETUAL' ? 'tradfi' : 'crypto' });
  }
  return out.sort((a, b) => a.coin.localeCompare(b.coin));
}

let symbolsPromise: Promise<FuturesSymbol[]> | null = null;

/** Every tradable USDT perpetual. Fetched once per session (the response is ~1 MB); a failure can be retried. */
export function fetchFuturesSymbols(fetchImpl: typeof fetch = fetch): Promise<FuturesSymbol[]> {
  symbolsPromise ??= (async () => {
    const res = await fetchImpl(`${BASE}/fapi/v1/exchangeInfo`);
    if (!res.ok) throw errorFor(res.status, await res.json().catch(() => undefined));
    return parseFuturesSymbols(await res.json());
  })().catch((e) => {
    symbolsPromise = null;
    throw e;
  });
  return symbolsPromise;
}
