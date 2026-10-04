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
 * Virtual money only. The wallet starts from a balance you choose (default $1,000; see `WalletStart`) and adds every
 * settled result.
 *
 * Leverage (isolated margin, when the bet was placed with `leverage`): margin = entry × qty ÷ leverage, and margin +
 * the opening fee must fit in the available balance (balance − margin and opening fees of open bets). Leverage doesn't
 * change the result of a price move (the amount is in coins); it sets how much balance is locked and how far the
 * price can go against you. If it reaches the liquidation price first, the bet ends and its whole margin is lost
 * (plus the opening fee). Liquidation price, Binance's isolated formula with one maintenance-margin rate (MMR):
 *   long  = entry × (1 − 1/L) ÷ (1 − MMR)        short = entry × (1 + 1/L) ÷ (1 + MMR)
 * Simplifications: one MMR for every coin and size (real tiers vary), last price instead of mark price, and if a
 * one-minute candle touches both the target and the liquidation price, liquidation counts (the order is unknown).
 *
 * Futures-style costs (when the bet was placed with `rates`): a High is a long and a Low is a short.
 * - Fees: taker to open (market order); maker when the target fills (a resting limit take-profit); taker when it
 *   ends at the day close or you close it (market order). Each fee = price × qty × rate.
 * - Funding: at 00:00, 08:00 and 16:00 UTC while the bet is open, notional (entry × qty) × rate. With a positive
 *   rate, longs pay and shorts receive. A fixed rate: Binance's real one changes every period.
 * The result (`pnl`) is net of both, and decides Win/Lose. Bets placed before costs existed have no `rates`.
 */
export type BetSide = 'high' | 'low';
/** target = reached the target, close = day ended, manual = you closed it early, liquidated = margin wiped out. */
export type BetEnd = 'target' | 'close' | 'manual' | 'liquidated';

/** Cost rates as fractions (0.0005 = 0.05%). `funding` is per 8-hour period. */
export interface CostRates {
  taker: number;
  maker: number;
  funding: number;
}

/** Binance USDⓈ-M Futures, regular user: maker 0.02%, taker 0.05%; baseline funding 0.01% per 8 h. */
export const FUTURES_RATES: CostRates = { taker: 0.0005, maker: 0.0002, funding: 0.0001 };

export const FUNDING_PERIOD_MS = 8 * 3_600_000;

/** Maintenance margin rate used for liquidation prices (Binance's lowest tier for major coins is 0.4–0.5%). */
export const MMR = 0.005;
export const LEVERAGE_CHOICES = [1, 2, 3, 5, 10, 20, 25, 50, 75, 100, 125] as const;
export const DEFAULT_LEVERAGE = 10;
export const MAX_LEVERAGE = 125;

/** Isolated liquidation price for a position (see the formula above). At 1× a long can't be liquidated (0). */
export function liquidationPrice(side: BetSide, entry: number, leverage: number): number {
  return side === 'high' ? (entry * (1 - 1 / leverage)) / (1 - MMR) : (entry * (1 + 1 / leverage)) / (1 + MMR);
}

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
  reason?: BetEnd;
  /** Net result: gross − fees + funding (just the gross for bets without `rates`). */
  pnl?: number;
  /** Leverage (isolated), the margin it locked and its liquidation price; absent on bets from before leverage. */
  leverage?: number;
  margin?: number;
  liqPrice?: number;
  /** Cost rates fixed when the bet was placed; absent = no fees or funding. */
  rates?: CostRates;
  /** Settled breakdown (only with `rates`): price move, fees paid (≥ 0), funding received (+) or paid (−). */
  gross?: number;
  fees?: number;
  funding?: number;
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

/** How many funding times (00:00, 08:00, 16:00 UTC) fall in (from, to]. */
export function fundingCount(from: number, to: number): number {
  return to > from ? Math.floor(to / FUNDING_PERIOD_MS) - Math.floor(from / FUNDING_PERIOD_MS) : 0;
}

export interface Costs {
  gross: number;
  /** Fees paid, open + exit (≥ 0). */
  fees: number;
  /** Funding received (+) or paid (−) so far. */
  funding: number;
  net: number;
}

/**
 * The result of leaving the bet at `price` at time `at`, after costs. `exit` is the fee type of the closing fill:
 * maker for a target fill, taker for the day close, closing early, or the live "if you closed now" figure.
 */
