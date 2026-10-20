import { describe, expect, it } from 'vitest';
import { applyMinutes, applyTick, cancelOrder, closeBet, livePriceOf, distanceForNet, hitInputOf, hitPreview, netForDistance, roundTripFees, openTotals, costsAt, editTpSl, stopPrice, targetPrice, createBet, DEFAULT_COSTS, fundingCount, FUTURES_RATES, parseBets, liquidationPrice, openResultAt, parseCostSettings, parseLeverage, parseWalletStart, pnlAt, summarize, type Bet } from './bets';
import type { Candle } from './types';

const MIN = 60_000;
const DAY = 86_400_000;
const dayOpen = Date.UTC(2026, 9, 4);

/** Synthetic candles (not market data). */
function liveCandle(close: number, high = close, low = close, live = true): Candle {
  return { openTime: dayOpen, closeTime: dayOpen + DAY - 1, year: 2026, month: 10, day: 4, open: 2000, high, low, close, volume: 1, live };
}
function minute(t: number, high: number, low: number, close: number): Candle {
  return { openTime: t, closeTime: t + MIN - 1, year: 2026, month: 10, day: 4, open: close, high, low, close, volume: 1, live: false };
}

const placedAt = dayOpen + 10 * 3_600_000 + 30_000; // 10:00:30 UTC
function place(side: 'high' | 'low', target: number, qty = 1, live = liveCandle(2015, 2015, 1990)): Bet {
  const b = createBet({ coin: 'ETH', side, target, qty, live, now: placedAt }, []);
  if ('error' in b) throw new Error(b.error);
  return b;
}

describe('the user’s example: ETH open 2000, now 2015, High +50', () => {
  it('wins the target as soon as 2065 trades', () => {
    const b = place('high', 50);
    expect(b.qty).toBe(1);
    expect(b.amount).toBe(2015); // 1 ETH worth $2,015 at entry
    const out = applyMinutes(b, [minute(placedAt + 30_000, 2040, 2010, 2030), minute(placedAt + 90_000, 2066, 2030, 2050)], dayOpen + DAY);
    expect(out).toMatchObject({ status: 'settled', reason: 'target', exitPrice: 2065, pnl: 50 });
  });

  it('does NOT settle at the day close: it stays open when the target is never reached', () => {
    const b = place('high', 50);
    const mins = [minute(placedAt + 30_000, 2050, 2000, 2010)];
    for (let t = placedAt + 90_000; t < dayOpen + DAY; t += MIN) mins.push(minute(Math.floor(t / MIN) * MIN, 2020, 1980, 1985));
    const out = applyMinutes(b, mins, dayOpen + DAY + 5 * MIN);
    expect(out.status).toBe('open');
    expect(out.pnl).toBeUndefined();
    expect(out.checkedUntil).toBeGreaterThan(dayOpen + DAY - 2 * MIN); // the minutes up to the day close were checked
  });

  it('keeps running into the next day and wins the target there (minutes after the day close count)', () => {
    const b = place('high', 50);
    const day1 = [minute(placedAt + 30_000, 2050, 2000, 2010)];
    for (let t = placedAt + 90_000; t < dayOpen + DAY; t += MIN) day1.push(minute(Math.floor(t / MIN) * MIN, 2020, 1980, 1985));
    const held = applyMinutes(b, day1, dayOpen + DAY + MIN);
    const out = applyMinutes(held, [minute(dayOpen + DAY + 2 * MIN, 2070, 2000, 2060)], dayOpen + DAY + 5 * MIN);
    expect(out).toMatchObject({ status: 'settled', reason: 'target', exitPrice: 2065, pnl: 50 });
  });

  it('stays open (and keeps its place) while the day is still running', () => {
    const b = place('high', 50);
    const now = placedAt + 5 * MIN;
    const out = applyMinutes(b, [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2030, 2010, 2020)], now);
    expect(out.status).toBe('open');
    expect(out.maxSince).toBe(2030);
    expect(out.checkedUntil).toBeGreaterThan(b.checkedUntil);
  });
});

describe('amount in coins', () => {
  it('scales results by the number of coins', () => {
    const half = place('high', 50, 0.5);
    const out = applyMinutes(half, [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2070, 2010, 2060)], placedAt + 3 * MIN);
    expect(out.pnl).toBe(25);
    expect(half.amount).toBe(1007.5);
  });
});

describe('Low bets mirror High', () => {
  it('wins when the price falls to the target', () => {
    const b = place('low', 40);
    const out = applyMinutes(b, [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2016, 1974, 1980)], placedAt + 3 * MIN);
    expect(out).toMatchObject({ reason: 'target', exitPrice: 1975, pnl: 40 });
  });
  it('settles at the close otherwise: close 2030 → −15', () => {
    const b = place('low', 40);
    expect(pnlAt(b, 2030)).toBeCloseTo(-15);
  });
});

