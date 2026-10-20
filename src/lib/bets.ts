import type { Candle, CoinId } from './types';
import { numFormat } from './format';
import { DAY_MS } from './dates';

/**
 * A daily position ("bet"). In the UI side 'high' is **Buy** (long) and 'low' is **Sell** (short).
 *
 * - Buy: entry E = live price when placed. With a TP of +T, reaching E + T ends it at the TP (wins T per coin). With
 *   an SL of S, reaching E − S ends it at the SL. TP and SL are both optional. A position does NOT end at the day
 *   close: it stays open (paying funding) until a TP / SL / liquidation, or you close it at the current price.
 * - Sell: mirror image (TP at E − T, SL at E + S, result E − C).
 *
 * The amount is in coins (qty): 1 ETH on a Buy with TP +50 wins $50 at the TP; 0.5 ETH wins $25. `amount` keeps the $ value at entry.
 * One open Buy and one open Sell per coin at a time; after a bet ends you can place a new one.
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
 * Futures-style costs (when the bet was placed with `rates`): a Buy is a long and a Sell is a short.
 * - Fees: taker to open (market order); maker when the target fills (a resting limit take-profit); taker when it
 *   ends at the day close or you close it (market order). Each fee = price × qty × rate.
 * - Funding: at 00:00, 08:00 and 16:00 UTC while the bet is open, notional (entry × qty) × rate. With a positive
 *   rate, longs pay and shorts receive. A fixed rate: Binance's real one changes every period.
 * The result (`pnl`) is net of both, and decides Win/Lose. Bets placed before costs existed have no `rates`.
 */
export type BetSide = 'high' | 'low';
/**
 * target = take-profit reached, stop = stop-loss reached, close = day ended, manual = you closed it early,
 * liquidated = margin wiped out.
 */
export type BetEnd = 'target' | 'stop' | 'close' | 'manual' | 'liquidated';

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
  /** Optional take-profit (TP) distance in price units (> 0), e.g. 50: a Buy takes profit at entry + 50. */
  target?: number;
  /** Optional stop-loss (SL) distance (> 0), e.g. 20: a Buy stops out at entry − 20, a Sell at entry + 20. */
  sl?: number;
  /** Value of the position in USD at entry (qty × entry), for display. */
  amount: number;
  entry: number;
  qty: number;
  placedAt: number;
  /** The UTC day the bet belongs to (its candle open/close times). */
  dayOpen: number;
  dayClose: number;
  /** Day high/low at the moment of placing (or of the last TP/SL edit), to tell new extremes from old ones in live ticks. */
  dayHighAtEntry: number;
  dayLowAtEntry: number;
  /** Most extreme prices seen since placing or the last TP/SL edit (for hit checks). */
  maxSince: number;
  minSince: number;
  /** Start of the next one-minute candle still to check via REST. */
  checkedUntil: number;
  /**
   * pending = a limit order waiting for its price (margin reserved, not a position yet); open = a position;
   * settled = closed with a result; cancelled = a limit order cancelled by you or cancelled by you (no result). `expired` only appears on orders from before limit orders stopped expiring.
   */
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  /** 'limit' = opened by a limit order at `entry` (maker fee to open). Absent = a market order (taker). */
  type?: 'limit';
  /** When a limit order was placed (`placedAt` becomes the fill time once it fills). */
  orderedAt?: number;
  /** Why a limit order ended without a position. */
  cancelReason?: 'cancelled' | 'expired';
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

/** Take-profit price, or null when the position has no TP. */
export const targetPrice = (b: Pick<Bet, 'side' | 'entry' | 'target'>): number | null =>
  b.target ? (b.side === 'high' ? b.entry + b.target : b.entry - b.target) : null;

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
  const fees = b.qty * (b.entry * openRateOf(b, r) + price * (exit === 'maker' ? r.maker : r.taker));
  const periods = fundingCount(b.placedAt, at);
  const funding = periods ? periods * b.qty * b.entry * r.funding * (b.side === 'high' ? -1 : 1) : 0;
  return { gross, fees, funding, net: gross - fees + funding };
}