export function costsAt(b: Bet, price: number, at: number, exit: 'maker' | 'taker' = 'taker'): Costs {
  const gross = pnlAt(b, price);
  const r = b.rates;
  if (!r) return { gross, fees: 0, funding: 0, net: gross };
  const fees = b.qty * (b.entry * r.taker + price * (exit === 'maker' ? r.maker : r.taker));
  const periods = fundingCount(b.placedAt, at);
  const funding = periods ? periods * b.qty * b.entry * r.funding * (b.side === 'high' ? -1 : 1) : 0;
  return { gross, fees, funding, net: gross - fees + funding };
}

export const openFeeOf = (b: Pick<Bet, 'qty' | 'entry' | 'rates'>) => (b.rates ? b.qty * b.entry * b.rates.taker : 0);

function settle(b: Bet, exitPrice: number, at: number, reason: Exclude<BetEnd, 'liquidated'>): Bet {
  const c = costsAt(b, exitPrice, at, reason === 'target' ? 'maker' : 'taker');
  const breakdown = b.rates ? { gross: round2(c.gross), fees: round2(c.fees), funding: round2(c.funding) } : {};
  return { ...b, status: 'settled', exitPrice, settledAt: at, reason, pnl: round2(c.net), ...breakdown };
}

/** Liquidated: the whole margin is gone. Fees are just the opening one (no closing trade of yours). */
function liquidate(b: Bet, at: number): Bet {
  const margin = b.margin ?? 0;
  const fees = openFeeOf(b);
  const funding = b.rates ? costsAt(b, b.liqPrice!, at).funding : 0;
  const breakdown = b.rates ? { gross: round2(-margin), fees: round2(fees), funding: round2(funding) } : {};
  return { ...b, status: 'settled', exitPrice: b.liqPrice, settledAt: at, reason: 'liquidated', pnl: round2(-margin - fees + funding), ...breakdown };
}

/** Did prices between `low` and `high` reach the bet's liquidation price? */
function liqHit(b: Bet, low: number, high: number): boolean {
  if (!b.liqPrice) return false;
  return b.side === 'high' ? low <= b.liqPrice : high >= b.liqPrice;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const usd = (v: number) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface NewBetInput {
  coin: CoinId;
  side: BetSide;
  target: number;
  /** Amount in coins, e.g. 1 for 1 ETH. */
  qty: number;
  /** Today's live candle for the coin (its close is the live price). */
  live: Candle;
  /** Futures-style costs to apply to this bet; omit for none. */
  rates?: CostRates;
  /** Isolated leverage (1–125); omit for a bet without margin. */
  leverage?: number;
  /** Balance free for new margin (checked when leverage is given). */
  available?: number;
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
  const L = input.leverage;
  if (L !== undefined && !(Number.isInteger(L) && L >= 1 && L <= MAX_LEVERAGE)) return { error: `Leverage must be 1× to ${MAX_LEVERAGE}×.` };
  const margin = L ? round2((input.qty * entry) / L) : undefined;
  if (margin !== undefined && input.available !== undefined) {
    const fee = input.rates ? input.qty * entry * input.rates.taker : 0;
    if (margin + fee > input.available + 1e-9) {
      return { error: `Not enough balance: needs ${usd(margin + fee)} (margin ${usd(margin)} + fee ${usd(fee)}), available ${usd(input.available)}. Lower the amount or raise the leverage.` };
    }
  }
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
    ...(input.rates ? { rates: { ...input.rates } } : {}),
    ...(L ? { leverage: L, margin, liqPrice: liquidationPrice(input.side, entry, L) } : {}),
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
  if (liqHit(b, minSince, maxSince)) return liquidate(next, now);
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
    // Both in one minute: the order is unknown, so liquidation (the worse case) wins.
    if (liqHit(b, m.low, m.high)) return liquidate(cur, m.openTime);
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
  /** Starting balance + the sum of settled results. */
  balance: number;
  /** Sum of settled results (net). */
  pnl: number;
  settled: number;
  wins: number; // settled with pnl > 0
  open: number;
  /** Fees paid and funding received (+) / paid (−) across settled bets. */
  fees: number;
  funding: number;
  /** Margin + opening fees locked by open bets, and what's left for new ones. */
  inUse: number;
  available: number;
}

export function summarize(bets: Bet[], start = 0): WalletSummary {
  const settledBets = bets.filter((b) => b.status === 'settled');
  const pnl = round2(settledBets.reduce((a, b) => a + (b.pnl ?? 0), 0));
  const inUse = round2(bets.filter((b) => b.status === 'open').reduce((a, b) => a + (b.margin ?? 0) + openFeeOf(b), 0));
  return {
    inUse,
    available: round2(start + pnl - inUse),
    balance: round2(start + pnl),
    pnl,
    settled: settledBets.length,
    wins: settledBets.filter((b) => (b.pnl ?? 0) > 0).length,
    open: bets.length - settledBets.length,
    fees: round2(settledBets.reduce((a, b) => a + (b.fees ?? 0), 0)),
    funding: round2(settledBets.reduce((a, b) => a + (b.funding ?? 0), 0)),
  };
}

// ---- storage ----------------------------------------------------------------------------------------------

export const BETS_KEY = 'pcd.bets.v1';

export function isRates(r: unknown): r is CostRates {
  const x = r as CostRates;
  return !!x && [x.taker, x.maker, x.funding].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -0.01 && n <= 0.01);
}

