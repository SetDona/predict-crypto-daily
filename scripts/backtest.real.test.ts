/**
 * Backtest of the dashboard's daily estimate on real Binance history, using the app's own bet/settlement code.
 * Every day: open a position at the day's open (00:00 UTC) on $1,000 notional at 10x, with TP/SL taken from the
 * estimate built on the 30 days before it, and let it run to TP, SL, liquidation or the day close.
 * Hourly candles decide what was hit first; if TP and SL fall in the same hour, the SL counts (worst case, like the app).
 * Skipped by `npm test`. Run with:
 *   REAL=1 VITE_BINANCE_BASE=https://data-api.binance.vision npx vitest run scripts/backtest.real.test.ts
 * Writes scripts/out/backtest-<date>.json.
 */
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fetchKlines } from '../src/api/binance';
import { createBet, applyMinutes, FUTURES_RATES, type Bet, type BetSide } from '../src/lib/bets';
import { bandsFrom, upPct, downPct, WINDOW, type Bands } from '../src/lib/forecast';
import type { Candle } from '../src/lib/types';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const COINS = (process.env.COINS ?? 'BTC,ETH,SOL,BNB,XRP').split(',');
const DAYS = Number(process.env.DAYS ?? 999);
const NOTIONAL = 1000;
const LEVERAGE = 10;

async function klines(symbol: string, interval: '1d' | '1h', from: number, to: number, step: number): Promise<Candle[]> {
  const out: Candle[] = [];
  let start = from;
  while (start <= to) {
    const part = await fetchKlines({ symbol, interval, startTime: start, endTime: to, limit: 1000 });
    if (!part.length) break;
    out.push(...part);
    start = part[part.length - 1].openTime + step;
  }
  return out;
}

interface Strategy { name: string; side: BetSide; tp: (b: Bands, o: number) => number | undefined; sl: (b: Bands, o: number) => number | undefined }
const STRATS: Strategy[] = [
  { name: 'Buy, no TP/SL (hold the day)', side: 'high', tp: () => undefined, sl: () => undefined },
  { name: 'Sell, no TP/SL (hold the day)', side: 'low', tp: () => undefined, sl: () => undefined },
  { name: 'Buy, TP typical up', side: 'high', tp: (b, o) => b.up50 * o, sl: () => undefined },
  { name: 'Sell, TP typical down', side: 'low', tp: (b, o) => b.down50 * o, sl: () => undefined },
  { name: 'Buy, TP typical up, SL stretch down', side: 'high', tp: (b, o) => b.up50 * o, sl: (b, o) => b.down80 * o },
  { name: 'Sell, TP typical down, SL stretch up', side: 'low', tp: (b, o) => b.down50 * o, sl: (b, o) => b.up80 * o },
];

interface Trade { day: string; net: number; gross: number; costs: number; reason: string; ambiguous: boolean }

function run(day: Candle, hours: Candle[], s: Strategy, bands: Bands): Trade {
  const live: Candle = { ...day, live: true, close: day.open, high: day.open, low: day.open };
  const tp = s.tp(bands, day.open);
  const sl = s.sl(bands, day.open);
  const b = createBet({ coin: 'X', side: s.side, qty: NOTIONAL / day.open, live, rates: FUTURES_RATES, leverage: LEVERAGE, now: day.openTime,
    ...(tp && tp > 0 ? { target: tp } : {}), ...(sl && sl > 0 ? { sl } : {}) }, []);
  if ('error' in b) throw new Error(b.error);
  const done: Bet = applyMinutes({ ...b, checkedUntil: day.openTime }, hours, day.closeTime + DAY);
  // Was TP and SL/liquidation touched inside the same hour? Then the 1h order is a guess (SL is assumed first).
  let ambiguous = false;
  if (done.reason === 'stop' || done.reason === 'liquidated') {
    const h = hours.find((x) => x.openTime === done.settledAt);
    const tpPrice = tp ? (s.side === 'high' ? day.open + tp : day.open - tp) : null;
    if (h && tpPrice != null) ambiguous = s.side === 'high' ? h.high >= tpPrice : h.low <= tpPrice;
  }
  return { day: new Date(day.openTime).toISOString().slice(0, 10), net: done.pnl!, gross: done.gross!, costs: done.fees! - done.funding!, reason: done.reason!, ambiguous };
}