describe('fairness of hit detection', () => {
  it('ignores the minute the bet was placed in (it holds earlier prices)', () => {
    const b = place('high', 10);
    const placingMinute = Math.floor(placedAt / MIN) * MIN;
    const out = applyMinutes(b, [minute(placingMinute, 2030, 2000, 2015)], placedAt + 20_000);
    expect(out.status).toBe('open');
  });

  it('live ticks: an old day high does not count, a new one does', () => {
    // Day high was already 2070 before the bet at 2015.
    const b = place('high', 50, 1, liveCandle(2015, 2070, 1990));
    expect(applyTick(b, liveCandle(2030, 2070, 1990), placedAt + 5_000).status).toBe('open');
    const out = applyTick(b, liveCandle(2060, 2071, 1990), placedAt + 9_000);
    expect(out).toMatchObject({ status: 'settled', reason: 'target', pnl: 50 });
  });

  it('a closing tick does not settle it: the position carries on', () => {
    const b = place('high', 50);
    expect(applyTick(b, liveCandle(1990, 2030, 1980, false)).status).toBe('open');
  });

  it('ticks of a later day count in full (all of that day is newer than the bet) and can hit the SL there', () => {
    const b = createBet({ coin: 'ETH', side: 'high', sl: 30, qty: 1, live: liveCandle(2015, 2015, 1990), now: placedAt }, []);
    if ('error' in b) throw new Error(b.error);
    const next = { ...liveCandle(2000, 2010, 1990), openTime: dayOpen + DAY, closeTime: dayOpen + 2 * DAY - 1, day: 5 };
    // The day-1 low at entry was 1990, so on day 1 a low of 1990 is old; on day 2 it's a new price. SL = 2015 − 30 = 1985.
    expect(applyTick(b, next, dayOpen + DAY + MIN).status).toBe('open');
    expect(applyTick(b, { ...next, low: 1984 }, dayOpen + DAY + MIN)).toMatchObject({ status: 'settled', reason: 'stop', exitPrice: 1985 });
    // A tick of an earlier day is ignored.
    expect(applyTick(b, { ...next, openTime: dayOpen - DAY, low: 1000 }, placedAt)).toBe(b);
  });

  it('values an open position with the coin’s live candle of a later day too', () => {
    const b = place('high', 50);
    const later = liveCandle(2040);
    expect(livePriceOf(b, { ETH: { candle: later, fresh: true } })).toBe(2040);
    expect(livePriceOf(b, { ETH: { candle: { ...later, openTime: dayOpen + DAY }, fresh: true } })).toBe(2040);
    expect(livePriceOf(b, { ETH: { candle: { ...later, openTime: dayOpen - DAY }, fresh: true } })).toBeNull();
  });
});

describe('rules and wallet', () => {
  it('allows one OPEN High and one open Low per coin; a new one once the previous ends', () => {
    const first = place('high', 50);
    const again = { coin: 'ETH', side: 'high' as const, target: 20, qty: 0.05, live: liveCandle(2015), now: placedAt + 60_000 };
    expect(createBet(again, [first])).toHaveProperty('error');
    expect(createBet({ ...again, side: 'low' }, [first])).not.toHaveProperty('error');
    expect(createBet({ ...again, coin: 'BTC' }, [first])).not.toHaveProperty('error');
    // Closed by you (or target hit): the High slot is free again, the same day.
    const closed = { ...first, status: 'settled' as const, reason: 'manual' as const, pnl: 3 };
    expect(createBet(again, [closed])).not.toHaveProperty('error');
    // An open bet from an earlier day still blocks: positions no longer end at the day close.
    const older = { ...first, dayOpen: first.dayOpen - DAY, dayClose: first.dayClose - DAY };
    expect(createBet(again, [older])).toHaveProperty('error');
  });

  it('rejects bad input and closed days', () => {
    const ok = { coin: 'ETH', side: 'high' as const, target: 10, qty: 0.05, live: liveCandle(2015), now: placedAt };
    expect(createBet({ ...ok, target: 0 }, [])).toHaveProperty('error');
    expect(createBet({ ...ok, qty: -5 }, [])).toHaveProperty('error');
    expect(createBet({ ...ok, live: liveCandle(2015, 2015, 2015, false) }, [])).toHaveProperty('error');
  });

  it('sums settled results into the wallet (starts at $0, may go negative)', () => {
    const won = { ...place('high', 50), status: 'settled' as const, pnl: 50 };
    const lost = { ...place('low', 40), status: 'settled' as const, pnl: -80 };
    const open = place('high', 10);
    expect(summarize([])).toMatchObject({ balance: 0 });
    expect(summarize([won, lost, open])).toMatchObject({ balance: -30, pnl: -30, settled: 2, wins: 1, open: 1, fees: 0, funding: 0 });
  });

  it('reads back only valid bets from storage', () => {
    const b = place('high', 50);
    expect(parseBets(JSON.stringify([b, { id: 'x' }, 5]))).toEqual([b]);
    expect(parseBets('not json')).toEqual([]);
  });
});

describe('betStatus', () => {
  it('is Betting while open, then Win / Lose by the money result', async () => {
    const { betStatus } = await import('./betStatus');
    const open = place('high', 50);
    expect(betStatus(open)).toBe('betting');
    expect(betStatus({ ...open, status: 'settled', pnl: 50, reason: 'target' })).toBe('win');
    // Target not reached, but it closed above the entry: still a win.
    expect(betStatus({ ...open, status: 'settled', pnl: 12, reason: 'close' })).toBe('win');
    expect(betStatus({ ...open, status: 'settled', pnl: -30, reason: 'close' })).toBe('lose');
    expect(betStatus({ ...open, status: 'settled', pnl: 0, reason: 'close' })).toBe('even');
  });
});

