import { useCallback, useEffect, useRef, useState } from 'react';
import { BinanceError, fetchKlines } from '../api/binance';
import { intervalMs, type Interval } from '../lib/intervals';
import type { Candle } from '../lib/types';

/** Candles per request (Binance allows 1000): the first page, and each older page while you scroll back. */
export const INTRADAY_PAGE = 500;

export interface IntradayCandles {
  status: 'off' | 'loading' | 'error' | 'ready';
  error: string | null;
  /** Oldest first. Empty unless `status` is ready. */
  candles: Candle[];
  loadingOlder: boolean;
  /** The pair's first candle has been reached. */
  done: boolean;
  olderError: string | null;
  loadOlder: () => void;
  /** Refetch the newest candles and merge them in (after the live stream reconnects). */
  refresh: () => void;
  retry: () => void;
}

interface State {
  key: string;
  status: 'loading' | 'error' | 'ready';
  error: string | null;
  candles: Candle[];
  loadingOlder: boolean;
  done: boolean;
  olderError: string | null;
}
const blank = (key: string): State => ({ key, status: 'loading', error: null, candles: [], loadingOlder: false, done: false, olderError: null });

/** Merge `fresh` into `old` by open time (fresh wins), oldest first. */
export function mergeByOpenTime(old: Candle[], fresh: Candle[]): Candle[] {
  const m = new Map<number, Candle>();
  for (const c of old) m.set(c.openTime, c);
  for (const c of fresh) m.set(c.openTime, c);
  return [...m.values()].sort((a, b) => a.openTime - b.openTime);
}

/**
 * Intraday candles (1m … 4h) for the chart only: the latest page on load, older pages on demand.
 * The forming candle comes from the live stream (`useLiveKline` with the same interval) and is merged by the caller.
 * Resets when the coin or period changes; a response for a previous coin / period is aborted and ignored.
 */
export function useIntradayCandles(symbol: string, interval: Interval, enabled: boolean): IntradayCandles {
  const key = `${symbol}|${interval}`;
  const [state, setState] = useState<State>(() => blank(key));
  const [req, setReq] = useState(0);
  const cur = useRef(state);
  cur.current = state.key === key ? state : blank(key);
  const older = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    // A retry (req > 0 after an error) shows loading again; a background refresh keeps what is on screen.
    setState((s) => (s.key === key && s.status === 'ready' ? s : blank(key)));
    fetchKlines({ symbol, interval, limit: INTRADAY_PAGE, signal: ctrl.signal })
      .then((rows) => setState((s) => ({
        ...(s.key === key ? s : blank(key)),
        key, status: 'ready', error: null, candles: s.key === key ? mergeByOpenTime(s.candles, rows) : rows,
        done: s.key === key ? s.done : rows.length < INTRADAY_PAGE,
      })))
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        const error = e instanceof BinanceError ? e.message : 'Could not load candles from Binance.';
        setState((s) => (s.key === key && s.status === 'ready' ? s : { ...blank(key), status: 'error', error }));
      });
    return () => ctrl.abort();
  }, [key, symbol, interval, enabled, req]);
  // An older-page request belongs to one coin + period: abort it when either changes (or on unmount).
  useEffect(() => () => older.current?.abort(), [key]);

  const loadOlder = useCallback(() => {
    const s = cur.current;
    if (s.status !== 'ready' || s.loadingOlder || s.done || !s.candles.length) return;
    const end = s.candles[0].openTime - 1;
    const c = new AbortController();
    older.current = c;
    setState({ ...s, loadingOlder: true, olderError: null });
    fetchKlines({ symbol, interval, endTime: end, startTime: end - INTRADAY_PAGE * intervalMs(interval), limit: INTRADAY_PAGE, signal: c.signal })
      .then((rows) => setState((x) => (x.key !== key ? x : {
        ...x, candles: mergeByOpenTime(rows, x.candles), loadingOlder: false,
        // A short page means we reached back past the pair's first candle.
        done: rows.length < INTRADAY_PAGE,
      })))
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        setState((x) => (x.key !== key ? x : { ...x, loadingOlder: false, olderError: 'Could not load older candles.' }));
      });
  }, [key, symbol, interval]);

  const refresh = useCallback(() => setReq((n) => n + 1), []);
  const v = cur.current;
  if (!enabled) return { status: 'off', error: null, candles: [], loadingOlder: false, done: false, olderError: null, loadOlder, refresh, retry: refresh };
  return { status: v.status, error: v.error, candles: v.status === 'ready' ? v.candles : [], loadingOlder: v.loadingOlder, done: v.done, olderError: v.olderError, loadOlder, refresh, retry: refresh };
}
