import type { Candle, CoinId } from './types';

/**
 * A daily prediction ("bet") with a take-profit target and no stop:
 *
 * - High +T: entry E = live price when placed. If the price reaches E + T before the day closes, the bet ends at
 *   the target and wins T. Otherwise it settles at the day's close C: result (C − E), or earlier at the current
 *   price if you close it yourself.
 * - Low  −T: mirror image. Reaching E − T wins T; otherwise the result is (E − C).
 *
 * The amount is in coins (qty): 1 ETH on a High +50 wins $50; 0.5 ETH wins $25. `amount` keeps the $ value at entry.
 * One open High and one open Low per coin at a time; after a bet ends you can place a new one.
 * Virtual money only; the wallet starts at $0 and can go negative.
 */
export type BetSide = 'high' | 'low';

export interface Bet {
  id: string;
  coin: CoinId;
  side: BetSide;
  /** Target distance in price units (always > 0), e.g. 50 for "High +50". */
  target: number;
  /** Value of the position in USD at entry (qty × entry), for display. */
  amount: number;
  entry: number;
  qty: number;
  placedAt: number;
  /** The UTC day the bet belongs to (its candle open/close times). */
  dayOpen: number;
  dayClose: number;
  /** Day high/low at the moment of placing, to tell new extremes from old ones in live ticks. */
  dayHighAtEntry: number;
  dayLowAtEntry: number;
  /** Most extreme prices seen since placing (for display and hit checks). */
  maxSince: number;
  minSince: number;
  /** Start of the next one-minute candle still to check via REST. */
  checkedUntil: number;
  status: 'open' | 'settled';
  exitPrice?: number;
  settledAt?: number;
  /** target = reached the target, close = day ended, manual = you closed it early. */
  reason?: 'target' | 'close' | 'manual';
  pnl?: number;
}

const MIN = 60_000;

/** A coin's latest live daily candle and whether it is recent enough to trade on. */
export interface LivePrice {
  candle: Candle;
  fresh: boolean;
}

export const targetPrice = (b: Pick<Bet, 'side' | 'entry' | 'target'>) =>
  b.side === 'high' ? b.entry + b.target : b.entry - b.target;

/** Profit/loss for leaving the bet at `price` (used for settlement and for the live "if it closed now" figure). */
export function pnlAt(b: Pick<Bet, 'side' | 'entry' | 'qty'>, price: number): number {
  return b.side === 'high' ? b.qty * (price - b.entry) : b.qty * (b.entry - price);
}

