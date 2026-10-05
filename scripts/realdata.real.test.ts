/**
 * Real-data check: runs the app's own settlement code against real Binance candles.
 * Skipped by `npm test`. Run with:
 *   REAL=1 VITE_BINANCE_BASE=https://data-api.binance.vision NODE_USE_ENV_PROXY=1 npx vitest run scripts/realdata.real.test.ts
 */
import { describe, it, expect } from 'vitest';
import { fetchKlines, fetchServerTime } from '../src/api/binance';
import { createBet, applyMinutes, liquidationPrice, FUTURES_RATES, type Bet } from '../src/lib/bets';
import type { Candle } from '../src/lib/types';

const DAY = 86_400_000;
const real = describe.skipIf(!process.env.REAL);

async function minutesOf(symbol: string, day: Candle): Promise<Candle[]> {
  const out: Candle[] = [];
  let start = day.openTime;
  while (start <= day.closeTime) {
    const part = await fetchKlines({ symbol, interval: '1m', startTime: start, endTime: day.closeTime, limit: 1000 });
    if (!part.length) break;
    out.push(...part);
    start = part[part.length - 1].openTime + 60_000;
  }
  return out;
}

/** A bet placed at the very start of `day`, at its open price. */
function betAtOpen(day: Candle, side: 'high' | 'low', opts: { target?: number; sl?: number; leverage?: number }): Bet {
  const live: Candle = { ...day, live: true, close: day.open, high: day.open, low: day.open };
  const b = createBet({ coin: 'X', side, qty: 1, live, rates: FUTURES_RATES, now: day.openTime, ...opts }, []);
  if ('error' in b) throw new Error(b.error);
  return { ...b, checkedUntil: day.openTime };
}

real('real Binance data', () => {
  it('server time is close to this machine', async () => {
    const t = await fetchServerTime();
    console.log('server time', new Date(t).toISOString(), 'skew ms', t - Date.now());
    expect(Math.abs(t - Date.now())).toBeLessThan(60_000);
  });

  for (const coin of ['BTC', 'ETH', 'SOL']) {
    it(`${coin}: 1m replay of yesterday matches the daily candle`, async () => {
      const symbol = coin + 'USDT';
      const today = Math.floor(Date.now() / DAY) * DAY;
      const days = await fetchKlines({ symbol, interval: '1d', startTime: today - 3 * DAY, endTime: today + DAY });
      expect(days.every((d) => d.openTime % DAY === 0 && d.closeTime === d.openTime + DAY - 1)).toBe(true);
      expect(days[days.length - 1].live).toBe(true);
      const day = days.find((d) => d.openTime === today - DAY)!;
      expect(day.live).toBe(false);
      const mins = await minutesOf(symbol, day);
      expect(mins.length).toBe(1440);
      expect(mins[0].open).toBe(day.open);
      expect(mins[1439].close).toBe(day.close);
      expect(Math.max(...mins.map((m) => m.high))).toBe(day.high);
      expect(Math.min(...mins.map((m) => m.low))).toBe(day.low);
      const after = day.closeTime + 1000;
      const range = day.high - day.low;

      // No TP/SL, 1x: settles at the day close.
      const plain = applyMinutes(betAtOpen(day, 'high', { leverage: 1 }), mins, after);
      expect(plain.status).toBe('settled');
      expect(plain.reason).toBe('close');
      expect(plain.exitPrice).toBe(day.close);
      const fees = day.open * 0.0005 + day.close * 0.0005;
      const funding = -2 * day.open * 0.0001; // 08:00 and 16:00 UTC
      expect(plain.pnl).toBeCloseTo(day.close - day.open - fees + funding, 1);

      // TP just inside the day's high: must hit. TP just past it: must not.
      const up = day.high - day.open;
      if (up > 0) {
        const hit = applyMinutes(betAtOpen(day, 'high', { target: up * 0.99, leverage: 1 }), mins, after);
        expect(hit.reason).toBe('target');
        const miss = applyMinutes(betAtOpen(day, 'high', { target: up * 1.01, leverage: 1 }), mins, after);
        expect(miss.reason).toBe('close');
      }
      // SL on a Buy just inside the day's low: must stop.
      const down = day.open - day.low;
      if (down > 0) {
        const stop = applyMinutes(betAtOpen(day, 'high', { sl: down * 0.99, leverage: 1 }), mins, after);
        expect(stop.reason).toBe('stop');
        expect(stop.exitPrice).toBeCloseTo(day.open - down * 0.99, 6);
      }
      // Liquidation: find the highest leverage whose liq price the day reached, on whichever side moved more.
      const side = up > down ? 'low' : 'high';
      const L = [125, 100, 75, 50, 25, 20, 10].find((l) => {
        const lp = liquidationPrice(side, day.open, l);
        return side === 'high' ? day.low <= lp : day.high >= lp;
      });
      if (L) {
        const liq = applyMinutes(betAtOpen(day, side, { leverage: L }), mins, after);
        expect(liq.reason).toBe('liquidated');
        expect(liq.pnl!).toBeLessThan(0);
      }
      console.log(`${coin} ${new Date(day.openTime).toISOString().slice(0, 10)} O ${day.open} H ${day.high} L ${day.low} C ${day.close} range ${(range / day.open * 100).toFixed(2)}% | plain Buy net ${plain.pnl} | liq tested at ${L ?? 'none'}x ${side}`);
    }, 60_000);
  }
});
