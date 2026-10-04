import { useCallback, useEffect, useState } from 'react';
import { BinanceError, fetchRecentDays } from '../api/binance';
import type { Candle } from '../lib/types';

export type RecentState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; candles: Candle[] };

/**
 * The coin's last ~62 daily candles up to today, for the "tomorrow" forecast.
 * `refresh()` reloads in the background (after the live stream reconnects) without blanking the panel.
 */
export function useRecentDays(symbol: string) {
  const [result, setResult] = useState<{ symbol: string; state: RecentState }>({ symbol, state: { status: 'loading' } });
  const [req, setReq] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchRecentDays(symbol, { signal: ctrl.signal })
      .then((candles) => setResult({ symbol, state: { status: 'ready', candles } }))
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        const message = e instanceof BinanceError ? e.message : 'Could not load recent days for the forecast.';
        // Keep showing the last good data if a background refresh fails.
        setResult((cur) => (cur.symbol === symbol && cur.state.status === 'ready' ? cur : { symbol, state: { status: 'error', message } }));
      });
    return () => ctrl.abort();
  }, [symbol, req]);

  const refresh = useCallback(() => setReq((n) => n + 1), []);
  return { state: result.symbol === symbol ? result.state : ({ status: 'loading' } as RecentState), refresh };
}