describe('closing early', () => {
  it('settles at the given price as "manual"', async () => {
    const { closeBet } = await import('./bets');
    const b = place('high', 50, 1);
    expect(closeBet(b, 2030, placedAt + 60_000)).toMatchObject({ status: 'settled', reason: 'manual', exitPrice: 2030, pnl: 15 });
    expect(closeBet(place('low', 40, 2), 2020, placedAt + 60_000).pnl).toBe(-10);
  });

  it('a target reached before the close still wins at the target', async () => {
    const { closeBet } = await import('./bets');
    const b = place('high', 50, 1);
    const caught = applyMinutes(b, [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2070, 2010, 2040)], placedAt + 3 * MIN);
    expect(closeBet(caught, 2040)).toMatchObject({ reason: 'target', pnl: 50 });
  });
});

describe('futures-style costs', () => {
  const R = { taker: 0.0005, maker: 0.0002, funding: 0.0001 };
  function placeR(side: 'high' | 'low', target: number, qty = 1): Bet {
    const b = createBet({ coin: 'ETH', side, target, qty, live: liveCandle(2015, 2015, 1990), now: placedAt, rates: R }, []);
    if ('error' in b) throw new Error(b.error);
    return b;
  }
  const fullDay = (close: number, high: number, low: number) => {
    const mins: Candle[] = [];
    for (let t = Math.floor(placedAt / MIN) * MIN + MIN; t < dayOpen + DAY; t += MIN) mins.push(minute(t, high, low, close));
    return mins;
  };

  it('target hit: taker to open, maker on the target fill, no funding before 16:00', () => {
    const out = applyMinutes(placeR('high', 50), [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2066, 2010, 2050)], placedAt + 3 * MIN);
    // fees = 2015 × 0.05% + 2065 × 0.02% = 1.0075 + 0.413
    expect(out).toMatchObject({ reason: 'target', gross: 50, fees: 1.42, funding: 0, pnl: 48.58 });
  });

  const closeAtEnd = (b: Bet, mins: Candle[], price: number) => closeBet(applyMinutes(b, mins, dayOpen + DAY - 5 * MIN), price, dayOpen + DAY - 1);

  it('closed by you at the end of the day on a long: taker both ways and one funding payment (16:00 UTC)', () => {
    const out = closeAtEnd(placeR('high', 50), fullDay(1985, 2020, 1980), 1985);
    // fees = (2015 + 1985) × 0.05% = 2; funding = −2015 × 0.01%
    expect(out).toMatchObject({ reason: 'manual', gross: -30, fees: 2, funding: -0.2, pnl: -32.2 });
  });

  it('a short receives funding when the rate is positive', () => {
    const out = closeAtEnd(placeR('low', 50), fullDay(2030, 2035, 2000), 2030);
    expect(out).toMatchObject({ reason: 'manual', gross: -15, fees: 2.02, funding: 0.2, pnl: -16.82 });
  });

  it('funding keeps accruing across days: a long held 3 days pays 9 times', () => {
    // 10:00:30 on day 1 → 10:00:30 on day 4: 16:00 on day 1, 00/08/16 on days 2 and 3, 00/08 on day 4.
    expect(fundingCount(placedAt, placedAt + 3 * DAY)).toBe(9);
    const out = closeBet(placeR('high', 50), 2015, placedAt + 3 * DAY);
    expect(out.funding).toBeCloseTo(-9 * 2015 * 0.0001, 2); // settled amounts are rounded to cents
  });

  it('a tiny target can win on price and still lose after fees', () => {
    const out = applyMinutes(placeR('high', 1), [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2017, 2010, 2016)], placedAt + 3 * MIN);
    expect(out.gross).toBe(1);
    expect(out.pnl).toBe(-0.41);
  });

  it('bets placed without rates keep the old result and no breakdown', () => {
    const out = applyMinutes(place('high', 50), [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2066, 2010, 2050)], placedAt + 3 * MIN);
    expect(out.pnl).toBe(50);
    expect(out.fees).toBeUndefined();
    expect(costsAt(place('high', 50), 2030, placedAt + DAY / 2)).toEqual({ gross: 15, fees: 0, funding: 0, net: 15 });
  });

  it('live "if closed now" uses a taker exit and funding so far', () => {
    const b = placeR('high', 50);
    const c = costsAt(b, 2030, dayOpen + 17 * 3_600_000);
    expect(c.gross).toBe(15);
    expect(c.fees).toBeCloseTo(2015 * 0.0005 + 2030 * 0.0005, 10);
    expect(c.funding).toBeCloseTo(-0.2015, 10);
  });

  it('counts funding times at 00:00, 08:00 and 16:00 UTC in (from, to]', () => {
    expect(fundingCount(dayOpen, dayOpen + DAY - 1)).toBe(2);
    expect(fundingCount(dayOpen - 1, dayOpen)).toBe(1);
    expect(fundingCount(dayOpen + 1, dayOpen + 8 * 3_600_000 - 1)).toBe(0);
    expect(fundingCount(5, 5)).toBe(0);
  });

  it('summarizes fees and funding across settled bets', () => {
    const a = closeAtEnd(placeR('high', 50), fullDay(1985, 2020, 1980), 1985);
    expect(summarize([a, placeR('low', 10)])).toMatchObject({ balance: -32.2, fees: 2, funding: -0.2, open: 1 });
  });

  it('keeps rates through storage and drops bad ones', () => {
    const b = placeR('high', 50);
    expect(parseBets(JSON.stringify([b]))[0].rates).toEqual(R);
    expect(parseBets(JSON.stringify([{ ...b, rates: { taker: 'x' } }]))).toEqual([]);
  });

  it('cost settings default to Binance futures rates, on', () => {
    expect(parseCostSettings(null)).toEqual({ on: true, rates: FUTURES_RATES });
    expect(parseCostSettings('{"on":false,"rates":{"taker":0.001,"maker":0.001,"funding":0}}')).toEqual({ on: false, rates: { taker: 0.001, maker: 0.001, funding: 0 } });
    expect(parseCostSettings('{"on":true,"rates":{"taker":5}}')).toEqual(DEFAULT_COSTS);
    expect(parseCostSettings('not json')).toEqual(DEFAULT_COSTS);
  });
});