function settle(b: Bet, exitPrice: number, at: number, reason: 'target' | 'close' | 'manual'): Bet {
  return { ...b, status: 'settled', exitPrice, settledAt: at, reason, pnl: round2(pnlAt(b, exitPrice)) };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

export interface NewBetInput {
  coin: CoinId;
  side: BetSide;
  target: number;
  /** Amount in coins, e.g. 1 for 1 ETH. */
  qty: number;
  /** Today's live candle for the coin (its close is the live price). */
  live: Candle;
  now?: number;
}

/** Validate and create a bet, or return the reason it can't be placed. */
export function createBet(input: NewBetInput, existing: Bet[]): Bet | { error: string } {
  const now = input.now ?? Date.now();
  const { live } = input;
  if (!(input.target > 0)) return { error: 'Enter a target above 0.' };
  if (!(input.qty > 0)) return { error: `Enter an amount of ${input.coin} above 0.` };
  if (!live.live || now > live.closeTime) return { error: 'Today’s candle has closed; wait for the new day.' };
  if (input.side === 'low' && input.target >= live.close) return { error: 'A Low target can’t be below $0.' };
  // One OPEN bet per coin and side at a time; once it ends (target, close, or closed by you) you can bet again.
  // An open bet from a day that has already ended is only waiting to be settled, so it doesn't block.
  const dup = existing.find((b) => b.coin === input.coin && b.side === input.side && b.status === 'open' && b.dayClose >= now);
  if (dup) return { error: `You already have an open ${input.side === 'high' ? 'High' : 'Low'} on ${input.coin}. Close it or wait for it to end.` };
  const entry = live.close;
  return {
    id: `${input.coin}-${input.side}-${live.openTime}-${now}`,
    coin: input.coin,
    side: input.side,
    target: input.target,
    amount: round2(input.qty * entry),
    entry,
    qty: input.qty,
    placedAt: now,
    dayOpen: live.openTime,
    dayClose: live.closeTime,
    dayHighAtEntry: live.high,
    dayLowAtEntry: live.low,
    maxSince: entry,
    minSince: entry,
    // The minute the bet was placed in also holds prices from before it, so checks start at the next minute.
    checkedUntil: Math.floor(now / MIN) * MIN + MIN,
    status: 'open',
  };
}

/**
 * Apply a live tick of today's candle. A new day high (above the high at entry) means the price traded there
 * after the bet, so it counts; an old high doesn't.
 */
export function applyTick(b: Bet, tick: Candle, now: number = Date.now()): Bet {
  if (b.status !== 'open' || tick.openTime !== b.dayOpen) return b;
  const maxSince = Math.max(b.maxSince, tick.close, tick.high > b.dayHighAtEntry ? tick.high : -Infinity);
  const minSince = Math.min(b.minSince, tick.close, tick.low < b.dayLowAtEntry ? tick.low : Infinity);
  const next = maxSince === b.maxSince && minSince === b.minSince ? b : { ...b, maxSince, minSince };
  const tp = targetPrice(b);
  if (b.side === 'high' && maxSince >= tp) return settle(next, tp, now, 'target');
  if (b.side === 'low' && minSince <= tp) return settle(next, tp, now, 'target');
  // The closing tick: Binance marks the daily candle closed (live === false).
  if (!tick.live) return settle(next, tick.close, tick.closeTime, 'close');
  return next;
}

/**
 * Apply one-minute candles (oldest first) fetched from `checkedUntil` onwards. Settles at the target on the first
 * minute that reaches it, or at the day's close once every minute of the day has been checked.
 */
export function applyMinutes(b: Bet, minutes: Candle[], now: number = Date.now()): Bet {
  if (b.status !== 'open') return b;
  const tp = targetPrice(b);
  let cur = b;
  let lastClose: number | null = null;
  for (const m of minutes) {
    if (m.openTime < cur.checkedUntil || m.openTime > b.dayClose) continue;
    const maxSince = Math.max(cur.maxSince, m.high);
    const minSince = Math.min(cur.minSince, m.low);
    cur = { ...cur, maxSince, minSince };
    if (b.side === 'high' && m.high >= tp) return settle(cur, tp, m.openTime, 'target');
    if (b.side === 'low' && m.low <= tp) return settle(cur, tp, m.openTime, 'target');
    // Only finished minutes move the bookmark; the forming one is re-checked next time.
    if (m.closeTime < now) {
      cur = { ...cur, checkedUntil: m.closeTime + 1 };
      lastClose = m.close;
    }
  }
  if (cur.checkedUntil > b.dayClose && lastClose != null) return settle(cur, lastClose, b.dayClose, 'close');
  return cur;
}

/**
 * Close an open bet yourself at `price` (the current market price). Call it only after checking the minutes up to
 * now with `applyMinutes`, so a target that was already reached wins at the target instead.
 */
export function closeBet(b: Bet, price: number, now: number = Date.now()): Bet {
  if (b.status !== 'open') return b;
  return settle(b, price, now, 'manual');
}

export interface WalletSummary {
  balance: number;
  settled: number;
  wins: number; // settled with pnl > 0
  open: number;
}

export function summarize(bets: Bet[]): WalletSummary {
  const settledBets = bets.filter((b) => b.status === 'settled');
  return {
    balance: round2(settledBets.reduce((a, b) => a + (b.pnl ?? 0), 0)),
    settled: settledBets.length,
    wins: settledBets.filter((b) => (b.pnl ?? 0) > 0).length,
    open: bets.length - settledBets.length,
  };
}

// ---- storage ----------------------------------------------------------------------------------------------

export const BETS_KEY = 'pcd.bets.v1';

function isBet(x: unknown): x is Bet {
  const b = x as Bet;
  return (
    !!b && typeof b.id === 'string' && typeof b.coin === 'string' && (b.side === 'high' || b.side === 'low') &&
    [b.target, b.amount, b.entry, b.qty, b.placedAt, b.dayOpen, b.dayClose, b.maxSince, b.minSince, b.checkedUntil]
      .every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    (b.status === 'open' || b.status === 'settled')
  );
}

export function parseBets(raw: string | null | undefined): Bet[] {
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(isBet) : [];
  } catch {
    return [];
  }
}

export function loadBets(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): Bet[] {
  try {
    return parseBets(storage?.getItem(BETS_KEY));
  } catch {
    return [];
  }
}

export function saveBets(bets: Bet[], storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): boolean {
  try {
    storage?.setItem(BETS_KEY, JSON.stringify(bets));
    return true;
  } catch {
    return false;
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}