function isBet(x: unknown): x is Bet {
  const b = x as Bet;
  return (
    !!b && typeof b.id === 'string' && typeof b.coin === 'string' && (b.side === 'high' || b.side === 'low') &&
    [b.target, b.amount, b.entry, b.qty, b.placedAt, b.dayOpen, b.dayClose, b.maxSince, b.minSince, b.checkedUntil]
      .every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    (b.status === 'open' || b.status === 'settled') &&
    (b.rates === undefined || isRates(b.rates)) &&
    (b.leverage === undefined || (Number.isInteger(b.leverage) && b.leverage >= 1 && b.leverage <= MAX_LEVERAGE &&
      [b.margin, b.liqPrice].every((n) => typeof n === 'number' && Number.isFinite(n))))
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

// ---- cost settings ----------------------------------------------------------------------------------------

export const COSTS_KEY = 'pcd.costs.v1';

/** Whether new bets get futures-style costs, and at which rates. On by default, at Binance's futures rates. */
export interface CostSettings {
  on: boolean;
  rates: CostRates;
}

export const DEFAULT_COSTS: CostSettings = { on: true, rates: FUTURES_RATES };

export function parseCostSettings(raw: string | null | undefined): CostSettings {
  try {
    const v = raw ? JSON.parse(raw) : null;
    if (v && typeof v.on === 'boolean' && isRates(v.rates)) return { on: v.on, rates: { taker: v.rates.taker, maker: v.rates.maker, funding: v.rates.funding } };
  } catch {
    // fall through
  }
  return DEFAULT_COSTS;
}

export function loadCostSettings(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): CostSettings {
  try {
    return parseCostSettings(storage?.getItem(COSTS_KEY));
  } catch {
    return DEFAULT_COSTS;
  }
}

export function saveCostSettings(c: CostSettings, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): boolean {
  try {
    storage?.setItem(COSTS_KEY, JSON.stringify(c));
    return true;
  } catch {
    return false;
  }
}

// ---- starting balance -------------------------------------------------------------------------------------

export const WALLET_KEY = 'pcd.wallet.v1';
export const DEFAULT_START = 1000;
export const MAX_START = 1_000_000_000;

/** The balance the wallet was (re)set to, and when. */
export interface WalletStart {
  start: number;
  since: number | null;
}

export const isValidStart = (n: number) => Number.isFinite(n) && n >= 0 && n <= MAX_START;

export function parseWalletStart(raw: string | null | undefined): WalletStart {
  try {
    const v = raw ? JSON.parse(raw) : null;
    if (v && typeof v.start === 'number' && isValidStart(v.start)) return { start: v.start, since: typeof v.since === 'number' ? v.since : null };
  } catch {
    // fall through
  }
  return { start: DEFAULT_START, since: null };
}

export function loadWalletStart(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): WalletStart {
  try {
    return parseWalletStart(storage?.getItem(WALLET_KEY));
  } catch {
    return { start: DEFAULT_START, since: null };
  }
}

export function saveWalletStart(w: WalletStart, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): boolean {
  try {
    storage?.setItem(WALLET_KEY, JSON.stringify(w));
    return true;
  } catch {
    return false;
  }
}

// ---- leverage choice ----------------------------------------------------------------------------------------

export const LEVERAGE_KEY = 'pcd.leverage.v1';

export function parseLeverage(raw: string | null | undefined): number {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 1 && n <= MAX_LEVERAGE ? n : DEFAULT_LEVERAGE;
}

export function loadLeverage(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): number {
  try {
    return parseLeverage(storage?.getItem(LEVERAGE_KEY));
  } catch {
    return DEFAULT_LEVERAGE;
  }
}

export function saveLeverage(n: number, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(LEVERAGE_KEY, String(n));
  } catch {
    // not saved; the choice still works for this session
  }
}
