import { useEffect, useId, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { type Bet, type BetSide, type LivePrice, pnlAt, targetPrice } from '../lib/bets';
import { fmtLocalDateTime, fmtMoneyDiff, fmtPrice, fmtQty } from '../lib/format';
import { GREEN, RED } from '../lib/colors';
import { StatusBadge } from './StatusBadge';
import { CloseBetButton } from './CloseBetButton';

const tone = (v: number) => (v > 0 ? GREEN : v < 0 ? RED : undefined);

/**
 * "Predict today": pick High or Low, a target distance and an amount in coins. Entry is the live price at the
 * moment you place it; the bet ends at the target or at today's close. Below the form, every open prediction
 * (all coins) and today's settled ones, so you can see all your bets without opening the wallet.
 */
export function PredictBar(props: {
  coin: CoinId;
  live: Candle | null;
  liveFresh: boolean;
  bets: Bet[];
  onPlace: (side: BetSide, target: number, qty: number) => string | null;
  onOpenHistory: () => void;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  /** Live price per coin (the coin on screen and every coin with an open prediction). */
  liveByCoin: Record<string, LivePrice>;
  /** Typical daily moves from the estimate, shown as hints. */
  typical?: { high: number; low: number } | null;
}) {
  const { coin, live, liveFresh, bets, onPlace, onOpenHistory, onCloseBet, liveByCoin, typical } = props;
  const id = useId();
  const [side, setSide] = useState<BetSide>('high');
  const [target, setTarget] = useState('');
  const [qty, setQty] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  // One High and one Low per coin per day: sides already used today are locked.
  const todayCoin = live ? bets.filter((b) => b.coin === coin && b.dayOpen === live.openTime) : [];
  const used = { high: todayCoin.some((b) => b.side === 'high'), low: todayCoin.some((b) => b.side === 'low') };
  const bothUsed = used.high && used.low;
  useEffect(() => {
    if (used[side] && !used[side === 'high' ? 'low' : 'high']) setSide(side === 'high' ? 'low' : 'high');
  }, [used.high, used.low, side]);

  const t = Number(target);
  const q = Number(qty);
  const valid = t > 0 && q > 0;
  const entry = live?.close ?? null;
  const preview = entry && valid ? { tp: targetPrice({ side, entry, target: t }), win: q * t } : null;

  const reason = live && !live.live
    ? 'Today has closed. Predictions reopen when the new day starts.'
    : !live || !liveFresh ? 'Waiting for the live price…'
    : bothUsed ? `You’ve placed both High and Low on ${coin} today.`
    : used[side] ? `${side === 'high' ? 'High' : 'Low'} already placed on ${coin} today.` : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (reason || !valid) return;
    const err = onPlace(side, t, q);
    if (err) setMsg({ text: err, ok: false });
    else {
      setMsg({ text: `Placed ${side === 'high' ? 'High +' : 'Low −'}${target} · ${fmtQty(q, coin)} at ${fmtPrice(entry!)}.`, ok: true });
      setTarget('');
    }
  };

  // All open predictions (any coin) + those settled today, newest first.
  const todayStart = live?.openTime ?? Math.floor(Date.now() / 86_400_000) * 86_400_000;
  const listed = bets
    .filter((b) => b.status === 'open' || b.dayOpen >= todayStart)
    .sort((a, b) => b.placedAt - a.placedAt);

  return (
    <section className="card predict" aria-label={`Predict today on ${coin}`}>
      <form className="predict-form" onSubmit={submit}>
        <div className="predict-title">
          <span className="estimate-label">Predict today · {coin}</span>
          <span className="muted small">
            {live ? `Entry ${fmtPrice(live.close)} (live) · settles ${fmtLocalDateTime(live.closeTime + 1)}` : 'Waiting for the live price…'}
          </span>
        </div>
        <div className="segmented" role="group" aria-label="Side">
          {(['high', 'low'] as const).map((s) => (
            <button key={s} type="button" className="seg-btn" aria-pressed={side === s} disabled={used[s]} onClick={() => setSide(s)}
              title={used[s] ? `${s === 'high' ? 'High' : 'Low'} already placed on ${coin} today` : undefined}>
              {s === 'high' ? 'High' : 'Low'}{used[s] && <span className="seg-done"> · placed</span>}
            </button>
          ))}
        </div>
        <label className="predict-field" htmlFor={`${id}-t`}>
          <span className="muted small">Target {side === 'high' ? '+' : '−'}</span>
          <input id={`${id}-t`} className="predict-input mono" inputMode="decimal" type="number" min="0" step="any" value={target}
            disabled={bothUsed} placeholder={typical ? String(side === 'high' ? typical.high : typical.low) : '50'}
            onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label className="predict-field" htmlFor={`${id}-q`}>
          <span className="muted small">Amount {coin}</span>
          <input id={`${id}-q`} className="predict-input mono" inputMode="decimal" type="number" min="0" step="any" value={qty}
            disabled={bothUsed} placeholder="1" onChange={(e) => setQty(e.target.value)} />
        </label>
        <button type="submit" className="predict-btn" disabled={!!reason || !valid}>Place</button>
        <div className="predict-note small" aria-live="polite">
          {reason ? <span className="muted">{reason}</span>
            : preview ? (
              <span className="muted">
                Target {fmtPrice(preview.tp)} · win <strong style={{ color: GREEN }}>{fmtMoneyDiff(preview.win, 100)}</strong> if reached,
                otherwise settles at today’s close (no stop) · ≈{fmtMoneyDiff(q * entry!, 100).slice(1)} position
              </span>
            ) : msg ? <span className={msg.ok ? 'muted' : 'warn-text'}>{msg.text}</span>
            : <span className="muted">Virtual money · win = target × amount</span>}
        </div>
      </form>

      <div className="bets-head">
        <span className="estimate-label">Your predictions</span>
        <button type="button" className="link-btn" onClick={onOpenHistory}>Full history</button>
      </div>
      {listed.length === 0 ? (
        <p className="muted small bets-empty">No open predictions. Ones you place today show up here.</p>
      ) : (
        <div className="bets-table-wrap">
          <table className="bets-table">
            <thead>
              <tr>
                <th scope="col">Placed</th><th scope="col">Coin</th><th scope="col">Prediction</th><th scope="col">Amount</th>
                <th scope="col">Entry → target</th><th scope="col">Closed</th><th scope="col">Status</th><th scope="col" className="num">Result</th><th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {listed.map((b) => (
                <BetRow key={b.id} b={b} price={liveByCoin[b.coin] ?? null} onCloseBet={onCloseBet} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const REASON = { target: 'target hit', close: 'day close', manual: 'closed by you' } as const;

function BetRow({ b, price, onCloseBet }: {
  b: Bet;
  price: LivePrice | null;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
}) {
  let detail = '';
  let result: number | null = null;
  const sameDayLive = price && price.candle.openTime === b.dayOpen ? price.candle : null;
  if (b.status === 'settled') {
    detail = REASON[b.reason ?? 'close'];
    result = b.pnl ?? 0;
  } else if (sameDayLive) {
    result = pnlAt(b, sameDayLive.close);
  }
  return (
    <tr>
      <td>{fmtLocalDateTime(b.placedAt)}</td>
      <td><strong>{b.coin}</strong></td>
      <td className="mono">{b.side === 'high' ? 'High +' : 'Low −'}{b.target}</td>
      <td className="mono">{fmtQty(b.qty, b.coin)}</td>
      <td className="mono">{fmtPrice(b.entry)} → {fmtPrice(targetPrice(b))}</td>
      <td>{b.status === 'settled' && b.settledAt ? fmtLocalDateTime(b.settledAt) : <span className="muted">—</span>}</td>
      <td><StatusBadge b={b} />{detail && <span className="muted small"> {detail}</span>}</td>
      <td className="num mono" style={{ color: result != null ? tone(result) : undefined }}>
        {result == null ? <span className="muted">—</span> : <>{b.status === 'open' && <span className="muted small">now </span>}{fmtMoneyDiff(result, 100)}</>}
      </td>
      <td className="actions">
        <CloseBetButton b={b} livePrice={sameDayLive && price?.fresh ? sameDayLive.close : null} onClose={onCloseBet} />
      </td>
    </tr>
  );
}
