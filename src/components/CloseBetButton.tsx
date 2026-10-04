import { useState } from 'react';
import type { Bet } from '../lib/bets';
import { costsAt } from '../lib/bets';
import { fmtMoneyDiff, fmtPrice } from '../lib/format';
import { GREEN, RED } from '../lib/colors';

/**
 * "Close" for an open bet, with a confirm step showing the price and result (when the live price is known),
 * so a stray click can't end a bet.
 */
export function CloseBetButton({ b, livePrice, onClose }: {
  b: Bet;
  livePrice: number | null;
  onClose: (id: string, livePrice: number | null) => Promise<string | null>;
}) {
  const [step, setStep] = useState<'idle' | 'confirm' | 'busy'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (b.status !== 'open') return null;

  if (step === 'idle') {
    return (
      <button type="button" className="close-bet" onClick={() => { setError(null); setStep('confirm'); }}
        aria-label={`Close ${b.coin} ${b.side === 'high' ? 'High' : 'Low'} prediction now`}>
        Close
      </button>
    );
  }
  // Net of fees and funding so far: what would land in the wallet.
  const now = livePrice != null ? costsAt(b, livePrice, Date.now()).net : null;
  const confirm = async () => {
    setStep('busy');
    const err = await onClose(b.id, livePrice);
    if (err) {
      setError(err);
      setStep('confirm');
    }
  };
  return (
    <span className="close-confirm" role="group" aria-label="Confirm closing">
      <span className="small">
        {livePrice != null
          ? <>Close at {fmtPrice(livePrice)} → <strong style={{ color: now! >= 0 ? GREEN : RED }}>{fmtMoneyDiff(now!, 100)}</strong>?</>
          : 'Close at the current price?'}
      </span>
      <button type="button" className="close-bet danger" onClick={confirm} disabled={step === 'busy'}>
        {step === 'busy' ? 'Closing…' : 'Confirm'}
      </button>
      <button type="button" className="close-bet" onClick={() => setStep('idle')} disabled={step === 'busy'}>Cancel</button>
      {error && <span className="warn-text small" role="alert">{error}</span>}
    </span>
  );
}
