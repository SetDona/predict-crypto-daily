import type { Candle } from './types';

/** Fraction of the open the price rose to: (high − open) / open. Always ≥ 0. */
export const upPct = (c: Candle) => (c.high - c.open) / c.open;
/** Fraction of the open the price fell to: (open − low) / open. Always ≥ 0. */
export const downPct = (c: Candle) => (c.open - c.low) / c.open;

/** Linear-interpolated quantile (q in 0..1). */
export function quantile(values: number[], q: number): number {
  if (!values.length) return NaN;
  const a = [...values].sort((x, y) => x - y);
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

export const WINDOW = 30;
export const MIN_DAYS = 10;
export const STRETCH_Q = 0.8;
export const TYPICAL_Q = 0.5;

export interface Bands {
  up50: number;
  up80: number;
  down50: number;
  down80: number;
}

export function bandsFrom(days: Candle[]): Bands {
  const ups = days.map(upPct);
  const downs = days.map(downPct);
  return {
    up50: quantile(ups, TYPICAL_Q),
    up80: quantile(ups, STRETCH_Q),
    down50: quantile(downs, TYPICAL_Q),
    down80: quantile(downs, STRETCH_Q),
  };
}

export interface Backtest {
  /** One entry per tested day: did the high stay at or under the stretch high? */
  highHits: boolean[];
  /** One entry per tested day: did the low stay at or above the stretch low? */
  lowHits: boolean[];
  highRate: number;
  lowRate: number;
  verdict: 'calibrated' | 'too-narrow' | 'too-wide';
  /** Which side failed the check, when the verdict isn't "calibrated". */
  side: 'high' | 'low' | 'both' | null;
}

/**
 * For each of the last `WINDOW` days, estimate bands from the `WINDOW` days before it and check.
 * High and low are scored separately: if each side holds ~80% of the time,
 * both together only hold ~64%, so a combined score would wrongly look broken.
 */
export function backtest(history: Candle[]): Backtest | null {
  const highHits: boolean[] = [];
  const lowHits: boolean[] = [];
  for (let j = Math.max(WINDOW, history.length - WINDOW); j < history.length; j++) {
    const b = bandsFrom(history.slice(j - WINDOW, j));
    highHits.push(upPct(history[j]) <= b.up80);
    lowHits.push(downPct(history[j]) <= b.down80);
  }
  if (highHits.length < 5) return null;
  const highRate = highHits.filter(Boolean).length / highHits.length;
  const lowRate = lowHits.filter(Boolean).length / lowHits.length;
  // Judge each side on its own: averaging would let a good high side hide a failing low side.
  const narrowH = highRate < 0.7;
  const narrowL = lowRate < 0.7;
  if (narrowH || narrowL) {
    return { highHits, lowHits, highRate, lowRate, verdict: 'too-narrow', side: narrowH && narrowL ? 'both' : narrowH ? 'high' : 'low' };
  }
  const wideH = highRate > 0.9;
  const wideL = lowRate > 0.9;
  if (wideH || wideL) {
    return { highHits, lowHits, highRate, lowRate, verdict: 'too-wide', side: wideH && wideL ? 'both' : wideH ? 'high' : 'low' };
  }
  return { highHits, lowHits, highRate, lowRate, verdict: 'calibrated', side: null };
}

export type Forecast =
  | {
      ok: true;
      /** The candle the forecast is made after (its close is the estimated next open). */
      after: Candle;
      estOpen: number;
      bands: Bands;
      daysUsed: number;
      /** First and last completed day in the window the bands came from. */
      windowFrom: Candle;
      windowTo: Candle;
      /** What the next day actually did, if it exists (may still be live). */
      actual: { candle: Candle; up: number; down: number } | null;
      backtest: Backtest | null;
    }
  | { ok: false; after: Candle | null; reason: string; daysUsed: number };

/**
 * Range estimate for the day after `all[index]`, using only completed days up to that point.
 * `all` is oldest-first and may include days before and after the visible month.
 */
export function forecastAfter(all: Candle[], index: number): Forecast {
  const after = all[index];
  if (!after) return { ok: false, after: null, reason: 'No candle selected.', daysUsed: 0 };
  // A live candle hasn't closed, so it can't be part of the history yet.
  const history = all.slice(0, after.live ? index : index + 1).filter((c) => !c.live);
  const window = history.slice(-WINDOW);
  if (window.length < MIN_DAYS) {
    return { ok: false, after, reason: `Needs at least ${MIN_DAYS} completed days of history; only ${window.length} available.`, daysUsed: window.length };
  }
  const next = all[index + 1];
  return {
    ok: true,
    after,
    estOpen: after.close,
    bands: bandsFrom(window),
    daysUsed: window.length,
    windowFrom: window[0],
    windowTo: window[window.length - 1],
    actual: next ? { candle: next, up: upPct(next), down: downPct(next) } : null,
    backtest: backtest(history),
  };
}

/**
 * The forecast the dashboard shows: always for the day after the LATEST candle (tomorrow, while today is live),
 * from the last 30 completed days, no matter which month or day you're looking at.
 */
export function forecastTomorrow(recent: Candle[]): Forecast {
  return forecastAfter(recent, recent.length - 1);
}
