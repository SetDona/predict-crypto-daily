import { memo, useEffect, useId, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { type Bet, type BetSide, type CostSettings, type HitPreview, checkTpSl, distanceForNet, hitPreview, LEVERAGE_CHOICES, liquidationPrice, roundTripFees } from '../lib/bets';
import { fmtBalance, fmtPct, fmtLocalDateTime, fmtMoneyDiff, fmtPrice, fmtQty } from '../lib/format';
import { pctRate, tone } from './Positions';

/**
 * "Predict today": pick Buy or Sell, then a Limit or Market order, an optional TP and SL distance, an amount in
 * coins and leverage. Market: the entry is the live price at the moment you place it. Limit: you set the entry price
 * (a Buy below the price now, a Sell above) and the order waits until the price reaches it (or you cancel it).
 * The position ends at the TP, the SL, liquidation, or when you close it; it does not end at the day close.
 * My Positions is its own card (MyPositions), below the chart and this ticket.
 */
export const PredictBar = memo(function PredictBar(props: {
  coin: CoinId;
  live: Candle | null;
  liveFresh: boolean;
  bets: Bet[];
  /** Place an order; `limit` = the entry price of a limit order (omit for market). Returns an error or null. */
  onPlace: (side: BetSide, target: number | undefined, qty: number, sl: number | undefined, limit?: number) => string | null;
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
  const [orderType, setOrderTypeState] = useState<OrderType>(() => loadOrderType());
  const setOrderType = (t: OrderType) => { setOrderTypeState(t); saveOrderType(t); setMsg(null); };
  const [price, setPrice] = useState('');
  // A limit price belongs to one coin: start empty when the coin changes.
  useEffect(() => setPrice(''), [coin]);
  const isLimit = orderType === 'limit';

  // One open Buy and one open Sell per coin at a time (a waiting limit order counts): that side is locked until it ends.
  const openCoin = live ? bets.filter((b) => b.coin === coin && (b.status === 'open' || b.status === 'pending')) : [];
  const used = { high: openCoin.some((b) => b.side === 'high'), low: openCoin.some((b) => b.side === 'low') };
  const usedLabel = (sd: BetSide) => (openCoin.find((b) => b.side === sd)?.status === 'pending' ? 'order waiting on ' : 'open on ') + coin;
  const bothUsed = used.high && used.low;
  useEffect(() => {
    if (used[side] && !used[side === 'high' ? 'low' : 'high']) setSide(side === 'high' ? 'low' : 'high');
  }, [used.high, used.low, side]);

  // Only the amount is required; TP and SL are optional (empty = none). Both are entered in DOLLARS: the profit you
  // want at the TP and the most you accept to lose at the SL, after fees. They become price distances below.
  const tUsd = target.trim() === '' ? undefined : Number(target);
  const q = Number(qty);
  const sUsd = sl.trim() === '' ? undefined : Number(sl);
  const lp = price.trim() === '' ? undefined : Number(price);
  const now = live?.close ?? null;
  // Entry: the live price for a market order, your price for a limit order.
  const entry = isLimit ? (lp && lp > 0 ? lp : null) : now;
  const r = costs.on ? costs.rates : null;
  // Opening fee rate: a limit order rests on the book until the price comes to it (maker); a market order is taker.
  const openRate = r ? (isLimit ? r.maker : r.taker) : 0;
  const hitIn = entry && q > 0 ? { side, entry, qty: q, leverage, openRate, rates: r } : null;
  // $ → price distance from the entry (what the engine stores): where the position nets exactly that much.
  const t = hitIn && tUsd !== undefined ? distanceForNet(hitIn, 'tp', tUsd) ?? undefined : undefined;
  const s = hitIn && sUsd !== undefined ? distanceForNet(hitIn, 'sl', sUsd) ?? undefined : undefined;
  // An SL in dollars has to be bigger than the fees alone (you pay those even if the price doesn't move).
  const slFees = hitIn ? roundTripFees(hitIn, 'sl') : 0;
  const slTooSmall = hitIn != null && sUsd !== undefined && sUsd > 0 && s === undefined;
  const valid = q > 0 && (tUsd === undefined || (tUsd > 0 && t !== undefined)) && (sUsd === undefined || (sUsd > 0 && s !== undefined))
    && (!isLimit || (lp !== undefined && lp > 0));
  // Where the limit sits against the price now, and whether it's on the right side (a Buy below, a Sell above).
  const limitGap = isLimit && entry && now ? (entry - now) / now : null;
  const limitWrongSide = limitGap != null && (side === 'high' ? limitGap >= 0 : limitGap <= 0);
  const setLimitPct = (pct: number) => now && setPrice(String(+(now * (1 + pct)).toPrecision(6)));
  // What a TP / SL hit would pay (the same math settlement uses), as soon as the entry and an amount are known.
  const hits = {
    tp: hitIn && t && t > 0 ? hitPreview(hitIn, 'tp', t) : null,
    sl: hitIn && s && s > 0 ? hitPreview(hitIn, 'sl', s) : null,
  };
  // Funding per 8 h: longs pay and shorts receive when the rate is positive.
  const funding = hitIn && r ? q * entry! * r.funding * (side === 'high' ? -1 : 1) : null;
  const preview = entry && valid;
  // Why the TP / SL result can't be shown yet.
  const missing = !entry ? (isLimit ? 'Enter the limit price to see the result.' : 'Waiting for the live price…') : 'Enter an amount to see the result.';
  // Isolated margin: what this bet would lock, where it gets liquidated, and whether it fits the balance.
  const lev = entry && q > 0 ? (() => {
    const margin = (q * entry) / leverage;
    const fee = q * entry * openRate;
    const liq = liquidationPrice(side, entry, leverage);
    return {
      margin, fee, liq,
      liqPct: (liq - entry) / entry,
      tooMuch: margin + fee > available + 1e-9,
      // Largest amount that fits: available ÷ (margin + fee per coin).
      maxQty: Math.max(0, available / (entry / leverage + entry * openRate)),
    };
  })() : null;

  const reason = live && !live.live
    ? 'Today has closed. Predictions reopen when the new day starts.'
    : !live || !liveFresh ? 'Waiting for the live price…'
    : bothUsed ? `You have an open Buy and Sell on ${coin}. Close one (or wait for it to end) to open another.`
    : used[side] ? `You already have an open ${side === 'high' ? 'Buy' : 'Sell'} on ${coin}.` : null;
  const levelError = slTooSmall
    ? `An SL of ${fmtBalance(sUsd!)} is less than the fees alone (${fmtBalance(slFees)} to open and close). Enter a bigger loss, or no SL.`
    : limitWrongSide
    ? `A ${side === 'high' ? 'Buy' : 'Sell'} limit must be ${side === 'high' ? 'below' : 'above'} the price now (${fmtPrice(now!)}), or it would fill at once. Use Market for that.`
    : entry && valid ? checkTpSl(side, entry, t, s, entry, lev && lev.liq > 0 ? lev.liq : undefined, isLimit ? 'the limit price' : 'the price now') : null;
  const blocked = !!reason || !valid || !!lev?.tooMuch || !!levelError;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked) return;
    const err = onPlace(side, t, q, s, isLimit ? lp : undefined);
    if (err) setMsg({ text: err, ok: false });
    else {
      const levels = `${hits.tp ? ` · TP ${fmtPrice(hits.tp.price)} (${fmtMoneyDiff(hits.tp.net, 100)})` : ''}${hits.sl ? ` · SL ${fmtPrice(hits.sl.price)} (${fmtMoneyDiff(hits.sl.net, 100)})` : ''}`;
      setMsg({
        text: isLimit
          ? `Limit order placed: ${side === 'high' ? 'Buy' : 'Sell'} ${fmtQty(q, coin)} at ${fmtPrice(entry!)}${levels}. It waits for the price until ${fmtLocalDateTime(live!.closeTime + 1)}.`
          : `Order created: ${side === 'high' ? 'Buy' : 'Sell'} ${fmtQty(q, coin)} at ${fmtPrice(entry!)}${levels}.`,
        ok: true,
      });
      setTarget('');
      setSl('');
      setQty('');
      setPrice('');
    }
  };

  const dash = <span className="muted">—</span>;
  // Largest amount that fits, rounded DOWN to 3 significant digits (rounding up could tip it over the balance).
  const maxFit = lev && lev.maxQty > 0 ? (() => {
    const step = 10 ** (Math.floor(Math.log10(lev.maxQty)) - 2);
    return +(Math.floor(lev.maxQty / step) * step).toPrecision(12);
  })() : 0;
  // Why the button is disabled (or what just happened), shown right under the button so it's never out of sight.
  // A fresh "Order created" wins over the lock note it may have caused (e.g. both sides now used).
  const alert = msg?.ok && !preview ? <span className="ok-text">{msg.text}</span>
    : reason ? <span className="muted">{reason}</span>
    : levelError ? <span className="warn-text">{levelError}</span>
    : lev?.tooMuch ? (
      <span className="warn-text">
        Not enough balance: needs {fmtBalance(lev.margin + lev.fee)} (margin {fmtBalance(lev.margin)} + fee {fmtBalance(lev.fee)}), available {fmtBalance(available)}.
        {maxFit > 0 && <> Max at {leverage}× ≈ {fmtQty(maxFit, coin)}. <button type="button" className="link-btn inline-link" onClick={() => setQty(String(maxFit))}>Use max</button></>}
        {' '}Or lower the amount / raise the leverage.
      </span>
    )
    : msg && (!preview || !msg.ok) ? <span className={msg.ok ? 'ok-text' : 'warn-text'}>{msg.text}</span>
    : null;
  // The standing explanation at the bottom of the ticket.
  const note = isLimit ? <span className="muted">Virtual money · {leverage}× isolated · a limit order reserves its margin while it waits, fills at your price (maker {r ? pctRate(r.maker) : '0%'}) and waits until the price comes or you cancel it.</span>
    : <span className="muted">Virtual money · {leverage}× isolated · {r ? `taker ${pctRate(r.taker)}, maker ${pctRate(r.maker)}, funding ${pctRate(r.funding)} / 8 h` : 'no fees'} · stays open (funding every 8 h) until TP/SL, liquidation or you close it.</span>;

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
              <span className="side-sub">{used[sd] ? usedLabel(sd) : sd === 'high' ? 'long · profits if it rises' : 'short · profits if it falls'}</span>
            </button>
          ))}
        </div>

        {/* Order type, like Binance: Limit (you set the entry price) | Market (now, at the live price). */}
        <div className="order-tabs" role="tablist" aria-label="Order type">
          {(['limit', 'market'] as const).map((ot) => (
            <button key={ot} type="button" role="tab" className="order-tab" aria-selected={orderType === ot} onClick={() => setOrderType(ot)}>
              {ot === 'limit' ? 'Limit' : 'Market'}
            </button>
          ))}
        </div>

        <div className="ticket-fields">
          {isLimit && (
            <div className="predict-field ticket-price-field">
              <label className="field-label" htmlFor={`${id}-p`}>Price USDT <span className="dim">your entry</span></label>
              <div className="price-row">
                <input id={`${id}-p`} className="predict-input mono" inputMode="decimal" type="number" min="0" step="any" value={price}
                  disabled={bothUsed} placeholder={now ? fmtPrice(now) : 'price'} onChange={(e) => setPrice(e.target.value)} />
                {/* Quick prices from the price now: below it for a Buy, above it for a Sell. */}
                <div className="price-chips" role="group" aria-label="Set the price from the price now">
                  {[0.005, 0.01, 0.02].map((p) => {
                    const pct = side === 'high' ? -p : p;
                    return <button key={p} type="button" className="price-chip mono" disabled={!now || bothUsed} onClick={() => setLimitPct(pct)}>{pct > 0 ? '+' : '−'}{p * 100}%</button>;
                  })}
                </div>
              </div>
              <span className={`small ${limitWrongSide ? 'warn-text' : 'muted'}`}>
                {limitGap == null ? (side === 'high' ? 'A Buy limit waits below the price now.' : 'A Sell limit waits above the price now.')
                  : limitWrongSide ? `${side === 'high' ? 'Above' : 'Below'} the price now: it would fill at once.`
                  : `Fills when ${coin} ${side === 'high' ? 'drops' : 'rises'} ${fmtPct(Math.abs(limitGap)).replace(/^[+−-]/, '')} to ${fmtPrice(entry!)}.`}
              </span>
            </div>
          )}
          <label className="predict-field" htmlFor={`${id}-t`}>
            <span className="field-label">TP profit $ <span className="dim">optional</span></span>
            <input id={`${id}-t`} className="predict-input mono" inputMode="decimal" type="number" min="0" step="any" value={target}
              disabled={bothUsed} placeholder={typical && q > 0 ? `none · typ. ${+(q * (side === 'high' ? typical.high : typical.low)).toPrecision(2)}` : 'none'}
              onChange={(e) => setTarget(e.target.value)} />
          </label>
          <label className="predict-field" htmlFor={`${id}-s`}>
            <span className="field-label">SL loss $ <span className="dim">optional</span></span>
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
          <button type="submit" className={`place-btn ${side}`} disabled={blocked}>{isLimit ? 'Place Limit Order' : 'Create Order'}</button>
        </div>
        {((tUsd ?? 0) > 0 || ((sUsd ?? 0) > 0 && !slTooSmall)) && (
          <div className="hit-panel" aria-live="polite">
            {(tUsd ?? 0) > 0 ? <HitBox kind="tp" hit={hits.tp} entry={entry} missing={missing} /> : null}
            {(sUsd ?? 0) > 0 && !slTooSmall ? <HitBox kind="sl" hit={hits.sl} entry={entry} missing={missing} /> : null}
          </div>
        )}
        {alert && <div className="ticket-alert small" role="status" aria-live="polite">{alert}</div>}

        <dl className="ticket-summary">
          <div><dt>Value</dt><dd className="mono">{entry && q > 0 ? fmtBalance(q * entry) : dash}</dd></div>
          <div><dt>Margin</dt><dd className="mono">{lev ? <>{fmtBalance(lev.margin)} <span className="dim">{leverage}×</span></> : dash}</dd></div>
          <div><dt>Liq. price</dt><dd className="mono">{lev ? (lev.liq > 0 ? <>{fmtPrice(lev.liq)} <span className="dim">{fmtPct(lev.liqPct)}</span></> : 'none') : dash}</dd></div>
          <div><dt>Fee open{r ? <span className="dim"> · {isLimit ? 'maker' : 'taker'}</span> : null}</dt><dd className="mono">{lev && r ? fmtMoneyDiff(-lev.fee, 100) : dash}</dd></div>
          <div><dt>Funding / 8 h</dt><dd className="mono">{funding != null ? <span style={{ color: tone(funding) }}>{fmtMoneyDiff(funding, 100)}</span> : dash}</dd></div>
          <div><dt>Available</dt><dd className="mono" style={{ color: lev?.tooMuch ? '#f0883e' : undefined }}>{fmtBalance(available)}</dd></div>
        </dl>
        <div className="predict-note small">{note}</div>
      </form>

    </section>
  );
});