/** Fee rate to open: a limit order rests on the book until the price comes to it, so it's a maker fill; a market order is taker. */
export const openRateOf = (b: Pick<Bet, 'type'>, r: CostRates) => (b.type === 'limit' ? r.maker : r.taker);
export const openFeeOf = (b: Pick<Bet, 'qty' | 'entry' | 'rates' | 'type'>) => (b.rates ? b.qty * b.entry * openRateOf(b, b.rates) : 0);

/** Has a limit order's price been reached? A Buy fills when the price comes down to it, a Sell when it rises to it. */
const limitReached = (b: Pick<Bet, 'side' | 'entry'>, low: number, high: number) => (b.side === 'high' ? low <= b.entry : high >= b.entry);

/**
 * A limit order fills at `at`: it becomes an open position at its limit price. From here on it's checked like a
 * position placed at that moment: the extremes and the one-minute bookmark restart, and only later prices count
 * for TP / SL / liquidation (the same minute could have moved either way first).
 */
function fill(b: Bet, at: number, dayHigh: number, dayLow: number, seen: Pick<Candle, 'openTime'>): Bet {
  // An order can wait for days: from the fill on, the position's reference day is the day it filled on.
  const dayOpen = Math.floor(seen.openTime / DAY_MS) * DAY_MS;
  return {
    ...b,
    status: 'open',
    dayOpen: Math.max(b.dayOpen, dayOpen),
    dayClose: Math.max(b.dayClose, dayOpen + DAY_MS - 1),
    placedAt: at,
    dayHighAtEntry: dayHigh,
    dayLowAtEntry: dayLow,
    maxSince: b.entry,
    minSince: b.entry,
    checkedUntil: Math.max(b.checkedUntil, Math.floor(at / MIN) * MIN + MIN),
  };
}

/** A limit order that ends without filling: cancelled by you, or expired at the day close. No result, margin freed. */
function cancelled(b: Bet, at: number, why: 'cancelled' | 'expired'): Bet {
  return { ...b, status: 'cancelled', cancelReason: why, settledAt: at };
}

/** Cancel a waiting limit order. Call it only after checking the minutes up to now (it may have filled already). */
export function cancelOrder(b: Bet, now: number = Date.now()): Bet {
  return b.status === 'pending' ? cancelled(b, now, 'cancelled') : b;
}

/**
 * An open bet's result so far: the price move minus what has actually been charged (the opening fee, and funding
 * so far). The closing fee isn't included, because it's only charged when the bet closes.
 */
export function openResultAt(b: Bet, price: number, at: number): Costs {
  const c = costsAt(b, price, at);
  const fees = openFeeOf(b);
  return { gross: c.gross, fees, funding: c.funding, net: c.gross - fees + c.funding };
}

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

/** What placing an order would mean if its TP or SL is hit (the order ticket's preview). */
export interface HitInput {
  side: BetSide;
  entry: number;
  qty: number;
  leverage: number;
  /** Fee rate to open (taker for market, maker for limit), 0 without fees. */
  openRate: number;
  /** Fee rates, or null when fees are off. */
  rates: CostRates | null;
}

export interface HitPreview {
  /** Price the TP / SL sits at. */
  price: number;
  /** Price move × amount, before costs (+ for a TP, − for an SL). */
  gross: number;
  /** Opening fee + closing fee (≥ 0). */
  fees: number;
  /** gross − fees: what the wallet gets (before funding, which depends on how long it stays open). */
  net: number;
  /** Isolated margin this position locks: entry × amount ÷ leverage. */
  margin: number;
  /** net ÷ margin (e.g. 0.2 = +20% of the margin); null without margin. */
  roe: number | null;
}

/**
 * The result if a TP or SL `distance` away from the entry is hit, the same way settlement counts it: a TP fills as
 * maker at its price, an SL as taker (stop-market). Funding is left out (it depends on the time it stays open).
 */