describe('starting balance', () => {
  it('adds settled results to the starting balance', () => {
    const won = applyMinutes(place('high', 50), [minute(Math.floor(placedAt / MIN) * MIN + MIN, 2066, 2010, 2050)], placedAt + 3 * MIN);
    expect(summarize([won], 1000)).toMatchObject({ balance: 1050, pnl: 50 });
    expect(summarize([], 1000)).toMatchObject({ balance: 1000, pnl: 0 });
  });

  it('defaults to $1,000 and rejects bad saved values', () => {
    expect(parseWalletStart(null)).toEqual({ start: 1000, since: null });
    expect(parseWalletStart('{"start":250,"since":5}')).toEqual({ start: 250, since: 5 });
    expect(parseWalletStart('{"start":-5}')).toEqual({ start: 1000, since: null });
    expect(parseWalletStart('{oops')).toEqual({ start: 1000, since: null });
  });
});

describe('leverage (isolated margin)', () => {
  const R = { taker: 0.0005, maker: 0.0002, funding: 0.0001 };
  const lev = (side: 'high' | 'low', target: number, qty: number, leverage: number, available = 1000) =>
    createBet({ coin: 'ETH', side, target, qty, live: liveCandle(2015, 2015, 1990), now: placedAt, rates: R, leverage, available }, []);
  const ok = (b: ReturnType<typeof lev>) => { if ('error' in b) throw new Error(b.error); return b; };
  const next = Math.floor(placedAt / MIN) * MIN + MIN;

  it('uses Binance’s isolated liquidation formula with one MMR', () => {
    expect(liquidationPrice('high', 2000, 10)).toBeCloseTo((2000 * 0.9) / 0.995, 8);
    expect(liquidationPrice('low', 2000, 10)).toBeCloseTo((2000 * 1.1) / 1.005, 8);
    expect(liquidationPrice('high', 2000, 1)).toBe(0);
  });

  it('locks margin = position ÷ leverage and checks it (plus the fee) against the balance', () => {
    const b = ok(lev('high', 50, 1, 10));
    expect(b).toMatchObject({ leverage: 10, margin: 201.5 });
    expect(b.liqPrice).toBeCloseTo((2015 * 0.9) / 0.995, 8);
    const tooBig = lev('high', 50, 1, 2, 1000); // margin 1,007.50 > 1,000
    expect('error' in tooBig && tooBig.error).toMatch(/Not enough balance: needs \$1,008\.51/);
    expect(lev('high', 50, 1, 7, 50)).toHaveProperty('error');
    expect(lev('high', 50, 1, 0)).toHaveProperty('error');
    expect(lev('high', 50, 1, 2.5)).toHaveProperty('error');
  });

  it('available = start + results − margin and opening fees of open bets', () => {
    const b = ok(lev('high', 50, 1, 10));
    expect(summarize([b], 1000)).toMatchObject({ balance: 1000, inUse: 202.51, available: 797.49 });
  });

  it('liquidates a long when the price reaches the liquidation price: the margin and opening fee are lost', () => {
    const out = applyMinutes(ok(lev('high', 50, 1, 10)), [minute(next, 2020, 1800, 1810)], placedAt + 3 * MIN);
    expect(out).toMatchObject({ status: 'settled', reason: 'liquidated', gross: -201.5, fees: 1.01, funding: 0, pnl: -202.51 });
    expect(out.exitPrice).toBeCloseTo(1822.61, 2);
  });

  it('liquidates a short on the way up, and stays open when the price stays inside', () => {
    const s = ok(lev('low', 50, 1, 20));
    expect(applyMinutes(s, [minute(next, 2080, 2010, 2050)], placedAt + 3 * MIN).status).toBe('open'); // liq ≈ 2,105.2
    const out = applyMinutes(s, [minute(next, 2120, 2010, 2100)], placedAt + 3 * MIN);
    expect(out).toMatchObject({ reason: 'liquidated', gross: -100.75, fees: 1.01, pnl: -101.76 });
  });

  it('a minute touching both the target and the liquidation price counts as liquidated', () => {
    const b = ok(lev('high', 5, 1, 100)); // liq ≈ 2,004.92, target 2,020
    expect(applyMinutes(b, [minute(next, 2030, 2000, 2010)], placedAt + 3 * MIN).reason).toBe('liquidated');
  });

  it('live ticks liquidate on a new day low below the liquidation price', () => {
    const b = ok(lev('high', 50, 1, 50)); // liq ≈ 1,985.3; day low at entry 1,990
    expect(applyTick(b, liveCandle(1995, 2015, 1990), placedAt + MIN).status).toBe('open');
    expect(applyTick(b, liveCandle(1990, 2015, 1984), placedAt + MIN).reason).toBe('liquidated');
  });

  it('remembers the leverage choice and validates stored bets', () => {
    expect(parseLeverage(null)).toBe(10);
    expect(parseLeverage('25')).toBe(25);
    expect(parseLeverage('500')).toBe(10);
    const b = ok(lev('high', 50, 1, 10));
    expect(parseBets(JSON.stringify([b]))).toHaveLength(1);
    expect(parseBets(JSON.stringify([{ ...b, leverage: 1000 }]))).toEqual([]);
  });
});

