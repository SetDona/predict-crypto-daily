import type { Candle } from '../lib/types';

/** Binance's market-data-only WebSocket host. WebSockets aren't subject to CORS, so the browser connects directly. */
export const WS_BASE: string =
  (import.meta.env?.VITE_BINANCE_WS as string | undefined) ?? 'wss://data-stream.binance.vision/ws';

export function klineStreamUrl(symbol: string, base: string = WS_BASE): string {
  return `${base}/${symbol.toLowerCase()}@kline_1d`;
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
export function parseWsKline(raw: string, symbol: string): Candle | null {
  let msg: WsKlineEvent;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (msg?.e !== 'kline' || !msg.k || msg.s !== symbol.toUpperCase() || msg.k.i !== '1d') return null;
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