export function hitPreview(o: HitInput, kind: 'tp' | 'sl', distance: number): HitPreview {
  const up = (o.side === 'high') === (kind === 'tp');
  const price = up ? o.entry + distance : o.entry - distance;
  const gross = o.qty * distance * (kind === 'tp' ? 1 : -1);
  const exitRate = o.rates ? (kind === 'tp' ? o.rates.maker : o.rates.taker) : 0;
  const fees = o.qty * (o.entry * o.openRate + price * exitRate);
  const margin = o.leverage > 0 ? (o.entry * o.qty) / o.leverage : 0;
  const net = gross - fees;
  return { price, gross, fees, net, margin, roe: margin > 0 ? net / margin : null };
}

/**
 * TP / SL entered in dollars: the price distance at which a TP nets +`usd`, or an SL nets −`usd`, after the opening
 * and closing fees (before funding), the same way settlement counts it. null when that's impossible: an SL loss no
 * bigger than the fees alone, or a non-positive amount.
 *
 * With q = amount, E = entry, x = exit fee rate, d = distance, and the exit price E ± d:
 *   TP: q·d − q·E·(open + x) ∓ q·d·x = usd    →  d = (usd/q + E·(open + x)) ÷ (1 ∓ x)
 *   SL: −q·d − q·E·(open + x) ∓ q·d·x = −usd  →  d = (usd/q − E·(open + x)) ÷ (1 ± x)
 * (upper sign when the exit is above the entry: a Buy's TP, a Sell's SL).
 */
export function distanceForNet(o: HitInput, kind: 'tp' | 'sl', usd: number): number | null {
  if (!(usd > 0) || !(o.qty > 0) || !(o.entry > 0)) return null;
  const x = o.rates ? (kind === 'tp' ? o.rates.maker : o.rates.taker) : 0;
  const exitUp = (o.side === 'high') === (kind === 'tp');
  const fx = exitUp ? x : -x; // exit fee per $1 of distance
  const fixed = o.entry * (o.openRate + x); // both fees per coin, at the entry price
  const d = kind === 'tp' ? (usd / o.qty + fixed) / (1 - fx) : (usd / o.qty - fixed) / (1 + fx);
  return d > 0 && Number.isFinite(d) ? d : null;
}

/** Fees to open and close at about the entry price: an SL in dollars must be bigger than this. */
export const roundTripFees = (o: Pick<HitInput, 'entry' | 'qty' | 'openRate' | 'rates'>, kind: 'tp' | 'sl') =>
  o.qty * o.entry * (o.openRate + (o.rates ? (kind === 'tp' ? o.rates.maker : o.rates.taker) : 0));

/** The order-ticket input for a position's stored TP / SL distance: what it nets in dollars (2 decimals). */
export function netForDistance(o: HitInput, kind: 'tp' | 'sl', distance: number): number {
  return Math.round(Math.abs(hitPreview(o, kind, distance).net) * 100) / 100;
}

/** A placed position's preview inputs (its own entry, amount, leverage and fee rates). */
export const hitInputOf = (b: Bet): HitInput => ({
  side: b.side, entry: b.entry, qty: b.qty, leverage: b.leverage ?? 1,
  openRate: b.rates ? openRateOf(b, b.rates) : 0, rates: b.rates ?? null,
});

/** Stop-loss price: a Buy stops out below the entry, a Sell above it. */
export const stopPrice = (b: Pick<Bet, 'side' | 'entry' | 'sl'>): number | null =>
  b.sl ? (b.side === 'high' ? b.entry - b.sl : b.entry + b.sl) : null;

/** Did prices between `low` and `high` reach the bet's stop-loss? */
function slHit(b: Bet, low: number, high: number): boolean {
  const sp = stopPrice(b);
  if (sp == null) return false;
  return b.side === 'high' ? low <= sp : high >= sp;
}