describe('open result so far', () => {
  it('counts the opening fee and funding, not the closing fee', () => {
    const b = createBet({ coin: 'ETH', side: 'high', target: 30, qty: 1, live: liveCandle(2703.07, 2710, 2690), now: placedAt, rates: FUTURES_RATES }, []);
    if ('error' in b) throw new Error(b.error);
    const c = openResultAt(b, 2703.08, placedAt + MIN);
    expect(c.gross).toBeCloseTo(0.01, 8);
    expect(c.fees).toBeCloseTo(2703.07 * 0.0005, 8);
    expect(c.net).toBeCloseTo(0.01 - 2703.07 * 0.0005, 8); // ≈ −1.34, not −2.69
    expect(costsAt(b, 2703.08, placedAt + MIN).net).toBeCloseTo(c.net - 2703.08 * 0.0005, 8); // closing now
  });
});

describe('stop-loss (SL) and editing TP/SL', () => {
  const R = { taker: 0.0005, maker: 0.0002, funding: 0.0001 };
  const mk = (side: 'high' | 'low', target: number, sl?: number, leverage?: number) =>
    createBet({ coin: 'ETH', side, target, sl, qty: 1, live: liveCandle(2015, 2015, 1990), now: placedAt, rates: R, leverage, available: 1e6 }, []);
  const ok = (b: ReturnType<typeof mk>) => { if ('error' in b) throw new Error(b.error); return b; };
  const next = Math.floor(placedAt / MIN) * MIN + MIN;

  it('stops a High at entry − SL, with a taker exit fee', () => {
    const b = ok(mk('high', 50, 20));
    expect(stopPrice(b)).toBe(1995);
    const out = applyMinutes(b, [minute(next, 2010, 1990, 1992)], placedAt + 3 * MIN);
    // fees = 2015 × 0.05% + 1995 × 0.05% = 2.005
    expect(out).toMatchObject({ reason: 'stop', exitPrice: 1995, gross: -20, fees: 2.01, pnl: -22 }); // −22.005 rounds to −22.00
  });

  it('stops a Low at entry + SL; live ticks count only new extremes', () => {
    const b = ok(mk('low', 50, 10));
    expect(applyTick(b, liveCandle(2020, 2015, 1990), placedAt + MIN).status).toBe('open');
    expect(applyTick(b, liveCandle(2026, 2026, 1990), placedAt + MIN)).toMatchObject({ reason: 'stop', exitPrice: 2025 });
  });

  it('a minute touching both TP and SL counts as the SL (worse case)', () => {
    const b = ok(mk('high', 10, 10));
    expect(applyMinutes(b, [minute(next, 2030, 2000, 2010)], placedAt + 3 * MIN).reason).toBe('stop');
  });

  it('rejects an SL past the liquidation price, or on the wrong side', () => {
    expect(mk('high', 50, 300, 10)).toHaveProperty('error', expect.stringMatching(/liquidation/)); // liq ≈ 1,822.6
    expect(ok(mk('high', 50, 150, 10)).sl).toBe(150);
    expect(mk('high', 50, 0)).toHaveProperty('error');
    expect(mk('high', 50, 3000)).toHaveProperty('error');
  });

  it('edits TP/SL from the current price on, without counting older extremes', () => {
    let b = ok(mk('high', 50));
    b = applyTick(b, liveCandle(2040, 2045, 1990), placedAt + MIN); // went up to 2,045, back to 2,040
    const live = liveCandle(2030, 2045, 1990);
    // TP +20 → 2,035: below the price now? No, 2,035 > 2,030, allowed; the old 2,045 high must not trigger it.
    const e = editTpSl(b, 20, 15, live, placedAt + 2 * MIN);
    if ('error' in e) throw new Error(e.error);
    expect(e).toMatchObject({ target: 20, sl: 15, maxSince: 2030, dayHighAtEntry: 2045 });
    expect(applyTick(e, liveCandle(2031, 2045, 1990), placedAt + 3 * MIN).status).toBe('open');
    expect(applyTick(e, liveCandle(2036, 2045, 1990), placedAt + 3 * MIN).reason).toBe('target');
    // Removing the SL
    const noSl = editTpSl(e, 20, undefined, live, placedAt + 2 * MIN);
    expect('error' in noSl ? noSl.error : noSl.sl).toBeUndefined();
  });

  it('refuses levels the price has already passed', () => {
    const b = ok(mk('high', 50, 20));
    expect(editTpSl(b, 10, 20, liveCandle(2030, 2030, 1990), placedAt + MIN)).toHaveProperty('error', expect.stringMatching(/TP/)); // TP 2,025 < 2,030
    expect(editTpSl(b, 50, 5, liveCandle(2005, 2015, 1990), placedAt + MIN)).toHaveProperty('error', expect.stringMatching(/SL/)); // SL 2,010 > 2,005
    expect(editTpSl({ ...b, status: 'settled' }, 50, 20, liveCandle(2015), placedAt + MIN)).toHaveProperty('error');
  });

  it('keeps the SL through storage and drops a bad one', () => {
    const b = ok(mk('high', 50, 20));
    expect(parseBets(JSON.stringify([b]))[0].sl).toBe(20);
    expect(parseBets(JSON.stringify([{ ...b, sl: -1 }]))).toEqual([]);
  });
});

