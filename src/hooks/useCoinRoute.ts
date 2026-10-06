import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoinId } from '../lib/types';
import type { YearMonth } from '../lib/calendar';
import { calendarFromHash, calendarHash, coinFromHash, coinHash } from '../lib/coinRoute';

export type Page = 'trade' | 'calendar';

export interface Route {
  page: Page;
  /** The coin on the trade page; kept while the calendar is open, so "Trade" returns to it. */
  coin: CoinId;
  /** The calendar's month from the address (#/calendar/2026-10), or null for "this month". */
  month: YearMonth | null;
}

/** What an address means, given the coin on screen so far. */
function read(hash: string, coin: CoinId): Route {
  const cal = calendarFromHash(hash);
  if (cal) return { page: 'calendar', coin, month: cal.month };
  return { page: 'trade', coin: coinFromHash(hash) ?? coin, month: null };
}

const canonical = (r: Route) => (r.page === 'calendar' ? calendarHash(r.month) : coinHash(r.coin));

/**
 * The page and the coin, kept in sync with the address: #/BTC (trade page for that coin) or #/calendar[/YYYY-MM]
 * (the P/L calendar). Picking a coin (or following a page link) adds a history entry, so Back returns to it; editing the address (or
 * Back / Forward) switches. An address that is neither (#/, #/history, junk) shows `fallback` on load (or keeps the
 * current coin later) and is rewritten without adding an entry. Changing the calendar's month replaces the entry
 * (paging through months shouldn't fill Back).
 */
export function useCoinRoute(fallback: CoinId) {
  const [route, setRoute] = useState<Route>(() => read(window.location.hash, fallback));
  const current = useRef(route);
  current.current = route;

  useEffect(() => {
    // Canonical address on load: #/btc → #/BTC, #/history → #/ETH, #/CALENDAR → #/calendar (replaceState: no extra Back step).
    if (window.location.hash !== canonical(route)) window.history.replaceState(null, '', canonical(route));
    const onHash = () => {
      const r = read(window.location.hash, current.current.coin);
      setRoute(r);
      if (window.location.hash !== canonical(r)) window.history.replaceState(null, '', canonical(r));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // Only on mount: later changes go through the setters below or the hashchange listener.
  }, []);

  const goCoin = useCallback((coin: CoinId) => {
    setRoute({ page: 'trade', coin, month: null });
    if (window.location.hash !== coinHash(coin)) window.location.hash = coinHash(coin);
  }, []);

  const setMonth = useCallback((month: YearMonth | null) => {
    setRoute((r) => ({ ...r, page: 'calendar', month }));
    window.history.replaceState(null, '', calendarHash(month));
  }, []);

  return { ...route, goCoin, setMonth };
}
