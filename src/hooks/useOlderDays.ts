import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDailyKlines } from '../api/binance';
import { DAY_MS } from '../lib/dates';
import type { Candle } from '../lib/types';

/** Days fetched per page when you scroll back or zoom out (Binance allows up to 1000 per request). */
export const OLDER_PAGE = 365;

export interface OlderDays {
  /** Daily candles older than `before`, oldest first (grows as `loadMore` is called). */
  candles: Candle[];
  loading: boolean;
  /** No more history: the pair's listing day has been reached. */
  done: boolean;
  error: string | null;
  loadMore: () => void;
}

/**
 * History before the recent window, loaded page by page on demand (when the chart is scrolled back).
 * `before` is the open time of the oldest candle already on hand; pages are fetched just before the oldest loaded
 * day, so they never overlap. Resets when the coin changes; a request for a previous coin is aborted and ignored.
 */
export function useOlderDays(symbol: string, before: number | null): OlderDays {
  const [state, setState] = useState<{ symbol: string; candles: Candle[]; loading: boolean; done: boolean; error: string | null }>(
    { symbol, candles: [], loading: false, done: false, error: null },
  );
  const live = useRef(state);
  live.current = state.symbol === symbol ? state : { symbol, candles: [], loading: false, done: false, error: null };
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    ctrl.current?.abort();
    setState({ symbol, candles: [], loading: false, done: false, error: null });
  }, [symbol]);
  useEffect(() => () => ctrl.current?.abort(), []);

  const loadMore = useCallback(() => {
    const s = live.current;
    if (s.loading || s.done || before == null) return;
    const end = (s.candles[0]?.openTime ?? before) - 1;
    const c = new AbortController();
    ctrl.current = c;
    setState({ ...s, loading: true, error: null });
    fetchDailyKlines({ symbol, startTime: end - OLDER_PAGE * DAY_MS + 1, endTime: end, limit: OLDER_PAGE, signal: c.signal })
      .then((rows) => setState((cur) => (cur.symbol !== symbol ? cur : {
        ...cur,
        candles: [...rows, ...cur.candles],
        loading: false,
        // A short page means the range reached back past the day the pair was listed.
        done: rows.length < OLDER_PAGE,
      })))
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError') return;
        setState((cur) => (cur.symbol !== symbol ? cur : { ...cur, loading: false, error: 'Could not load older days.' }));
      });
  }, [symbol, before]);

  const view = state.symbol === symbol ? state : live.current;
  return { candles: view.candles, loading: view.loading, done: view.done, error: view.error, loadMore };
}
