import { useEffect, useId, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { type Bet, type BetSide, type LivePrice, pnlAt, targetPrice } from '../lib/bets';
import { fmtDuration, fmtLocalDateTime, fmtLocalTime, fmtMoneyDiff, fmtPrice, fmtQty } from '../lib/format';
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
  /** Switch the dashboard to a coin (clicking a coin in the table). */
  onSelectCoin: (coin: CoinId) => void;
  /** Live price per coin (the coin on screen and every coin with an open prediction). */
  liveByCoin: Record<string, LivePrice>;
  /** Typical daily moves from the estimate, shown as hints. */
  typical?: { high: number; low: number } | null;
}) {
  const { coin, live, liveFresh, bets, onPlace, onOpenHistory, onCloseBet, onSelectCoin, liveByCoin, typical } = props;
  const id = useId();
  const [side, setSide] = useState<BetSide>('high');
  const [target, setTarget] = useState('');
  const [qty, setQty] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  // One open High and one open Low per coin at a time: a side with a running bet is locked until it ends.
  const openCoin = live ? bets.filter((b) => b.coin === coin && b.status === 'open' && b.dayClose >= Date.now()) : [];
  const used = { high: openCoin.some((b) => b.side === 'high'), low: openCoin.some((b) => b.side === 'low') };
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
    : bothUsed ? `You have an open High and Low on ${coin}. Close one (or wait for it to end) to bet again.`
    : used[side] ? `You already have an open ${side === 'high' ? 'High' : 'Low'} on ${coin}.` : null;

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
              title={used[s] ? `You have an open ${s === 'high' ? 'High' : 'Low'} on ${coin}` : undefined}>
              {s === 'high' ? 'High' : 'Low'}{used[s] && <span className="seg-done"> · open</span>}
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
                <th scope="col">Coin</th><th scope="col">Prediction</th><th scope="col">Amount</th><th scope="col">Time</th>
                <th scope="col">Entry → hit</th><th scope="col">Status</th><th scope="col" className="num">Result</th><th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {listed.map((b) => (
                <BetRow key={b.id} b={b} price={liveByCoin[b.coin] ?? null} onCloseBet={onCloseBet}
                  onSelectCoin={b.coin === coin ? undefined : onSelectCoin} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const REASON = { target: 'target hit', close: 'day close', manual: 'closed by you' } as const;

function BetRow({ b, price, onCloseBet, onSelectCoin }: {
  b: Bet;
  price: LivePrice | null;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  /** Present when the row's coin isn't the one on screen. */
  onSelectCoin?: (coin: CoinId) => void;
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
  const end = b.status === 'settled' && b.settledAt ? b.settledAt : null;
  const sameDate = end != null && new Date(end).toDateString() === new Date(b.placedAt).toDateString();
  const up = b.side === 'high';
  return (
    <tr>
      <td>
        {onSelectCoin
          ? <button type="button" className="coin-link" onClick={() => onSelectCoin(b.coin)} title={`Show ${b.coin}`}>{b.coin}</button>
          : <strong>{b.coin}</strong>}
      </td>
      <td>
        <span className={`pred-chip ${up ? 'up' : 'down'}`} title={`${up ? 'High' : 'Low'} ${up ? '+' : '−'}${b.target} (target ${fmtPrice(targetPrice(b))})`}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {up ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
          </svg>
          <span className="sr-only">{up ? 'High' : 'Low'} </span>
          <span className="mono">{up ? '+' : '−'}{b.target}</span>
        </span>
      </td>
      <td className="mono">{fmtQty(b.qty, b.coin)}</td>
      <td className="time-cell">
        {fmtLocalDateTime(b.placedAt)} → {end != null ? (sameDate ? fmtLocalTime(end) : fmtLocalDateTime(end)) : <span className="muted">now</span>}
        <span className="muted small"> · {fmtDuration((end ?? Date.now()) - b.placedAt)}</span>
      </td>
      <td className="mono">{fmtPrice(b.entry)} → {b.exitPrice != null && b.status === 'settled' ? fmtPrice(b.exitPrice) : <span className="muted">—</span>}</td>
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