/**
 * "If the TP / SL is hit": the price it sits at (and how far that is), what the wallet gets after both fees (the
 * dollars you typed), and that as a % of the margin, so leverage shows: the same dollars are a bigger % of a smaller margin.
 */
function HitBox({ kind, hit, entry, missing }: { kind: 'tp' | 'sl'; hit: HitPreview | null; entry: number | null; missing: string }) {
  const label = kind === 'tp' ? 'If TP hits' : 'If SL hits';
  if (!hit || !entry) {
    return (
      <div className={`hit-box ${kind}`}>
        <div className="hit-head"><span className="hit-label">{label}</span></div>
        <div className="muted small">{missing}</div>
      </div>
    );
  }
  const move = (hit.price - entry) / entry;
  return (
    <div className={`hit-box ${kind}`}>
      <div className="hit-head">
        <span className="hit-label">{label}</span>
        <span className="mono small">at {fmtPrice(hit.price)} <span className="dim">{fmtPct(move)}</span></span>
      </div>
      <div className="hit-main">
        <span className="hit-net mono" style={{ color: tone(hit.net) }}>{fmtMoneyDiff(hit.net, 100)}</span>
        {hit.roe != null && <span className="hit-roe mono" style={{ color: tone(hit.net) }}>{fmtPct(hit.roe)} <span className="dim">of margin</span></span>}
      </div>
      <div className="hit-calc dim small mono">
        <span>move {fmtMoneyDiff(hit.gross, 100)}</span> · <span>fees {fmtMoneyDiff(-hit.fees, 100)}</span> · <span>margin {fmtBalance(hit.margin)}</span> · <span>before funding</span>
      </div>
    </div>
  );
}

// ---- order type (remembered per browser) ----
type OrderType = 'limit' | 'market';
const ORDER_TYPE_KEY = 'pcd.orderType.v1';
function loadOrderType(): OrderType {
  try {
    return localStorage.getItem(ORDER_TYPE_KEY) === 'limit' ? 'limit' : 'market';
  } catch {
    return 'market';
  }
}
function saveOrderType(t: OrderType) {
  try {
    localStorage.setItem(ORDER_TYPE_KEY, t);
  } catch {
    // not saved; the choice still works for this session
  }
}
