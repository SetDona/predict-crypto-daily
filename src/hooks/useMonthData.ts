import { useCallback, useEffect, useState } from 'react';
import { BinanceError, fetchMonthWithHistory, type MonthData } from '../api/binance';
import { isFutureMonth } from '../lib/dates';

export type MonthState =
  | { status: 'loading' }
  | { status: 'future' }
  | { status: 'error'; message: string; kind: BinanceError['kind'] | 'unknown' }
  | { status: 'ready'; data: MonthData };

/**
 * Loads a month (plus history) and cancels stale requests when the selection changes quickly.
 * Results are tagged with their request key, so a previous coin's data is never shown under a new coin's name.
 *
 * - `retry()` reloads and shows the loading state.
 * - `refresh()` reloads in the background and keeps the current data on screen
 *   (used after the live stream reconnects, to fill any gap it missed).
 */
export function useMonthData(symbol: string, year: number, month: number) {
  const key = `${symbol}-${year}-${month}`;
  const [result, setResult] = useState<{ key: string; state: MonthState }>({ key, state: { status: 'loading' } });
  const [req, setReq] = useState({ n: 0, silent: false });

  useEffect(() => {
    if (isFutureMonth(year, month)) {
      setResult({ key, state: { status: 'future' } });
      return;
    }
    const ctrl = new AbortController();
    if (!req.silent) setResult({ key, state: { status: 'loading' } });
    fetchMonthWithHistory(symbol, year, month, { signal: ctrl.signal })
      .then((data) => setResult({ key, state: { status: 'ready', data } }))
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        const state: MonthState =
          e instanceof BinanceError
            ? { status: 'error', message: e.message, kind: e.kind }
            : { status: 'error', message: 'Something went wrong loading Binance data.', kind: 'unknown' };
        // A failed background refresh keeps the data already on screen.
        setResult((cur) => (req.silent && cur.key === key && cur.state.status === 'ready' ? cur : { key, state }));
      });
    return () => ctrl.abort();
  }, [key, symbol, year, month, req]);

  const retry = useCallback(() => setReq((r) => ({ n: r.n + 1, silent: false })), []);
  const refresh = useCallback(() => setReq((r) => ({ n: r.n + 1, silent: true })), []);
  return { state: result.key === key ? result.state : ({ status: 'loading' } as MonthState), retry, refresh };
}