describe('TP and SL both optional (only the amount is required)', () => {
  const mk = (target?: number, sl?: number) =>
    createBet({ coin: 'ETH', side: 'high', target, sl, qty: 1, live: liveCandle(2015, 2015, 1990), now: placedAt }, []);
  const next = Math.floor(placedAt / MIN) * MIN + MIN;

  it('creates a position without TP or SL that keeps running past the day close', () => {
    const b = mk();
    if ('error' in b) throw new Error(b.error);
    expect(b.target).toBeUndefined();
    expect(targetPrice(b)).toBeNull();
    expect(applyMinutes(b, [minute(next, 3000, 2010, 2900)], placedAt + 3 * MIN).status).toBe('open');
    const mins: Candle[] = [];
    for (let t = next; t < dayOpen + DAY; t += MIN) mins.push(minute(t, 2100, 1900, 2050));
    expect(applyMinutes(b, mins, dayOpen + DAY + MIN)).toMatchObject({ status: 'open' });
  });

  it('still requires a positive amount, and rejects a zero or negative TP', () => {
    expect(createBet({ coin: 'ETH', side: 'high', qty: 0, live: liveCandle(2015), now: placedAt }, [])).toHaveProperty('error');
    expect(mk(0)).toHaveProperty('error');
    expect(mk(-5)).toHaveProperty('error');
  });

  it('an SL alone works', () => {
    const b = mk(undefined, 10);
    if ('error' in b) throw new Error(b.error);
    expect(applyMinutes(b, [minute(next, 2016, 2000, 2004)], placedAt + 3 * MIN)).toMatchObject({ reason: 'stop', exitPrice: 2005 });
  });

  it('editing can add or remove the TP', () => {
    const b = mk(50);
    if ('error' in b) throw new Error(b.error);
    const removed = editTpSl(b, undefined, undefined, liveCandle(2020, 2020, 1990), placedAt + MIN);
    if ('error' in removed) throw new Error(removed.error);
    expect(removed.target).toBeUndefined();
    const added = editTpSl(removed, 30, undefined, liveCandle(2020, 2020, 1990), placedAt + MIN);
    expect('error' in added ? added.error : added.target).toBe(30);
  });

  it('stored positions without a TP load; a bad TP is dropped', () => {
    const b = mk();
    if ('error' in b) throw new Error(b.error);
    expect(parseBets(JSON.stringify([b]))).toHaveLength(1);
    expect(parseBets(JSON.stringify([{ ...b, target: 0 }]))).toEqual([]);
  });
});

