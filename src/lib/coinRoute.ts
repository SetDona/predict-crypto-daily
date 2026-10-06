import type { CoinId } from './types';
import { normalizeCoin } from './recentCoins';
import { formatYearMonth, parseYearMonth, type YearMonth } from './calendar';

/**
 * The coin on screen lives in the address: #/BTC, #/ETH, #/WIF… so a coin can be bookmarked, shared or opened in a
 * new tab, and Back / Forward walk through the coins you looked at. Hash-based, so it works on any static host.
 */

/** Page names (old and current), never coins. */
const RESERVED = new Set(['HISTORY', 'DASHBOARD', 'CALENDAR']);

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

/**
 * The P/L calendar page: #/calendar (this month) or #/calendar/2026-10 (that month). Any case. Returns null for any
 * other address; `month` is null when it's missing or not a valid YYYY-MM.
 */
export function calendarFromHash(hash: string): { month: YearMonth | null } | null {
  const [page, month] = hash.replace(/^#\/?/, '').split('?')[0].split('/');
  if ((page ?? '').toLowerCase() !== 'calendar') return null;
  return { month: month ? parseYearMonth(month) : null };
}

/** The canonical address of the calendar: "#/calendar" or "#/calendar/2026-10". */
export const calendarHash = (month: YearMonth | null = null) => (month ? `#/calendar/${formatYearMonth(month)}` : '#/calendar');
