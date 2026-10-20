import { useEffect, useRef, useState } from 'react';
import { klineStreamUrl, parseWsKline } from '../api/binanceWs';
import type { Candle } from '../lib/types';
import type { Interval } from '../lib/intervals';
import { latestEvery } from '../lib/throttle';

export type LiveStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface LiveState {
  status: LiveStatus;
  candle: Candle | null;
  /** Symbol the candle belongs to, so a previous coin's tick is never merged into a new coin. */
  symbol: string | null;
  /** Interval the candle belongs to (the chart's period can change while a tick is on its way). */
  interval: Interval | null;
  /** When the last message arrived (ms), for "updated 3s ago". */
  lastUpdate: number | null;
  /** Reconnect attempts since the last successful connection. */
  attempt: number;
}

const STALE_MS = 20_000; // Binance futures push the 1d kline every ~250 ms; 20 s of silence means a dead connection.
const UI_EVERY_MS = 1000; // at most one candle update per second reaches React
const MAX_BACKOFF_MS = 30_000;

/**
 * Streams the forming candle (today's daily one by default) for `symbol` while `enabled`.
 * Reconnects with exponential backoff (+ jitter), on the browser's `online` event, and when the stream goes silent.
 * `onReconnected` fires after every reconnection (not the first connect) so the caller can refetch and fill the gap.
 */
export function useLiveKline(symbol: string, enabled: boolean, onReconnected: () => void, interval: Interval = '1d'): LiveState {
  const [state, setState] = useState<LiveState>({ status: 'off', candle: null, symbol: null, interval: null, lastUpdate: null, attempt: 0 });
  const onReconnectedRef = useRef(onReconnected);
  onReconnectedRef.current = onReconnected;

  useEffect(() => {
    if (!enabled) {
      setState({ status: 'off', candle: null, symbol: null, interval: null, lastUpdate: null, attempt: 0 });
      return;
    }
    let ws: WebSocket | null = null;
    let disposed = false;
    let attempt = 0;
    let everConnected = false;
    let lastMsg = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    setState({ status: 'connecting', candle: null, symbol: null, interval: null, lastUpdate: null, attempt: 0 });
    const toUi = latestEvery<{ candle: Candle; at: number }>(UI_EVERY_MS, ({ candle, at }) => {
      if (!disposed) setState((s) => ({ ...s, status: 'live', candle, symbol, interval, lastUpdate: at }));
    });

    const connect = () => {
      if (disposed) return;
      clearTimeout(retryTimer);
      ws?.close();
      const sock = new WebSocket(klineStreamUrl(symbol, undefined, interval));
      ws = sock;
      sock.onopen = () => {
        if (disposed || ws !== sock) return;
        lastMsg = Date.now();
        const wasReconnect = everConnected;
        everConnected = true;
        attempt = 0;
        setState((s) => ({ ...s, status: 'live', attempt: 0 }));
        if (wasReconnect) onReconnectedRef.current();
      };
      sock.onmessage = (ev) => {
        if (disposed || ws !== sock) return;
        const candle = parseWsKline(String(ev.data), symbol, interval);
        if (!candle) return;
        lastMsg = Date.now();
        toUi.push({ candle, at: lastMsg });
      };
      sock.onclose = () => {
        if (disposed || ws !== sock) return;
        toUi.cancel();
        scheduleReconnect();
      };
      sock.onerror = () => sock.close();
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      attempt += 1;
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (attempt - 1)) * (0.8 + Math.random() * 0.4);
      setState((s) => ({ ...s, status: navigator.onLine === false ? 'offline' : 'reconnecting', attempt }));
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, delay);
    };

    // A connection can stay "open" while delivering nothing (sleep, proxies). Treat silence as a drop.
    const watchdog = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN && Date.now() - lastMsg > STALE_MS) ws.close();
    }, 5_000);

    const onOnline = () => {
      attempt = 0;
      connect();
    };
    const onOffline = () => setState((s) => ({ ...s, status: 'offline' }));
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    connect();

    return () => {
      disposed = true;
      toUi.cancel();
      clearTimeout(retryTimer);
      clearInterval(watchdog);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      ws?.close();
    };
  }, [symbol, enabled, interval]);

  return state;
}
