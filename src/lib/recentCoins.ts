import { PRESET_COINS, QUOTE, type CoinId } from './types';

const KEY = 'pcd.recentCoins.v1';
const MAX = 12;

/**
 * Turn whatever the user typed into a base-asset symbol: " eth/usdt " → "ETH".
 * Returns null when it can't be a Binance symbol, so typos never reach the API or storage.
 */
export function normalizeCoin(input: string): CoinId | null {
  let s = input.trim().toUpperCase().replace(/[\s/_-]/g, '');
  if (s === QUOTE) return null; // USDT/USDT isn't a pair
  if (s.endsWith(QUOTE)) s = s.slice(0, -QUOTE.length);
  return /^[A-Z0-9]{2,12}$/.test(s) ? s : null;
}

/** Recent custom coins, newest first. Never throws: storage can be blocked or hold junk. */
export function loadRecentCoins(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): CoinId[] {
  try {
    const raw = storage?.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .map((c) => (typeof c === 'string' ? normalizeCoin(c) : null))
      .filter((c): c is CoinId => !!c && !PRESET_COINS.includes(c))
      .slice(0, MAX);
  } catch {
    return [];
  }
}

function save(list: CoinId[], storage: Pick<Storage, 'setItem'> | undefined): void {
  try {
    storage?.setItem(KEY, JSON.stringify(list));
  } catch {
    // Private mode or storage full: the list just won't persist.
  }
}

/** Move a coin to the front of the recent list. Presets are never stored (they're always shown). */
export function addRecentCoin(coin: CoinId, list: CoinId[], storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): CoinId[] {
  if (PRESET_COINS.includes(coin)) return list;
  const next = [coin, ...list.filter((c) => c !== coin)].slice(0, MAX);
  save(next, storage);
  return next;
}

export function removeRecentCoin(coin: CoinId, list: CoinId[], storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): CoinId[] {
  const next = list.filter((c) => c !== coin);
  save(next, storage);
  return next;
}

export function clearRecentCoins(storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): CoinId[] {
  save([], storage);
  return [];
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}
