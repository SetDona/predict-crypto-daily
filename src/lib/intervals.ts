/** Chart periods (Binance kline intervals). Only the chart uses the intraday ones; positions and the forecast stay daily. */
export type Interval = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export const INTERVALS: { id: Interval; label: string; ms: number }[] = [
  { id: '1m', label: '1m', ms: 60_000 },
  { id: '5m', label: '5m', ms: 300_000 },
  { id: '15m', label: '15m', ms: 900_000 },
  { id: '30m', label: '30m', ms: 1_800_000 },
  { id: '1h', label: '1h', ms: 3_600_000 },
  { id: '4h', label: '4h', ms: 14_400_000 },
  { id: '1d', label: '1D', ms: 86_400_000 },
];

export const intervalMs = (i: Interval): number => INTERVALS.find((x) => x.id === i)!.ms;
export const intervalLabel = (i: Interval): string => INTERVALS.find((x) => x.id === i)!.label;
export const isIntraday = (i: Interval): boolean => i !== '1d';

/** Candles in view when a period opens: ~a day of 15m, a week of 1h… (daily keeps its own default). */
export const DEFAULT_VIEW: Record<Interval, number> = { '1m': 120, '5m': 144, '15m': 96, '30m': 96, '1h': 96, '4h': 90, '1d': 30 };

const KEY = 'pcd.interval.v1';
export function loadInterval(): Interval {
  try {
    const v = localStorage.getItem(KEY);
    return INTERVALS.some((i) => i.id === v) ? (v as Interval) : '1d';
  } catch {
    return '1d';
  }
}
export function saveInterval(i: Interval): void {
  try {
    localStorage.setItem(KEY, i);
  } catch {
    // not saved; the choice still works for this session
  }
}
