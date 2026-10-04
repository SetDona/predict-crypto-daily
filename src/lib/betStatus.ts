import type { Bet } from './bets';

/** Betting while open; once settled, Win or Lose by the money result (a close above entry on a High is a win too). */
export function betStatus(b: Bet): 'betting' | 'win' | 'lose' | 'even' {
  if (b.status === 'open') return 'betting';
  const p = b.pnl ?? 0;
  return p > 0 ? 'win' : p < 0 ? 'lose' : 'even';
}
