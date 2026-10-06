import { useEffect, useState } from 'react';
import { fetchServerTime } from '../api/binance';

const RESYNC_MS = 10 * 60_000;

/**
 * A clock that ticks every second, plus the difference between Binance's server time and this device's clock
 * (measured from GET /fapi/v1/time, halfway through the round trip). `offset` is null until the first sync works;
 * then "Binance time" = Date.now() + offset.
 */
export function useClock() {
  const [now, setNow] = useState(() => Date.now());
  const [offset, setOffset] = useState<number | null>(null);

  useEffect(() => {
    // Align ticks to the start of each second so the seconds change together with the system clock.
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    tick();
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    const sync = async () => {
      try {
        const t0 = Date.now();
        const server = await fetchServerTime(ac.signal);
        const t1 = Date.now();
        if (alive) setOffset(server - (t0 + t1) / 2);
      } catch {
        // Keep the last offset (or none): the clock falls back to this device's time.
      }
    };
    sync();
    const id = setInterval(sync, RESYNC_MS);
    return () => {
      alive = false;
      ac.abort();
      clearInterval(id);
    };
  }, []);

  return { now, offset };
}