describe('limit orders (set the entry price, fill later)', () => {
  const m0 = Math.floor(placedAt / MIN) * MIN + MIN; // first full minute after placing
  function limit(side: 'high' | 'low', price: number, extra: Partial<{ target: number; sl: number; leverage: number; available: number }> = {}) {
    const b = createBet({ coin: 'ETH', side, qty: 1, limit: price, live: liveCandle(2015, 2020, 1990), rates: FUTURES_RATES, now: placedAt, ...extra }, []);
    if ('error' in b) throw new Error(b.error);
    return b;
  }

  it('waits as a pending order at its price; a Buy limit must be below the price now, a Sell above', () => {
    const b = limit('high', 1980);
    expect(b).toMatchObject({ status: 'pending', type: 'limit', entry: 1980, amount: 1980, orderedAt: placedAt });
    const above = createBet({ coin: 'ETH', side: 'high', qty: 1, limit: 2015, live: liveCandle(2015), now: placedAt }, []);
    expect(above).toHaveProperty('error');
    expect((above as { error: string }).error).toMatch(/below the price now/);
    expect(createBet({ coin: 'ETH', side: 'low', qty: 1, limit: 2000, live: liveCandle(2015), now: placedAt }, [])).toHaveProperty('error');
    expect(createBet({ coin: 'ETH', side: 'low', qty: 1, limit: 2050, live: liveCandle(2015), now: placedAt }, [])).toMatchObject({ status: 'pending', entry: 2050 });
    expect(createBet({ coin: 'ETH', side: 'high', qty: 1, limit: 0, live: liveCandle(2015), now: placedAt }, [])).toHaveProperty('error');
  });

  it('fills on the first minute that reaches the price, then TP / SL count only from the next minute', () => {
    const b = limit('high', 1980, { target: 30 });
    const out = applyMinutes(b, [
      minute(m0, 2010, 1995, 2000), // not yet
      minute(m0 + MIN, 2000, 1979, 1985), // fills at 1980 (TP 2010 not counted in this minute)
      minute(m0 + 2 * MIN, 2012, 1985, 2011), // TP 2010 reached
    ], m0 + 10 * MIN);
    expect(out).toMatchObject({ status: 'settled', reason: 'target', exitPrice: 2010, placedAt: m0 + MIN, orderedAt: placedAt });
    // Maker to open (resting order) and maker on the TP: 1980 × 0.02% + 2010 × 0.02%
    expect(out.fees).toBeCloseTo(0.4 + 0.4, 2);
    expect(out.pnl).toBeCloseTo(30 - 0.798, 2);
  });

  it('live ticks: an old day low does not fill it, a new low does', () => {
    const b = limit('high', 1985);
    expect(applyTick(b, liveCandle(1995, 2020, 1990)).status).toBe('pending');
    const filled = applyTick(b, liveCandle(1990, 2020, 1984), placedAt + 5 * MIN);
    expect(filled).toMatchObject({ status: 'open', placedAt: placedAt + 5 * MIN, maxSince: 1985, minSince: 1985, dayLowAtEntry: 1984 });
  });

  it('does not expire at the day close: it keeps waiting (margin stays reserved) and can fill days later', () => {
    const b = limit('low', 2100, { leverage: 10 });
    const mins: Candle[] = [];
    for (let t = m0; t < dayOpen + DAY; t += MIN) mins.push(minute(t, 2030, 2000, 2010));
    const out = applyMinutes(b, mins, dayOpen + DAY + 5 * MIN);
    expect(out.status).toBe('pending');
    expect(summarize([out], 1000)).toMatchObject({ pending: 1 });
    expect(applyTick(b, liveCandle(2040, 2050, 1990, false)).status).toBe('pending');
    // Day 2: the price reaches the Sell limit at 2100 → it fills, and its reference day moves to day 2.
    const d2 = dayOpen + DAY + 3 * 3_600_000;
    const filled = applyMinutes(out, [minute(d2, 2105, 2090, 2095)], d2 + 5 * MIN);
    expect(filled).toMatchObject({ status: 'open', dayOpen: dayOpen + DAY, dayClose: dayOpen + 2 * DAY - 1 });
    // Cancelling after the first day still works as before.
    expect(cancelOrder(out, dayOpen + DAY + MIN)).toMatchObject({ status: 'cancelled', cancelReason: 'cancelled' });
  });

  it('editing TP/SL on a later day is allowed and restarts the reference day', () => {
    const b = place('high', 50);
    const day2 = { ...liveCandle(2020, 2030, 2000), openTime: dayOpen + DAY, closeTime: dayOpen + 2 * DAY - 1, day: 5 };
    const out = editTpSl(b, 40, 20, day2, dayOpen + DAY + 3_600_000);
    if ('error' in out) throw new Error(out.error);
    expect(out).toMatchObject({ target: 40, sl: 20, dayOpen: dayOpen + DAY, dayHighAtEntry: 2030, dayLowAtEntry: 2000 });
  });

  it('reserves margin + maker fee while waiting, and can be cancelled', () => {
    const b = limit('high', 1980, { leverage: 10 });
    expect(b.margin).toBe(198);
    const s = summarize([b], 1000);
    expect(s.pending).toBe(1);
    expect(s.open).toBe(0);
    expect(s.inUse).toBeCloseTo(198 + 0.4, 2);
    const c = cancelOrder(b, placedAt + MIN);
    expect(c).toMatchObject({ status: 'cancelled', cancelReason: 'cancelled' });
    expect(summarize([c], 1000).available).toBe(1000);
    expect(cancelOrder(c)).toBe(c);
  });

  it('a waiting order blocks a second one on the same side; TP / SL are checked against the limit price', () => {
    const b = limit('high', 1980);
    const again = createBet({ coin: 'ETH', side: 'high', qty: 1, live: liveCandle(2015), now: placedAt + MIN }, [b]);
    expect((again as { error: string }).error).toMatch(/waiting limit order/);
    expect(createBet({ coin: 'ETH', side: 'high', qty: 1, limit: 1980, sl: 10, leverage: 125, live: liveCandle(2015), now: placedAt }, [])).toHaveProperty('error');
    const edited = editTpSl(b, 40, 20, liveCandle(2015), placedAt + MIN);
    expect(edited).toMatchObject({ status: 'pending', target: 40, sl: 20 });
  });

  it('keeps pending / cancelled orders through storage', () => {
    const b = limit('high', 1980);
    const c = cancelOrder(b, placedAt + MIN);
    expect(parseBets(JSON.stringify([b, c]))).toHaveLength(2);
    expect(parseBets(JSON.stringify([{ ...b, type: 'stop' }]))).toHaveLength(0);
  });
});

describe('wallet and positions stay in sync', () => {
  it('open total = sum of each position\'s "≈ total if closed now", rounded per row like the table', () => {
    const live = liveCandle(2015, 2015, 1990);
    const a = createBet({ coin: 'ETH', side: 'high', qty: 1, live, rates: FUTURES_RATES, leverage: 10, now: placedAt }, []) as Bet;
    const b = createBet({ coin: 'BTC', side: 'low', qty: 0.333, live: { ...live, close: 86000.123 }, rates: FUTURES_RATES, leverage: 10, now: placedAt }, []) as Bet;
    const at = placedAt + 5 * MIN;
    const prices: Record<string, number> = { ETH: 2031.37, BTC: 85911.77 };
    const rows = [a, b].map((x) => Math.round(costsAt(x, prices[x.coin], at).net * 100) / 100);
    const t = openTotals([a, b], (x) => prices[x.coin], at);
    expect(t.unrealized).toBeCloseTo(rows[0] + rows[1], 10);
    expect(t).toMatchObject({ priced: 2, unpriced: 0 });
    // closing everything at those prices would move the wallet by exactly that much (to the cent)
  });

  it('skips waiting orders and closed positions, and counts positions still waiting for a price', () => {
    const live = liveCandle(2015, 2015, 1990);
    const open = createBet({ coin: 'ETH', side: 'high', qty: 1, live, now: placedAt }, []) as Bet;
    const pending = createBet({ coin: 'ETH', side: 'low', qty: 1, limit: 2100, live, now: placedAt }, []) as Bet;
    const t = openTotals([open, pending], () => null, placedAt + MIN);
    expect(t).toMatchObject({ unrealized: 0, priced: 0, unpriced: 1 });
  });
});

