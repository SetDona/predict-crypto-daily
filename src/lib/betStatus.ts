import type { Bet } from './bets';

/**
 * Betting while open; Pending while a limit order waits; Cancelled / Expired when it ended unfilled; once settled,
 * Win or Lose by the money result (a close above entry on a High is a win too).
 */
export function betStatus(b: Bet): 'betting' | 'pending' | 'cancelled' | 'expired' | 'win' | 'lose' | 'even' {
  if (b.status === 'open') return 'betting';
  if (b.status === 'pending') return 'pending';
  if (b.status === 'cancelled') return b.cancelReason === 'expired' ? 'expired' : 'cancelled';
  const p = b.pnl ?? 0;
  return p > 0 ? 'win' : p < 0 ? 'lose' : 'even';
}
