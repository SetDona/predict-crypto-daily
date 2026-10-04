import { describe, expect, it } from 'vitest';
import { backtest, bandsFrom, forecastAfter, forecastTomorrow, quantile } from './forecast';
import type { Candle } from './types';

const DAY = 86_400_000;

/** Synthetic candle; not real market data. */
function candle(i: number, open: number, upPct: number, downPct: number, live = false): Candle {
  const t = Date.UTC(2026, 7, 1) + i * DAY;
  const d = new Date(t);
  return {
    openTime: t, closeTime: t + DAY - 1,
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    open, high: open * (1 + upPct), low: open * (1 - downPct), close: open, volume: 1, live,
  };
}

describe('quantile', () => {
  it('interpolates linearly', () => {
    expect(quantile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4, 5], 0.8)).toBeCloseTo(4.2);
    expect(quantile([5, 1, 3], 0.5)).toBe(3); // unsorted input
  });
});

describe('bandsFrom', () => {
  it('uses the up and down moves from each day\'s own open', () => {
    // up moves 1%..10%, down moves 0.5%..5%
    const days = Array.from({ length: 10 }, (_, i) => candle(i, 100, (i + 1) / 100, (i + 1) / 200));
    const b = bandsFrom(days);
    expect(b.up50).toBeCloseTo(0.055);
    expect(b.up80).toBeCloseTo(0.082);
    expect(b.down50).toBeCloseTo(0.0275);
    expect(b.up80).toBeGreaterThan(b.up50);
  });
});

describe('forecastAfter', () => {
  const days = Array.from({ length: 70 }, (_, i) => candle(i, 100 + i, 0.01 + (i % 5) / 100, 0.01 + (i % 3) / 100));

  it('uses the selected close as the next open and the next candle as the actual', () => {
    const f = forecastAfter(days, 65);
    expect(f.ok).toBe(true);
    if (!f.ok) return;
    expect(f.estOpen).toBe(days[65].close);
    expect(f.daysUsed).toBe(30);
    expect(f.actual?.candle).toBe(days[66]);
    // 66 days of history → the last 30 can each be tested against the 30 before them
    expect(f.backtest?.highHits).toHaveLength(30);
  });

  it('never uses future days in the history (no look-ahead)', () => {
    const a = forecastAfter(days, 40);
    const changed = days.map((c, i) => (i > 40 ? { ...c, high: c.open * 5 } : c));
    const b = forecastAfter(changed, 40);
    if (!a.ok || !b.ok) throw new Error('expected ok');
    expect(b.bands).toEqual(a.bands);
  });

  it('excludes a live candle from history', () => {
    const withLive = [...days.slice(0, 60), candle(60, 160, 0.5, 0.5, true)];
    const f = forecastAfter(withLive, 60);
    if (!f.ok) throw new Error('expected ok');
    expect(f.bands).toEqual(bandsFrom(days.slice(30, 60)));
    expect(f.actual).toBeNull();
  });

  it('forecastTomorrow uses the latest candle and the 30 completed days before tomorrow', () => {
    const withLive = [...days.slice(0, 60), candle(60, 160, 0.02, 0.02, true)];
    const f = forecastTomorrow(withLive);
    if (!f.ok) throw new Error('expected ok');
    expect(f.after).toBe(withLive[60]);
    expect(f.estOpen).toBe(withLive[60].close);
    expect(f.windowFrom).toBe(days[30]);
    expect(f.windowTo).toBe(days[59]);
  });

  it('refuses with fewer than 10 days', () => {
    const f = forecastAfter(days.slice(0, 5), 4);
    expect(f.ok).toBe(false);
  });
});

describe('backtest', () => {
  it('flags a range that is too narrow when moves keep growing', () => {
    // Every day moves further than any day before it, so past bands always fall short.
    const ramp = Array.from({ length: 60 }, (_, i) => candle(i, 100, 0.001 * (i + 1), 0.001 * (i + 1)));
    const bt = backtest(ramp);
    expect(bt?.verdict).toBe('too-narrow');
    expect(bt?.side).toBe('both');
    expect(bt?.highRate).toBe(0);
  });

  it('flags a range that is too wide after volatility dies down', () => {
    const wild = Array.from({ length: 30 }, (_, i) => candle(i, 100, 0.05, 0.05));
    const calm = Array.from({ length: 30 }, (_, i) => candle(30 + i, 100, 0.005, 0.005));
    expect(backtest([...wild, ...calm])?.verdict).toBe('too-wide');
  });

  it('flags one failing side even when the average looks fine', () => {
    // Highs perfectly calm; lows keep growing so they always break past bands.
    const days = Array.from({ length: 60 }, (_, i) => candle(i, 100, 0.01, 0.001 * (i + 1)));
    const bt = backtest(days)!;
    expect(bt.highRate).toBe(1);
    expect(bt.lowRate).toBe(0);
    expect(bt.verdict).toBe('too-narrow');
    expect(bt.side).toBe('low');
  });

  it('adapts within about a week when volatility jumps', () => {
    const calm = Array.from({ length: 30 }, (_, i) => candle(i, 100, 0.005, 0.005));
    const wild = Array.from({ length: 30 }, (_, i) => candle(30 + i, 100, 0.05, 0.05));
    const bt = backtest([...calm, ...wild])!;
    // Misses only until the window holds enough volatile days to move its 80th percentile.
    expect(bt.highHits.slice(0, 7).every((h) => !h)).toBe(true);
    expect(bt.highHits.slice(10).every(Boolean)).toBe(true);
  });
});
