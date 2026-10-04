import { useEffect, useState } from 'react';
import { findExtremeTime, type ExtremeKind } from '../lib/extremeTime';

const cache = new Map<string, number | null>();

/**
 * Minute when `value` (the month's high or low) was first reached on the day starting at `dayOpenTime`.
 * Results are cached. Lookups wait 350 ms (so sweeping the mouse over the chart doesn't fire a request per day),
 * and 4 s while the day is live because its high/low can keep moving.
 */
export function useExtremeTime(
  symbol: string,
  dayOpenTime: number | null,
  kind: ExtremeKind,
  value: number | null,
  live: boolean,
): { time: number | null; loading: boolean } {
  const key = dayOpenTime != null && value != null ? `${symbol}-${kind}-${dayOpenTime}-${value}` : null;
  const [result, setResult] = useState<{ key: string | null; time: number | null }>({ key: null, time: null });

  useEffect(() => {
    if (!key || dayOpenTime == null || value == null) return;
    if (cache.has(key)) {
      setResult({ key, time: cache.get(key) ?? null });
      return;
    }
    const ctrl = new AbortController();
    const run = () =>
      findExtremeTime(symbol, dayOpenTime, kind, value, { signal: ctrl.signal })
        .then((time) => {
          cache.set(key, time);
          setResult({ key, time });
        })
        .catch((e: unknown) => {
          if ((e as Error).name !== 'AbortError') setResult({ key, time: null });
        });
    // A live high/low can change every tick, and hovering across the chart changes the day quickly:
    // wait for the value (or the hovered day) to hold before asking Binance.
    const timer = setTimeout(run, live ? 4000 : 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [key, symbol, dayOpenTime, kind, value, live]);

  if (!key) return { time: null, loading: false };
  return result.key === key ? { time: result.time, loading: false } : { time: null, loading: true };
}
