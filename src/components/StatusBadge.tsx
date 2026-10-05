import type { Bet } from '../lib/bets';
import { betStatus } from '../lib/betStatus';

const LABEL = { betting: 'Betting', pending: 'Waiting', cancelled: 'Cancelled', expired: 'Expired', win: 'Win', lose: 'Lose', even: 'Even' } as const;

export function StatusBadge({ b }: { b: Bet }) {
  const s = betStatus(b);
  return <span className={`status-badge status-${s}`}>{LABEL[s]}</span>;
}
