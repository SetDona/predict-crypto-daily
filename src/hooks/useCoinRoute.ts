import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoinId } from '../lib/types';
import { coinFromHash, coinHash } from '../lib/coinRoute';

/**
 * The coin on screen, kept in sync with the address (#/BTC). Picking a coin adds a history entry, so Back returns to
 * it; editing the address (or Back / Forward) switches. An address that isn't a coin (#/, #/history, #/calendar, junk)
 * shows `fallback` on load (or keeps the current coin later) and is rewritten without adding an entry. MyPositions
 * reads #/history and #/calendar[/YYYY-MM] on its first render to open that tab.
 */
export function useCoinRoute(fallback: CoinId) {
  const [coin, setCoin] = useState<CoinId>(() => coinFromHash(window.location.hash) ?? fallback);
  const current = useRef(coin);
  current.current = coin;

  useEffect(() => {
    // Canonical address on load: #/btc → #/BTC, #/history → #/ETH (replaceState: no extra Back step).
    if (window.location.hash !== coinHash(coin)) window.history.replaceState(null, '', coinHash(coin));
    const onHash = () => {
      const c = coinFromHash(window.location.hash) ?? current.current;
      setCoin(c);
      if (window.location.hash !== coinHash(c)) window.history.replaceState(null, '', coinHash(c));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // Only on mount: later changes go through goCoin or the hashchange listener.
  }, []);

  const goCoin = useCallback((c: CoinId) => {
    setCoin(c);
    if (window.location.hash !== coinHash(c)) window.location.hash = coinHash(c);
  }, []);

  return { coin, goCoin };
}
