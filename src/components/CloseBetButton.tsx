import { useState } from 'react';
import type { Bet } from '../lib/bets';
import { costsAt } from '../lib/bets';
import { fmtBalance } from '../lib/format';
import { fmtMoneyDiff, fmtPrice } from '../lib/format';
import { GREEN, RED } from '../lib/colors';

/**
 * "Cancel" for a waiting limit order. No confirm step: nothing is lost by cancelling (the margin is freed) and the
 * order can be placed again. If it had already filled, the message says so and it stays as a position.
 */
export function CancelOrderButton({ b, onCancel }: { b: Bet; onCancel: (id: string) => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (b.status !== 'pending') return null;
  const run = async () => {
    setBusy(true);
    setError(await onCancel(b.id));
    setBusy(false);
  };
  return (
    <span className="close-confirm">
      <button type="button" className="close-bet" onClick={run} disabled={busy}
        aria-label={`Cancel the ${b.coin} ${b.side === 'high' ? 'Buy' : 'Sell'} limit order`}>
        {busy ? 'Cancelling…' : 'Cancel'}
      </button>
      {error && <span className="warn-text small" role="alert">{error}</span>}
    </span>
  );
}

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
        aria-label={`Close ${b.coin} ${b.side === 'high' ? 'Buy' : 'Sell'} position now`}>
        Close
      </button>
    );
  }
  // What would land in the wallet: the result so far minus the closing fee (taker, a market close).
  const c = livePrice != null ? costsAt(b, livePrice, Date.now()) : null;
  const now = c?.net ?? null;
  const closeFee = c && b.rates ? livePrice! * b.qty * b.rates.taker : 0;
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
          ? <>Close at {fmtPrice(livePrice)} → <strong style={{ color: now! >= 0 ? GREEN : RED }}>{fmtMoneyDiff(now!, 100)}</strong>{closeFee > 0 && <> after fee close {fmtBalance(closeFee)}</>}?</>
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

/**
 * "Close all": every open position at market, after a confirm step showing how many and the expected total (the
 * same "≈ if closed now" sum the wallet and the Open total show, closing fees included). Waiting limit orders are
 * not touched (like Binance's Close All Positions); they keep their own Cancel. A close that fails (e.g. no price)
 * is reported by coin and leaves that position open.
 */
export function CloseAllButton({ open, expected, waiting, livePriceOf, onClose }: {
  /** Open positions (not waiting orders). */
  open: Bet[];
  /** ≈ total if all are closed now, or null while some have no price yet. */
  expected: number | null;
  /** Waiting limit orders, which stay. */
  waiting: number;
  livePriceOf: (b: Bet) => number | null;
  onClose: (id: string, livePrice: number | null) => Promise<string | null>;
}) {
  const [step, setStep] = useState<'idle' | 'confirm' | 'busy'>('idle');
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  if (open.length === 0 && !result) return null;

  const confirm = async () => {
    setStep('busy');
    const list = open;
    const errors = await Promise.all(list.map((b) => onClose(b.id, livePriceOf(b)).catch(() => 'Something went wrong.')));
    const failed = list.map((b, i) => ({ b, err: errors[i] })).filter((x) => x.err);
    const done = list.length - failed.length;
    setResult(failed.length
      ? { ok: false, text: `${done} closed, ${failed.length} still open: ${failed.map((x) => `${x.b.coin} ${x.b.side === 'high' ? 'Buy' : 'Sell'} (${x.err})`).join('; ')}` }
      : { ok: true, text: `Closed ${done} position${done === 1 ? '' : 's'}.` });
    setStep('idle');
  };

  if (step === 'idle') {
    return (
      <span className="close-confirm close-all">
        {open.length > 0 && (
          <button type="button" className="close-bet" onClick={() => { setResult(null); setStep('confirm'); }}
            aria-label={`Close all ${open.length} open positions now`}>
            Close all
          </button>
        )}
        {result && <span className={`small ${result.ok ? 'ok-text' : 'warn-text'}`} role="status">{result.text}</span>}
      </span>
    );
  }
  const n = open.length;
  return (
    <span className="close-confirm close-all" role="group" aria-label="Confirm closing all positions">
      <span className="small">
        Close {n} position{n === 1 ? '' : 's'} at market
        {expected != null ? <> → <strong style={{ color: expected >= 0 ? GREEN : RED }}>≈ {fmtMoneyDiff(expected, 100)}</strong> after closing fees</> : null}?
        {waiting > 0 && <span className="muted"> {waiting} waiting order{waiting === 1 ? '' : 's'} stay{waiting === 1 ? 's' : ''}.</span>}
      </span>
      <button type="button" className="close-bet danger" onClick={confirm} disabled={step === 'busy'}>
        {step === 'busy' ? 'Closing…' : `Close ${n}`}
      </button>
      <button type="button" className="close-bet" onClick={() => setStep('idle')} disabled={step === 'busy'}>Cancel</button>
    </span>
  );
}
