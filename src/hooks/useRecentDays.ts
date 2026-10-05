import { useCallback, useEffect, useState } from 'react';
import { BinanceError, fetchRecentDays } from '../api/binance';
import type { Candle } from '../lib/types';

export type RecentState =
  | { status: 'loading' }
  | { status: 'error'; message: string; kind: BinanceError['kind'] | 'unknown' }
  | { status: 'ready'; candles: Candle[] };

/**
 * The coin's last ~62 daily candles up to today: the chart shows the last 30, the "tomorrow" forecast uses them all.
 * `refresh()` reloads in the background (after the live stream reconnects) without blanking the panel;
 * `retry()` reloads and shows the loading state.
 */
export function useRecentDays(symbol: string) {
  const [result, setResult] = useState<{ symbol: string; state: RecentState }>({ symbol, state: { status: 'loading' } });
  const [req, setReq] = useState({ n: 0, silent: true });

  useEffect(() => {
    const ctrl = new AbortController();
    if (!req.silent) setResult({ symbol, state: { status: 'loading' } });
    fetchRecentDays(symbol, { signal: ctrl.signal })
      .then((candles) => setResult({ symbol, state: { status: 'ready', candles } }))
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        const message = e instanceof BinanceError ? e.message : 'Could not load recent days from Binance.';
        const kind = e instanceof BinanceError ? e.kind : 'unknown';
        // Keep showing the last good data if a background refresh fails.
        setResult((cur) => (cur.symbol === symbol && cur.state.status === 'ready' ? cur : { symbol, state: { status: 'error', message, kind } }));
      });
    return () => ctrl.abort();
  }, [symbol, req]);

  const refresh = useCallback(() => setReq((r) => ({ n: r.n + 1, silent: true })), []);
  const retry = useCallback(() => setReq((r) => ({ n: r.n + 1, silent: false })), []);
  return { state: result.symbol === symbol ? result.state : ({ status: 'loading' } as RecentState), refresh, retry };
}
