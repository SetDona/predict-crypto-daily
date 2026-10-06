import { useEffect, useState } from 'react';
import { combinedKlineUrl, parseCombinedKline } from '../api/binanceWs';
import { QUOTE, type Candle, type CoinId } from '../lib/types';
import { latestEvery } from '../lib/throttle';

const STALE_MS = 20_000;
const MAX_BACKOFF_MS = 30_000;
const UI_EVERY_MS = 1000; // futures push every ~250 ms per coin; batch them into one React update a second

/**
 * Live daily candles for every coin you have an open prediction on (other than the coin on screen, which has its
 * own stream). One combined WebSocket; reconnects with backoff, on `online`, and after 20 s of silence.
 * Returns the latest candle per coin and when it arrived.
 */
export function useLiveBetPrices(coins: CoinId[]): { candles: Record<string, Candle>; updated: Record<string, number> } {
  const key = [...new Set(coins)].sort().join(',');
  const [state, setState] = useState<{ candles: Record<string, Candle>; updated: Record<string, number> }>({ candles: {}, updated: {} });

  useEffect(() => {
    if (!key) {
      setState({ candles: {}, updated: {} });
      return;
    }
    const list = key.split(',');
    const coinOf = (symbol: string) => list.find((c) => `${c}${QUOTE}` === symbol);
    let ws: WebSocket | null = null;
    let disposed = false;
    let attempt = 0;
    let lastMsg = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Collect the newest candle per coin and hand them to React together, at most once a second.
    let batch: { candles: Record<string, Candle>; updated: Record<string, number> } = { candles: {}, updated: {} };
    const toUi = latestEvery<null>(UI_EVERY_MS, () => {
      const b = batch;
      batch = { candles: {}, updated: {} };
      if (!disposed) setState((s) => ({ candles: { ...s.candles, ...b.candles }, updated: { ...s.updated, ...b.updated } }));
    });

    const connect = () => {
      if (disposed) return;
      clearTimeout(retry);
      ws?.close();
      const sock = new WebSocket(combinedKlineUrl(list.map((c) => `${c}${QUOTE}`)));
      ws = sock;
      sock.onopen = () => {
        if (ws !== sock) return;
        attempt = 0;
        lastMsg = Date.now();
      };
      sock.onmessage = (ev) => {
        if (disposed || ws !== sock) return;
        const m = parseCombinedKline(String(ev.data));
        const coin = m && coinOf(m.symbol);
        if (!m || !coin) return;
        lastMsg = Date.now();
        batch.candles[coin] = m.candle;
        batch.updated[coin] = lastMsg;
        toUi.push(null);
      };
      sock.onclose = () => {
        if (disposed || ws !== sock) return;
        attempt += 1;
        const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (attempt - 1)) * (0.8 + Math.random() * 0.4);
        retry = setTimeout(connect, delay);
      };
      sock.onerror = () => sock.close();
    };

    const watchdog = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN && Date.now() - lastMsg > STALE_MS) ws.close();
    }, 5_000);
    const onOnline = () => {
      attempt = 0;
      connect();
    };
    window.addEventListener('online', onOnline);
    // Drop prices for coins no longer watched.
    setState((s) => ({
      candles: Object.fromEntries(Object.entries(s.candles).filter(([c]) => list.includes(c))),
      updated: Object.fromEntries(Object.entries(s.updated).filter(([c]) => list.includes(c))),
    }));
    connect();
    return () => {
      disposed = true;
      toUi.cancel();
      clearTimeout(retry);
      clearInterval(watchdog);
      window.removeEventListener('online', onOnline);
      ws?.close();
    };
  }, [key]);

  return state;
}