/**
 * Check a TP/SL pair for a position at `entry`, given the current price: the TP must still be ahead of the
 * price and the SL behind it, and the SL must trigger before the liquidation price. Returns an error or null.
 */
export function checkTpSl(side: BetSide, entry: number, target: number | undefined, sl: number | undefined, price: number, liqPrice?: number, priceLabel = 'the price now'): string | null {
  if (target !== undefined) {
    if (!(target > 0)) return 'Enter a TP above 0, or leave it empty for none.';
    const tp = side === 'high' ? entry + target : entry - target;
    if (side === 'low' && tp <= 0) return 'A Sell TP can’t be at or below $0.';
    if (side === 'high' ? tp <= price : tp >= price) return `TP ${fmtP(tp)} is already ${side === 'high' ? 'below' : 'above'} ${priceLabel} (${fmtP(price)}); it would close at once.`;
  }
  if (sl === undefined) return null;
  if (!(sl > 0)) return 'Enter an SL above 0, or leave it empty for none.';
  const sp = side === 'high' ? entry - sl : entry + sl;
  if (side === 'high' && sp <= 0) return 'A Buy SL can’t be at or below $0.';
  if (side === 'high' ? sp >= price : sp <= price) return `SL ${fmtP(sp)} is already ${side === 'high' ? 'above' : 'below'} ${priceLabel} (${fmtP(price)}); it would close at once.`;
  if (liqPrice && (side === 'high' ? sp <= liqPrice : sp >= liqPrice)) {
    return `SL ${fmtP(sp)} is past the liquidation price ${fmtP(liqPrice)}, so liquidation would hit first. Use a smaller SL or less leverage.`;
  }
  return null;
}

const fmtP = (v: number) => numFormat({ maximumFractionDigits: v >= 1 ? 2 : 8 }).format(v);

