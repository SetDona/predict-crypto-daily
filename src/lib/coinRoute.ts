import type { CoinId } from './types';
import { normalizeCoin } from './recentCoins';

/**
 * The coin on screen lives in the address: #/BTC, #/ETH, #/WIF… so a coin can be bookmarked, shared or opened in a
 * new tab, and Back / Forward walk through the coins you looked at. Hash-based, so it works on any static host.
 */

/** Words that were pages, never coins. */
const RESERVED = new Set(['HISTORY', 'DASHBOARD']);

/** "#/btc", "#/BTCUSDT", "#/btc-usdt" → "BTC"; "", "#/", "#/history", junk → null. */
export function coinFromHash(hash: string): CoinId | null {
  const first = hash.replace(/^#\/?/, '').split(/[/?]/)[0] ?? '';
  let seg = first;
  try {
    seg = decodeURIComponent(first);
  } catch {
    // malformed %-escape: use it as typed (normalizeCoin rejects it)
  }
  const coin = normalizeCoin(seg);
  return coin && !RESERVED.has(coin) ? coin : null;
}

/** The canonical address for a coin: "#/BTC". */
export const coinHash = (coin: CoinId) => `#/${coin}`;