describe('hitPreview (the ticket’s TP / SL result)', () => {
  const r = FUTURES_RATES; // taker 0.05%, maker 0.02%
  const buy = { side: 'high' as const, entry: 2000, qty: 1, leverage: 10, openRate: r.taker, rates: r };

  it('Buy TP +50: price 2050, +$50 move, fees open taker + TP maker, % of the $200 margin', () => {
    const h = hitPreview(buy, 'tp', 50);
    expect(h.price).toBe(2050);
    expect(h.gross).toBe(50);
    expect(h.fees).toBeCloseTo(2000 * 0.0005 + 2050 * 0.0002, 10); // 1 + 0.41
    expect(h.net).toBeCloseTo(48.59, 10);
    expect(h.margin).toBe(200);
    expect(h.roe).toBeCloseTo(48.59 / 200, 10);
  });

  it('Buy SL 25: price 1975, −$25 move, SL exits as taker', () => {
    const h = hitPreview(buy, 'sl', 25);
    expect(h.price).toBe(1975);
    expect(h.gross).toBe(-25);
    expect(h.net).toBeCloseTo(-25 - (1 + 1975 * 0.0005), 10);
    expect(h.roe! < 0).toBe(true);
  });

  it('Sell mirrors: TP below the entry, SL above', () => {
    const sell = { ...buy, side: 'low' as const };
    expect(hitPreview(sell, 'tp', 50).price).toBe(1950);
    expect(hitPreview(sell, 'sl', 25).price).toBe(2025);
    expect(hitPreview(sell, 'tp', 50).gross).toBe(50);
  });

  it('matches what settlement pays at the TP (before funding)', () => {
    const b = createBet({ coin: 'ETH', side: 'high', target: 50, qty: 1, live: liveCandle(2000, 2000, 2000), rates: r, leverage: 10, now: placedAt }, []);
    if ('error' in b) throw new Error(b.error);
    const settled = applyMinutes(b, [minute(placedAt + 30_000, 2051, 1999, 2040)], placedAt + 2 * MIN);
    const h = hitPreview({ ...buy, entry: b.entry }, 'tp', 50);
    expect(settled.reason).toBe('target');
    expect(settled.pnl).toBeCloseTo(h.net, 2);
  });

  it('without fees the net is the move', () => {
    expect(hitPreview({ ...buy, openRate: 0, rates: null }, 'tp', 10).net).toBe(10);
  });

  it('distanceForNet: TP $40 on 0.05 BTC is a $40 net, not a $40 price move (the user’s example)', () => {
    const sell = { side: 'low' as const, entry: 85_968, qty: 0.05, leverage: 10, openRate: r.taker, rates: r };
    // The old meaning: a 40 move on 0.05 BTC is $2 before fees, and the fees (~$3) make it a loss.
    expect(hitPreview(sell, 'tp', 40).net).toBeCloseTo(-1.01, 2);
    // Now: $40 → the distance that nets exactly $40 after both fees.
    const d = distanceForNet(sell, 'tp', 40)!;
    expect(d).toBeGreaterThan(800); // 40 / 0.05 = 800, plus the fees
    expect(hitPreview(sell, 'tp', d).net).toBeCloseTo(40, 8);
    expect(hitPreview(sell, 'tp', d).price).toBeCloseTo(85_968 - d, 8);
  });

  it('distanceForNet round-trips for every side and kind, with and without fees', () => {
    for (const side of ['high', 'low'] as const) {
      for (const rates of [r, null]) {
        const o = { ...buy, side, rates, openRate: rates ? r.taker : 0 };
        expect(hitPreview(o, 'tp', distanceForNet(o, 'tp', 25)!).net).toBeCloseTo(25, 8);
        expect(hitPreview(o, 'sl', distanceForNet(o, 'sl', 25)!).net).toBeCloseTo(-25, 8);
        expect(netForDistance(o, 'tp', distanceForNet(o, 'tp', 12.34)!)).toBe(12.34);
        expect(netForDistance(o, 'sl', distanceForNet(o, 'sl', 12.34)!)).toBe(12.34);
      }
    }
  });

  it('distanceForNet: an SL no bigger than the fees is impossible; 0 / negative is null', () => {
    const fees = roundTripFees(buy, 'sl'); // 1 × 2000 × (0.05% + 0.05%) = $2
    expect(fees).toBeCloseTo(2, 10);
    expect(distanceForNet(buy, 'sl', 1.99)).toBeNull();
    expect(distanceForNet(buy, 'sl', 2.5)).toBeGreaterThan(0);
    expect(distanceForNet(buy, 'tp', 0)).toBeNull();
    expect(distanceForNet(buy, 'tp', -5)).toBeNull();
    expect(distanceForNet({ ...buy, qty: 0 }, 'tp', 5)).toBeNull();
  });

  it('a TP placed in dollars pays that amount when settlement hits it', () => {
    const d = distanceForNet({ ...buy, entry: 2000 }, 'tp', 40)!;
    const b = createBet({ coin: 'ETH', side: 'high', target: d, qty: 1, live: liveCandle(2000, 2000, 2000), rates: r, leverage: 10, now: placedAt }, []);
    if ('error' in b) throw new Error(b.error);
    const out = applyMinutes(b, [minute(placedAt + 30_000, 2000 + d + 1, 1999, 2040)], placedAt + 2 * MIN);
    expect(out).toMatchObject({ status: 'settled', reason: 'target', pnl: 40 });
    expect(netForDistance(hitInputOf(b), 'tp', b.target!)).toBe(40);
  });
});
