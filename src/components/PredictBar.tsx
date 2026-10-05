import { useEffect, useId, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { type Bet, type BetSide, type CostSettings, checkTpSl, LEVERAGE_CHOICES, liquidationPrice, targetPrice } from '../lib/bets';
import { fmtBalance, fmtPct, fmtLocalDateTime, fmtMoneyDiff, fmtPrice, fmtQty } from '../lib/format';
import { GREEN, RED } from '../lib/colors';
import { pctRate, tone } from './Positions';

/**
 * "Predict today": pick Buy or Sell, an optional TP and SL distance, an amount in coins and leverage. Entry
 * is the live price at the moment you place it; the position ends at the TP, the SL, liquidation or today's close.
 * My Positions is its own card (MyPositions), below the chart and this ticket.
 */
export function PredictBar(props: {
  coin: CoinId;
  live: Candle | null;
  liveFresh: boolean;
  bets: Bet[];
  onPlace: (side: BetSide, target: number | undefined, qty: number, sl: number | undefined) => string | null;
  /** Typical daily moves from the estimate, shown as hints. */
  typical?: { high: number; low: number } | null;
  /** Fees and funding applied to new predictions. */
  costs: CostSettings;
  /** Leverage for new predictions, and the balance free for new margin. */
  leverage: number;
  onLeverage: (n: number) => void;
  available: number;
}) {
  const { coin, live, liveFresh, bets, onPlace, typical, costs, leverage, onLeverage, available } = props;
  const id = useId();
  const [side, setSide] = useState<BetSide>('high');
  const [target, setTarget] = useState('');
  const [qty, setQty] = useState('');
  const [sl, setSl] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  // One open Buy and one open Sell per coin at a time: a side with a running bet is locked until it ends.
  const openCoin = live ? bets.filter((b) => b.coin === coin && b.status === 'open' && b.dayClose >= Date.now()) : [];
  const used = { high: openCoin.some((b) => b.side === 'high'), low: openCoin.some((b) => b.side === 'low') };
  const bothUsed = used.high && used.low;
  useEffect(() => {
    if (used[side] && !used[side === 'high' ? 'low' : 'high']) setSide(side === 'high' ? 'low' : 'high');
  }, [used.high, used.low, side]);

  // Only the amount is required; TP and SL are optional (empty = none).
  const t = target.trim() === '' ? undefined : Number(target);
  const q = Number(qty);
  const s = sl.trim() === '' ? undefined : Number(sl);
  const valid = q > 0 && (t === undefined || t > 0) && (s === undefined || s > 0);
  const entry = live?.close ?? null;
  const r = costs.on ? costs.rates : null;
  const preview = entry && valid ? (() => {
    const tp = targetPrice({ side, entry, target: t });
    return {
      tp,
      win: tp != null && t ? q * t : null,
      // Win at the TP after the taker fee to open and the maker fee on the TP fill (before funding).
      netWin: tp != null && t && r ? q * t - q * (entry * r.taker + tp * r.maker) : null,
      // Funding per 8 h: longs pay and shorts receive when the rate is positive.
      funding: r ? q * entry * r.funding * (side === 'high' ? -1 : 1) : null,
      // SL: a stop-market order, so taker on the way out.
      sl: s ? { price: side === 'high' ? entry - s : entry + s, loss: -q * s, netLoss: r ? -q * s - q * (entry * r.taker + (side === 'high' ? entry - s : entry + s) * r.taker) : null } : null,
    };
  })() : null;
  // Isolated margin: what this bet would lock, where it gets liquidated, and whether it fits the balance.
  const lev = entry && q > 0 ? (() => {
    const margin = (q * entry) / leverage;
    const fee = r ? q * entry * r.taker : 0;
    const liq = liquidationPrice(side, entry, leverage);
    return {
      margin, fee, liq,
      liqPct: (liq - entry) / entry,
      tooMuch: margin + fee > available + 1e-9,
      // Largest amount that fits: available ÷ (margin + fee per coin).
      maxQty: Math.max(0, available / (entry / leverage + (r ? entry * r.taker : 0))),
    };
  })() : null;

  const reason = live && !live.live
    ? 'Today has closed. Predictions reopen when the new day starts.'
    : !live || !liveFresh ? 'Waiting for the live price…'
    : bothUsed ? `You have an open Buy and Sell on ${coin}. Close one (or wait for it to end) to open another.`
    : used[side] ? `You already have an open ${side === 'high' ? 'Buy' : 'Sell'} on ${coin}.` : null;
  const levelError = entry && valid ? checkTpSl(side, entry, t, s, entry, lev && lev.liq > 0 ? lev.liq : undefined) : null;
  const blocked = !!reason || !valid || !!lev?.tooMuch || !!levelError;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked) return;
    const err = onPlace(side, t, q, s);
    if (err) setMsg({ text: err, ok: false });
    else {
      setMsg({ text: `Order created: ${side === 'high' ? 'Buy' : 'Sell'} ${fmtQty(q, coin)} at ${fmtPrice(entry!)}${t ? ` · TP ${side === 'high' ? '+' : '−'}${t}` : ''}${s ? ` · SL ${side === 'high' ? '−' : '+'}${s}` : ''}.`, ok: true });
      setTarget('');
      setSl('');
      setQty('');
    }
  };

  const dash = <span className="muted">—</span>;
  const note = reason ? <span className="muted">{reason}</span>
    : levelError ? <span className="warn-text">{levelError}</span>
    : lev?.tooMuch ? <span className="warn-text">Not enough balance: needs {fmtBalance(lev.margin + lev.fee)} (margin + fee), available {fmtBalance(available)}. Max ≈{fmtQty(+lev.maxQty.toPrecision(3), coin)} at {leverage}×.</span>
    : msg && (!preview || !msg.ok) ? <span className={msg.ok ? 'ok-text' : 'warn-text'}>{msg.text}</span>
    : <span className="muted">Virtual money · {leverage}× isolated · {r ? `taker ${pctRate(r.taker)}, maker ${pctRate(r.maker)}, funding ${pctRate(r.funding)} / 8 h` : 'no fees'} · no TP/SL hit by the day close? It settles at the close price.</span>;

  return (
    <section className="card predict" aria-label={`Predict today on ${coin}`}>
      <div className="ticket-head">
        <span className="estimate-label">Predict today · {coin}</span>
        <span className="ticket-live">
          {live ? (
            <>
              <span className="ticket-price mono">{fmtPrice(live.close)}</span>
              <span className={`live-dot${liveFresh ? '' : ' stale'}`} aria-hidden="true" />
              <span className="muted small">{liveFresh ? 'live' : 'reconnecting'} · settles {fmtLocalDateTime(live.closeTime + 1)}</span>
            </>
          ) : <span className="muted small">Waiting for the live price…</span>}
        </span>
      </div>

      <form className="ticket" onSubmit={submit}>
        <div className="ticket-sides" role="group" aria-label="Side">
          {(['high', 'low'] as const).map((sd) => (
            <button key={sd} type="button" className={`side-btn ${sd}`} aria-pressed={side === sd} disabled={used[sd]} onClick={() => setSide(sd)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {sd === 'high' ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
              </svg>
              <span className="side-name">{sd === 'high' ? 'Buy' : 'Sell'}</span>
              <span className="side-sub">{used[sd] ? 'open on ' + coin : sd === 'high' ? 'long · profits if it rises' : 'short · profits if it falls'}</span>
            </button>
          ))}
        </div>

        <div className="ticket-fields">
          <label className="predict-field" htmlFor={`${id}-t`}>
            <span className="field-label">TP {side === 'high' ? '+' : '−'} <span className="dim">optional</span></span>
            <input id={`${id}-t`} className="predict-input mono" inputMode="decimal" type="number" min="0" step="any" value={target}
              disabled={bothUsed} placeholder={typical ? `none · typ. ${side === 'high' ? typical.high : typical.low}` : 'none'}
              onChange={(e) => setTarget(e.target.value)} />
          </label>
          <label className="predict-field" htmlFor={`${id}-s`}>
            <span className="field-label">SL {side === 'high' ? '−' : '+'} <span className="dim">optional</span></span>
            <input id={`${id}-s`} className="predict-input mono" inputMode="decimal" type="number" min="0" step="any" value={sl}
              disabled={bothUsed} placeholder="none" onChange={(e) => setSl(e.target.value)} />
          </label>
          <label className="predict-field" htmlFor={`${id}-q`}>
            <span className="field-label">Amount {coin}</span>
            <input id={`${id}-q`} className="predict-input mono" inputMode="decimal" type="number" min="0" step="any" value={qty}
              disabled={bothUsed} placeholder="1" onChange={(e) => setQty(e.target.value)} />
          </label>
          <label className="predict-field" htmlFor={`${id}-l`}>
            <span className="field-label">Leverage</span>
            <select id={`${id}-l`} className="select predict-lev mono" value={leverage} disabled={bothUsed}
              onChange={(e) => onLeverage(Number(e.target.value))}>
              {LEVERAGE_CHOICES.map((n) => <option key={n} value={n}>{n}×</option>)}
            </select>
          </label>
          <button type="submit" className={`place-btn ${side}`} disabled={blocked}>Create Order</button>
        </div>

        <dl className="ticket-summary">
          <div><dt>Value</dt><dd className="mono">{entry && q > 0 ? fmtBalance(q * entry) : dash}</dd></div>
          <div><dt>Margin</dt><dd className="mono">{lev ? <>{fmtBalance(lev.margin)} <span className="dim">{leverage}×</span></> : dash}</dd></div>
          <div><dt>Liq. price</dt><dd className="mono">{lev ? (lev.liq > 0 ? <>{fmtPrice(lev.liq)} <span className="dim">{fmtPct(lev.liqPct)}</span></> : 'none') : dash}</dd></div>
          <div><dt>Fee open</dt><dd className="mono">{lev && r ? fmtMoneyDiff(-lev.fee, 100) : dash}</dd></div>
          <div><dt>Win at TP</dt><dd className="mono">{preview?.win != null
            ? <><span style={{ color: GREEN }}>{fmtMoneyDiff(preview.win, 100)}</span>{preview.netWin != null && <span className="dim"> {fmtMoneyDiff(preview.netWin, 100)} net</span>}</>
            : preview ? <span className="muted">no TP</span> : dash}</dd></div>
          <div><dt>Loss at SL</dt><dd className="mono">{preview?.sl
            ? <><span style={{ color: RED }}>{fmtMoneyDiff(preview.sl.loss, 100)}</span>{preview.sl.netLoss != null && <span className="dim"> {fmtMoneyDiff(preview.sl.netLoss, 100)} net</span>}</>
            : preview ? <span className="muted">no SL</span> : dash}</dd></div>
          <div><dt>Funding / 8 h</dt><dd className="mono">{preview?.funding != null ? <span style={{ color: tone(preview.funding) }}>{fmtMoneyDiff(preview.funding, 100)}</span> : dash}</dd></div>
          <div><dt>Available</dt><dd className="mono" style={{ color: lev?.tooMuch ? '#f0883e' : undefined }}>{fmtBalance(available)}</dd></div>
        </dl>
        <div className="predict-note small" aria-live="polite">{note}</div>
      </form>

    </section>
  );
}
