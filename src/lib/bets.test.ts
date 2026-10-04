import { describe, expect, it } from 'vitest';
import { applyMinutes, applyTick, createBet, parseBets, pnlAt, summarize, type Bet } from './bets';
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
    expect(summarize([won, lost, open])).toEqual({ balance: -30, settled: 2, wins: 1, open: 1 });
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