function stats(t: Trade[]) {
  const n = t.length;
  const sum = (f: (x: Trade) => number) => t.reduce((a, x) => a + f(x), 0);
  let peak = 0, cum = 0, dd = 0;
  for (const x of t) { cum += x.net; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); }
  const avg = sum((x) => x.net) / n;
  const sd = Math.sqrt(sum((x) => (x.net - avg) ** 2) / (n - 1));
  const count = (r: string) => t.filter((x) => x.reason === r).length;
  return {
    n, winRate: t.filter((x) => x.net > 0).length / n,
    tp: count('target') / n, sl: count('stop') / n, liq: count('liquidated') / n, close: count('close') / n,
    ambiguous: t.filter((x) => x.ambiguous).length,
    totalNet: sum((x) => x.net), totalGross: sum((x) => x.gross), totalCosts: sum((x) => x.costs),
    avgNet: avg, tStat: avg / (sd / Math.sqrt(n)), maxDrawdown: dd,
  };
}

describe.skipIf(!process.env.REAL)('backtest on real Binance history', () => {
  it('runs', async () => {
    const today = Math.floor(Date.now() / DAY) * DAY;
    const from = today - DAYS * DAY;
    const report: Record<string, unknown> = { generated: new Date().toISOString(), notional: NOTIONAL, leverage: LEVERAGE, rates: FUTURES_RATES, coins: {} };
    for (const coin of COINS) {
      const symbol = coin + 'USDT';
      const days = (await klines(symbol, '1d', from, today - 1, DAY)).filter((d) => !d.live);
      const hours = await klines(symbol, '1h', from + WINDOW * DAY, today - 1, HOUR);
      const byDay = new Map<number, Candle[]>();
      for (const h of hours) { const k = Math.floor(h.openTime / DAY) * DAY; (byDay.get(k) ?? byDay.set(k, []).get(k)!).push(h); }
      const trades: Trade[][] = STRATS.map(() => []);
      let held80H = 0, held80L = 0, reach50H = 0, reach50L = 0, tested = 0;
      for (let j = WINDOW; j < days.length; j++) {
        const day = days[j];
        const hs = byDay.get(day.openTime);
        if (!hs || hs.length !== 24) continue;
        const bands = bandsFrom(days.slice(j - WINDOW, j));
        tested++;
        if (upPct(day) <= bands.up80) held80H++;
        if (downPct(day) <= bands.down80) held80L++;
        if (upPct(day) >= bands.up50) reach50H++;
        if (downPct(day) >= bands.down50) reach50L++;
        STRATS.forEach((s, i) => trades[i].push(run(day, hs, s, bands)));
      }
      const half = Math.floor(tested / 2);
      const c = {
        period: `${days[WINDOW]?.year}-${String(days[WINDOW]?.month).padStart(2, '0')}-${String(days[WINDOW]?.day).padStart(2, '0')} → ${new Date(days[days.length - 1].openTime).toISOString().slice(0, 10)}`,
        daysTested: tested,
        buyAndHoldPct: (days[days.length - 1].close / days[WINDOW].open - 1) * 100,
        calibration: { highHeldStretch: held80H / tested, lowHeldStretch: held80L / tested, reachedTypicalUp: reach50H / tested, reachedTypicalDown: reach50L / tested },
        strategies: STRATS.map((s, i) => ({ name: s.name, all: stats(trades[i]), firstHalf: stats(trades[i].slice(0, half)), secondHalf: stats(trades[i].slice(half)) })),
      };
      (report.coins as Record<string, unknown>)[coin] = c;
      console.log(`\n${coin} ${c.period} (${tested} days) buy&hold ${c.buyAndHoldPct.toFixed(1)}%  calib ${JSON.stringify(c.calibration, (_k, v) => typeof v === 'number' ? +v.toFixed(3) : v)}`);
      for (const st of c.strategies) {
        const a = st.all;
        console.log(`  ${st.name.padEnd(38)} win ${(a.winRate * 100).toFixed(0)}% tp ${(a.tp * 100).toFixed(0)}% sl ${(a.sl * 100).toFixed(0)}% liq ${a.liq} | net $${a.totalNet.toFixed(0)} (gross ${a.totalGross.toFixed(0)}, costs ${a.totalCosts.toFixed(0)}) avg ${a.avgNet.toFixed(2)} t ${a.tStat.toFixed(2)} dd ${a.maxDrawdown.toFixed(0)} | halves ${st.firstHalf.totalNet.toFixed(0)} / ${st.secondHalf.totalNet.toFixed(0)}`);
      }
    }
    mkdirSync('scripts/out', { recursive: true });
    const file = `scripts/out/backtest-${new Date().toISOString().slice(0, 10)}.json`;
    writeFileSync(file, JSON.stringify(report, null, 2));
    console.log('\nsaved', file);
  }, 600_000);
});