/** Did prices between `low` and `high` reach the bet's liquidation price? */
function liqHit(b: Bet, low: number, high: number): boolean {
  if (!b.liqPrice) return false;
  return b.side === 'high' ? low <= b.liqPrice : high >= b.liqPrice;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const usd = (v: number) => '$' + numFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

export interface NewBetInput {
  coin: CoinId;
  side: BetSide;
  /** Optional take-profit distance. */
  target?: number;
  /** Optional stop-loss distance. */
  sl?: number;
  /** Amount in coins, e.g. 1 for 1 ETH. */
  qty: number;
  /** Limit price: wait for the price to reach it (a Buy below the price now, a Sell above). Omit for a market order. */
  limit?: number;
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
  if (!(input.qty > 0)) return { error: `Enter an amount of ${input.coin} above 0.` };
  if (!live.live || now > live.closeTime) return { error: 'Today’s candle has closed; wait for the new day.' };

  // One OPEN bet (or waiting limit order) per coin and side at a time; once it ends you can bet again.
  const dup = existing.find((b) => b.coin === input.coin && b.side === input.side && (b.status === 'open' || b.status === 'pending'));
  if (dup) {
    const what = dup.status === 'pending' ? 'a waiting limit order' : 'an open position';
    return { error: `You already have ${what} to ${input.side === 'high' ? 'Buy' : 'Sell'} ${input.coin}. ${dup.status === 'pending' ? 'Cancel it' : 'Close it'} or wait for it to end.` };
  }
  const isLimit = input.limit !== undefined;
  if (isLimit) {
    const lp = input.limit!;
    if (!(lp > 0) || !Number.isFinite(lp)) return { error: 'Enter a limit price above 0.' };
    // A limit on the wrong side of the price would fill at once at the market price: that's a market order.
    if (input.side === 'high' ? lp >= live.close : lp <= live.close) {
      return { error: `A ${input.side === 'high' ? 'Buy' : 'Sell'} limit must be ${input.side === 'high' ? 'below' : 'above'} the price now (${fmtP(live.close)}); at ${fmtP(lp)} it would fill at once. Use Market for that.` };
    }
  }
  const entry = isLimit ? input.limit! : live.close;
  const L = input.leverage;
  if (L !== undefined && !(Number.isInteger(L) && L >= 1 && L <= MAX_LEVERAGE)) return { error: `Leverage must be 1× to ${MAX_LEVERAGE}×.` };
  const margin = L ? round2((input.qty * entry) / L) : undefined;
  const liq = L ? liquidationPrice(input.side, entry, L) : undefined;
  // TP / SL are measured from the entry (for a limit order, its price), and must be on the right side of it.
  const tpSlError = checkTpSl(input.side, entry, input.target, input.sl, entry, liq, isLimit ? 'the limit price' : 'the price now');
  if (tpSlError) return { error: tpSlError };
  if (margin !== undefined && input.available !== undefined) {
    // A waiting limit order reserves its margin and fee too, like Binance's open orders.
    const fee = input.rates ? input.qty * entry * (isLimit ? input.rates.maker : input.rates.taker) : 0;
    if (margin + fee > input.available + 1e-9) {
      return { error: `Not enough balance: needs ${usd(margin + fee)} (margin ${usd(margin)} + fee ${usd(fee)}), available ${usd(input.available)}. Lower the amount or raise the leverage.` };
    }
  }
  return {
    id: `${input.coin}-${input.side}-${live.openTime}-${now}${isLimit ? '-L' : ''}`,
    coin: input.coin,
    side: input.side,
    ...(input.target ? { target: input.target } : {}),
    ...(input.sl ? { sl: input.sl } : {}),
    amount: round2(input.qty * entry),
    entry,
    qty: input.qty,
    placedAt: now,
    dayOpen: live.openTime,
    dayClose: live.closeTime,
    dayHighAtEntry: live.high,
    dayLowAtEntry: live.low,
    // A limit order waits from the price now; a market order starts at its entry.
    maxSince: live.close,
    minSince: live.close,
    // The minute the bet was placed in also holds prices from before it, so checks start at the next minute.
    checkedUntil: Math.floor(now / MIN) * MIN + MIN,
    status: isLimit ? 'pending' : 'open',
    ...(isLimit ? { type: 'limit' as const, orderedAt: now } : {}),
    ...(input.rates ? { rates: { ...input.rates } } : {}),
    ...(L ? { leverage: L, margin, liqPrice: liq } : {}),
  };
}

/**
 * Apply a live tick of a coin's current daily candle. Positions and waiting orders don't end with the day: they run
 * until TP / SL / liquidation / a fill, or until you close or cancel them. On the day of reference (`dayOpen`) a new
 * day high (above the high at entry) means the price traded there after the bet, so it counts; an old high doesn't.
 * On a later day every price is newer than the bet, so the whole candle counts.
 */
export function applyTick(b: Bet, tick: Candle, now: number = Date.now()): Bet {
  if ((b.status !== 'open' && b.status !== 'pending') || tick.openTime < b.dayOpen) return b;
  const sameDay = tick.openTime === b.dayOpen;
  const maxSince = Math.max(b.maxSince, tick.close, !sameDay || tick.high > b.dayHighAtEntry ? tick.high : -Infinity);
  const minSince = Math.min(b.minSince, tick.close, !sameDay || tick.low < b.dayLowAtEntry ? tick.low : Infinity);
  const next = maxSince === b.maxSince && minSince === b.minSince ? b : { ...b, maxSince, minSince };
  if (b.status === 'pending') {
    // Waiting limit order: fills when the price reaches it; the next ticks then check it as a position.
    if (limitReached(b, minSince, maxSince)) return fill(next, now, tick.high, tick.low, tick);
    return next;
  }
  // The SL sits between the entry and the liquidation price, so it's reached first.
  if (slHit(b, minSince, maxSince)) return settle(next, stopPrice(b)!, now, 'stop');
  if (liqHit(b, minSince, maxSince)) return liquidate(next, now);
  const tp = targetPrice(b);
  if (tp != null && b.side === 'high' && maxSince >= tp) return settle(next, tp, now, 'target');
  if (tp != null && b.side === 'low' && minSince <= tp) return settle(next, tp, now, 'target');
  return next;
}

/**
 * Apply one-minute candles (oldest first) fetched from `checkedUntil` onwards. Settles at the SL, liquidation or TP
 * on the first minute that reaches it; otherwise the position stays open (it doesn't end at the day close).
 */
export function applyMinutes(b: Bet, minutes: Candle[], now: number = Date.now()): Bet {
  if (b.status === 'pending') return applyMinutesPending(b, minutes, now);
  if (b.status !== 'open') return b;
  const tp = targetPrice(b);
  let cur = b;
  for (const m of minutes) {
    if (m.openTime < cur.checkedUntil) continue;
    const maxSince = Math.max(cur.maxSince, m.high);
    const minSince = Math.min(cur.minSince, m.low);
    cur = { ...cur, maxSince, minSince };
    // Several levels in one minute: the order is unknown, so the worse case wins (SL, then liquidation, then TP).
    if (slHit(b, m.low, m.high)) return settle(cur, stopPrice(b)!, m.openTime, 'stop');
    if (liqHit(b, m.low, m.high)) return liquidate(cur, m.openTime);
    if (tp != null && b.side === 'high' && m.high >= tp) return settle(cur, tp, m.openTime, 'target');
    if (tp != null && b.side === 'low' && m.low <= tp) return settle(cur, tp, m.openTime, 'target');
    // Only finished minutes move the bookmark; the forming one is re-checked next time.
    if (m.closeTime < now) {
      cur = { ...cur, checkedUntil: m.closeTime + 1 };
    }
  }
  return cur;
}

/**
 * A waiting limit order over one-minute candles: fills on the first minute that reaches its price (then the later
 * minutes are checked as a position). It waits until filled or cancelled; it doesn't expire at the day close.
 */
function applyMinutesPending(b: Bet, minutes: Candle[], now: number): Bet {
  let cur = b;
  for (let k = 0; k < minutes.length; k++) {
    const m = minutes[k];
    if (m.openTime < cur.checkedUntil) continue;
    if (limitReached(b, m.low, m.high)) {
      // The day's high / low at the fill: everything seen so far, so live ticks only count newer extremes.
      const filled = fill(cur, m.openTime, Math.max(cur.dayHighAtEntry, cur.maxSince, m.high), Math.min(cur.dayLowAtEntry, cur.minSince, m.low), m);
      return applyMinutes({ ...filled, checkedUntil: m.closeTime + 1 }, minutes.slice(k + 1), now);
    }
    cur = { ...cur, maxSince: Math.max(cur.maxSince, m.high), minSince: Math.min(cur.minSince, m.low) };
    if (m.closeTime < now) cur = { ...cur, checkedUntil: m.closeTime + 1 };
  }
  return cur;
}

/**
 * Change the TP and SL of an open bet, like editing a position's TP/SL on Binance. `live` is the coin's live daily
 * candle. Call it only after checking the minutes up to now with `applyMinutes`. From now on only new prices count:
 * the extremes and the one-minute bookmark restart from this moment.
 */
export function editTpSl(b: Bet, target: number | undefined, sl: number | undefined, live: Candle, now: number = Date.now()): Bet | { error: string } {
  if (b.status !== 'open' && b.status !== 'pending') return { error: 'This position has already closed.' };
  if (!live.live) return { error: 'Waiting for the live price…' };
  // A waiting order's levels only need to be on the right side of its limit price (nothing has traded yet).
  const err = b.status === 'pending'
    ? checkTpSl(b.side, b.entry, target, sl, b.entry, b.liqPrice, 'the limit price')
    : checkTpSl(b.side, b.entry, target, sl, live.close, b.liqPrice);
  if (err) return { error: err };
  const { sl: _oldSl, target: _oldTp, ...rest } = b;
  if (b.status === 'pending') return { ...rest, ...(target ? { target } : {}), ...(sl ? { sl } : {}) };
  return {
    ...rest,
    ...(target ? { target } : {}),
    ...(sl ? { sl } : {}),
    // The reference day becomes today's, so only prices after this edit count (see applyTick).
    dayOpen: live.openTime,
    dayClose: live.closeTime,
    dayHighAtEntry: live.high,
    dayLowAtEntry: live.low,
    maxSince: live.close,
    minSince: live.close,
    checkedUntil: Math.max(b.checkedUntil, Math.floor(now / MIN) * MIN + MIN),
  };
}

/**
 * Close an open bet yourself at `price` (the current market price). Call it only after checking the minutes up to
 * now with `applyMinutes`, so a target that was already reached wins at the target instead.
 */
export function closeBet(b: Bet, price: number, now: number = Date.now()): Bet {
  if (b.status !== 'open') return b;
  return settle(b, price, now, 'manual');
}

/** The live price to value an open position at: its coin's live candle (today's, or a later day than the entry's). */
export function livePriceOf(b: Pick<Bet, 'coin' | 'dayOpen'>, liveByCoin: Record<string, LivePrice>): number | null {
  const lp = liveByCoin[b.coin];
  return lp && lp.candle.openTime >= b.dayOpen ? lp.candle.close : null;
}

export interface OpenTotals {
  /**
   * Sum of the open positions' "≈ total if closed now" (price move − fee open − fee close at taker ± funding so far),
   * each rounded to the cent first: exactly the sum of the Total column in My Positions.
   */
  unrealized: number;
  /** Open positions valued / still waiting for a live price (their total isn't in `unrealized` yet). */
  priced: number;
  unpriced: number;
}

/** What the open positions would add to the wallet if all were closed now. Waiting limit orders add nothing. */
export function openTotals(bets: Bet[], priceOf: (b: Bet) => number | null, now: number = Date.now()): OpenTotals {
  let unrealized = 0;
  let priced = 0;
  let unpriced = 0;
  for (const b of bets) {
    if (b.status !== 'open') continue;
    const p = priceOf(b);
    if (p == null) { unpriced++; continue; }
    unrealized += round2(costsAt(b, p, now).net);
    priced++;
  }
  return { unrealized: round2(unrealized), priced, unpriced };
}

export interface WalletSummary {
  /** Starting balance + the sum of settled results. */
  balance: number;
  /** Sum of settled results (net). */
  pnl: number;
  settled: number;
  wins: number; // settled with pnl > 0
  open: number;
  /** Limit orders waiting for their price. */
  pending: number;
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
  // Open positions and waiting limit orders both hold their margin and opening fee.
  const inUse = round2(bets.filter((b) => b.status === 'open' || b.status === 'pending').reduce((a, b) => a + (b.margin ?? 0) + openFeeOf(b), 0));
  return {
    inUse,
    available: round2(start + pnl - inUse),
    balance: round2(start + pnl),
    pnl,
    settled: settledBets.length,
    wins: settledBets.filter((b) => (b.pnl ?? 0) > 0).length,
    open: bets.filter((b) => b.status === 'open').length,
    pending: bets.filter((b) => b.status === 'pending').length,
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
    [b.amount, b.entry, b.qty, b.placedAt, b.dayOpen, b.dayClose, b.maxSince, b.minSince, b.checkedUntil]
      .every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    (b.status === 'open' || b.status === 'settled' || b.status === 'pending' || b.status === 'cancelled') &&
    (b.type === undefined || b.type === 'limit') &&
    (b.rates === undefined || isRates(b.rates)) &&
    (b.target === undefined || (typeof b.target === 'number' && Number.isFinite(b.target) && b.target > 0)) &&
    (b.sl === undefined || (typeof b.sl === 'number' && Number.isFinite(b.sl) && b.sl > 0)) &&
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
