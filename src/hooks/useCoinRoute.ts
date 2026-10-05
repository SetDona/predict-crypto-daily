import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoinId } from '../lib/types';
import { coinFromHash, coinHash } from '../lib/coinRoute';

/**
 * The coin on screen, kept in sync with the address (#/BTC). Picking a coin adds a history entry, so Back returns to
 * the previous coin; editing the address (or Back / Forward) switches the coin. An address without a valid coin
 * (#/, #/history, junk) shows `fallback` on load (or keeps the current coin later) and is rewritten without adding an entry.
 */
export function useCoinRoute(fallback: CoinId): [CoinId, (coin: CoinId) => void] {
  const [coin, setCoin] = useState<CoinId>(() => coinFromHash(window.location.hash) ?? fallback);
  const current = useRef(coin);
  current.current = coin;

  useEffect(() => {
    // Canonical address on load: #/btc → #/BTC, #/history → #/ETH (replaceState: no extra Back step, no hashchange).
    if (window.location.hash !== coinHash(coin)) window.history.replaceState(null, '', coinHash(coin));
    // Typed or Back / Forward: switch to that coin and tidy its spelling (#/eth → #/ETH); an address without a
    // coin (#/, #/history) goes back to the coin on screen.
    const onHash = () => {
      const c = coinFromHash(window.location.hash) ?? current.current;
      setCoin(c);
      if (window.location.hash !== coinHash(c)) window.history.replaceState(null, '', coinHash(c));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // Only on mount: later changes go through `go` or the hashchange listener.
  }, []);

  const go = useCallback((next: CoinId) => {
    setCoin(next);
    if (window.location.hash !== coinHash(next)) window.location.hash = coinHash(next);
  }, []);

  return [coin, go];
}
