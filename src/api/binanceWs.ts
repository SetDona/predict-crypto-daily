import type { Candle } from '../lib/types';
import type { Interval } from '../lib/intervals';

/**
 * Binance USDⓈ-M futures market streams. WebSockets aren't subject to CORS, so the browser connects directly.
 * Kline streams live under `/market` (the old `wss://fstream.binance.com/ws/...` URLs no longer deliver them).
 * Futures push the kline about every 250 ms; the hooks throttle what reaches React.
 */
export const WS_BASE: string =
  (import.meta.env?.VITE_BINANCE_WS as string | undefined) ?? 'wss://fstream.binance.com/market/ws';

export function klineStreamUrl(symbol: string, base: string = WS_BASE, interval: Interval = '1d'): string {
  return `${base}/${symbol.toLowerCase()}@kline_${interval}`;
}

/** One connection for several symbols: wss://…/market/stream?streams=btcusdt@kline_1d/xauusdt@kline_1d */
export function combinedKlineUrl(symbols: string[], base: string = WS_BASE): string {
  const root = base.replace(/\/ws\/?$/, '');
  return `${root}/stream?streams=${symbols.map((s) => `${s.toLowerCase()}@kline_1d`).join('/')}`;
}

/** Shape of a Binance kline stream event (only the fields we use). */
export interface WsKlineEvent {
  e: 'kline';
  E: number; // event time
  s: string; // symbol, upper case
  k: {
    t: number; // kline start time
    T: number; // kline close time
    s: string;
    i: string; // interval
    o: string;
    c: string;
    h: string;
    l: string;
    v: string;
    x: boolean; // is this kline closed?
  };
}

/** Parse one stream message into a Candle, or null if it isn't a daily kline for `symbol`. */
export function parseWsKline(raw: string, symbol: string, interval: Interval = '1d'): Candle | null {
  let msg: WsKlineEvent;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  return msg?.s === symbol.toUpperCase() ? candleFromEvent(msg, interval) : null;
}

/** Parse a combined-stream message ({ stream, data }) into its symbol and Candle. */
export function parseCombinedKline(raw: string): { symbol: string; candle: Candle } | null {
  try {
    const msg = JSON.parse(raw) as { data?: WsKlineEvent };
    const candle = msg?.data ? candleFromEvent(msg.data) : null;
    return candle && msg.data ? { symbol: msg.data.s, candle } : null;
  } catch {
    return null;
  }
}

function candleFromEvent(msg: WsKlineEvent, interval: Interval = '1d'): Candle | null {
  if (msg?.e !== 'kline' || !msg.k || msg.k.i !== interval) return null;
  const k = msg.k;
  const d = new Date(k.t);
  const c: Candle = {
    openTime: k.t,
    closeTime: k.T,
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    open: Number(k.o),
    high: Number(k.h),
    low: Number(k.l),
    close: Number(k.c),
    volume: Number(k.v),
    live: !k.x,
  };
  return [c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) ? c : null;
}
