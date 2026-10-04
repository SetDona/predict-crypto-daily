const MINUS = '−';

/** Decimals that keep ~4 significant digits below 1: 0.5812 → 4, 0.00001234 → 8. */
function smallDecimals(v: number): number {
  if (!(v > 0)) return 4;
  return Math.min(12, Math.max(4, Math.ceil(-Math.log10(v)) + 3));
}

/** Price with decimals that suit its size: 62,000.00 / 2.345 / 0.5812 / 0.00001234 */
export function fmtPrice(v: number): string {
  const d = v >= 100 ? 2 : v >= 1 ? 3 : smallDecimals(v);
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Decimals for a price *difference*, chosen from the reference price so labels stay short. */
export function diffDecimals(refPrice: number): number {
  return refPrice >= 1000 ? 0 : refPrice >= 10 ? 1 : refPrice >= 1 ? 2 : smallDecimals(refPrice);
}

/** Signed difference, e.g. +50 / −25 (real minus sign). */
export function fmtDiff(diff: number, refPrice: number): string {
  const dp = diffDecimals(refPrice);
  const abs = Math.abs(diff).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return (diff >= 0 ? '+' : MINUS) + abs;
}

/** Signed percent from a fraction: 0.0312 → +3.12% */
export function fmtPct(fraction: number): string {
  return (fraction >= 0 ? '+' : MINUS) + Math.abs(fraction * 100).toFixed(2) + '%';
}

/** Signed money difference with the same decimals as the price: +$91.32 / −$35.13 / +$0.00000045 */
export function fmtMoneyDiff(diff: number, refPrice: number): string {
  const d = refPrice >= 100 ? 2 : refPrice >= 1 ? 3 : smallDecimals(refPrice);
  const abs = Math.abs(diff).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return (diff >= 0 ? '+' : MINUS) + '$' + abs;
}

export function fmtVol(v: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}

/** Date and time in the viewer's own time zone, e.g. "Oct 1, 7:31 PM". */
export function fmtLocalDateTime(ms: number): string {
  return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** The viewer's time zone as a short label, e.g. "GMT+7". */
export function localZoneLabel(at: number = Date.now()): string {
  const part = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName');
  return part?.value ?? 'local time';
}

/** Wallet balance: $0.00, +$125.40, −$30.00 */
export function formatMoney(v: number): string {
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (v > 0 ? '+' : v < 0 ? '\u2212' : '') + '$' + abs;
}

/** A balance: $1,000.00, −$25.40 */
export function fmtBalance(v: number): string {
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (v < 0 ? '\u2212' : '') + '$' + abs;
}

/** A stake amount: $2,015 / $12.50 */
export function fmtUsd(v: number): string {
  return '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** A coin amount: "1 ETH", "0.25 BTC", "1,000,000 PEPE" */
export function fmtQty(qty: number, coin: string): string {
  return `${qty.toLocaleString('en-US', { maximumFractionDigits: 8 })} ${coin}`;
}

/** A duration: "<1m", "25m", "1h 32m", "2d 3h" */
export function fmtDuration(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Time of day in the viewer's zone, e.g. "6:12 PM". */
export function fmtLocalTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}
