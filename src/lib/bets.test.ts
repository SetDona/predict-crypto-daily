import { describe, expect, it } from 'vitest';
import { applyMinutes, applyTick, costsAt, createBet, DEFAULT_COSTS, fundingCount, FUTURES_RATES, parseBets, liquidationPrice, parseCostSettings, parseLeverage, parseWalletStart, pnlAt, summarize, type Bet } from './bets';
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

  it('settles at the close when the target is never reached: close 1985 → −30', () => {
    const b = place('high', 50);
    const mins = [minute(placedAt + 30_000, 2050, 2000, 2010)];
    for (let t = placedAt + 90_000; t < dayOpen + DAY; t += MIN) mins.push(minute(Math.floor(t / MIN) * MIN, 2020, 1980, 1985));
    const out = applyMinutes(b, mins, dayOpen + DAY + 5 * MIN);
    expect(out).toMatchObject({ status: 'settled', reason: 'close', exitPrice: 1985, pnl: -30 });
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

  it('a closing tick settles at the close', () => {
    const b = place('high', 50);
    expect(applyTick(b, liveCandle(1990, 2030, 1980, false))).toMatchObject({ reason: 'close', exitPrice: 1990, pnl: -25 });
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
    // An open bet from a day that already ended (waiting to settle) doesn't block today.
    const stale = { ...first, dayOpen: first.dayOpen - DAY, dayClose: first.dayClose - DAY };
    expect(createBet(again, [stale])).not.toHaveProperty('error');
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

  it('day close on a long: taker both ways and one funding payment (16:00 UTC)', () => {
    const out = applyMinutes(placeR('high', 50), fullDay(1985, 2020, 1980), dayOpen + DAY + 5 * MIN);
    // fees = (2015 + 1985) × 0.05% = 2; funding = −2015 × 0.01%
    expect(out).toMatchObject({ reason: 'close', gross: -30, fees: 2, funding: -0.2, pnl: -32.2 });
  });

  it('a short receives funding when the rate is positive', () => {
    const out = applyMinutes(placeR('low', 50), fullDay(2030, 2035, 2000), dayOpen + DAY + 5 * MIN);
    expect(out).toMatchObject({ reason: 'close', gross: -15, fees: 2.02, funding: 0.2, pnl: -16.82 });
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
    const a = applyMinutes(placeR('high', 50), fullDay(1985, 2020, 1980), dayOpen + DAY + 5 * MIN);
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
