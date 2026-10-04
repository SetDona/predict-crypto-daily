import { useEffect, useId, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { type Bet, type BetSide, type CostSettings, type LivePrice, costsAt, FUNDING_PERIOD_MS, LEVERAGE_CHOICES, liquidationPrice, openFeeOf, targetPrice } from '../lib/bets';
import { fmtBalance, fmtDuration, fmtPct, fmtLocalDateTime, fmtLocalTime, fmtMoneyDiff, fmtPrice, fmtQty } from '../lib/format';
import { GREEN, RED } from '../lib/colors';
import { StatusBadge } from './StatusBadge';
import { CloseBetButton } from './CloseBetButton';
import { CalcTip, type CalcLine } from './CalcTip';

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
  /** Fees and funding applied to new predictions. */
  costs: CostSettings;
  /** Leverage for new predictions, and the balance free for new margin. */
  leverage: number;
  onLeverage: (n: number) => void;
  available: number;
}) {
  const { coin, live, liveFresh, bets, onPlace, onOpenHistory, onCloseBet, onSelectCoin, liveByCoin, typical, costs, leverage, onLeverage, available } = props;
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
  const r = costs.on ? costs.rates : null;
  const preview = entry && valid ? (() => {
    const tp = targetPrice({ side, entry, target: t });
    return {
      tp,
      win: q * t,
      // Win at the target after the taker fee to open and the maker fee on the target fill (before funding).
      netWin: r ? q * t - q * (entry * r.taker + tp * r.maker) : null,
      // Funding per 8 h: longs pay and shorts receive when the rate is positive.
      funding: r ? q * entry * r.funding * (side === 'high' ? -1 : 1) : null,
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
    : bothUsed ? `You have an open High and Low on ${coin}. Close one (or wait for it to end) to bet again.`
    : used[side] ? `You already have an open ${side === 'high' ? 'High' : 'Low'} on ${coin}.` : null;
  const blocked = !!reason || !valid || !!lev?.tooMuch;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked) return;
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
        <label className="predict-field" htmlFor={`${id}-l`}>
          <span className="muted small">Leverage</span>
          <select id={`${id}-l`} className="select predict-lev mono" value={leverage} disabled={bothUsed}
            onChange={(e) => onLeverage(Number(e.target.value))}>
            {LEVERAGE_CHOICES.map((n) => <option key={n} value={n}>{n}×</option>)}
          </select>
        </label>
        <button type="submit" className="predict-btn" disabled={blocked}>Place</button>
        <div className="predict-note small" aria-live="polite">
          {reason ? <span className="muted">{reason}</span>
            : preview ? (
              <span className="muted">
                Target {fmtPrice(preview.tp)} · win <strong style={{ color: GREEN }}>{fmtMoneyDiff(preview.win, 100)}</strong>
                {preview.netWin != null && <> (<strong style={{ color: tone(preview.netWin) }}>{fmtMoneyDiff(preview.netWin, 100)}</strong> after fees)</>} if reached,
                otherwise settles at today’s close (no stop) · ≈{fmtMoneyDiff(q * entry!, 100).slice(1)} position
                {preview.funding != null && preview.funding !== 0 && <> · funding {fmtMoneyDiff(preview.funding, 100)} per 8 h</>}
                {lev && (
                  <span className={`lev-line${lev.tooMuch ? ' warn-text' : ''}`}>
                    {lev.tooMuch
                      ? <>Not enough balance: needs {fmtBalance(lev.margin + lev.fee)} (margin + fee), available {fmtBalance(available)} · max ≈{fmtQty(+lev.maxQty.toPrecision(3), coin)} at {leverage}×</>
                      : <>Margin <strong>{fmtBalance(lev.margin)}</strong> at {leverage}× · liquidation{' '}
                        {lev.liq > 0 ? <><strong>{fmtPrice(lev.liq)}</strong> ({fmtPct(lev.liqPct)})</> : 'none (1× long)'}
                        {' '}· available {fmtBalance(available)}</>}
                  </span>
                )}
              </span>
            ) : msg ? <span className={msg.ok ? 'muted' : 'warn-text'}>{msg.text}</span>
            : <span className="muted">
              Virtual money · {fmtBalance(available)} available · {leverage}× isolated · win = target × amount
              {r ? ` · futures costs: taker ${pctRate(r.taker)}, maker ${pctRate(r.maker)}, funding ${pctRate(r.funding)} / 8 h` : ' · no fees'}
            </span>}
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
                <th scope="col">Entry → hit</th><th scope="col">Status</th><th scope="col" className="num">Fee open</th><th scope="col" className="num">Fee close</th><th scope="col" className="num">Funding</th><th scope="col" className="num">Result</th><th scope="col"><span className="sr-only">Actions</span></th>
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

const cents = (v: number) => Math.round(v * 100) / 100;

const REASON = { target: 'target hit', close: 'day close', manual: 'closed by you', liquidated: 'liquidated' } as const;

export const pctRate = (v: number) => `${+(v * 100).toFixed(4)}%`;

/** "fees −$1.68 · funding −$0.24" under a result; nothing for bets without costs. */
export function CostLine({ fees, funding }: { fees: number; funding: number }) {
  return (
    <span className="cost-line muted">
      fees {fmtMoneyDiff(-fees, 100)}{Math.abs(funding) >= 0.005 && <> · funding {fmtMoneyDiff(funding, 100)}</>}
    </span>
  );
}

function BetRow({ b, price, onCloseBet, onSelectCoin }: {
  b: Bet;
  price: LivePrice | null;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  /** Present when the row's coin isn't the one on screen. */
  onSelectCoin?: (coin: CoinId) => void;
}) {
  let detail = '';
  let result: number | null = null;
  let costs: { fees: number; funding: number; estimate: boolean } | null = null;
  const sameDayLive = price && price.candle.openTime === b.dayOpen ? price.candle : null;
  const openFee = openFeeOf(b);
  if (b.status === 'settled') {
    detail = REASON[b.reason ?? 'close'];
    result = b.pnl ?? 0;
    if (b.rates) costs = { fees: b.fees ?? 0, funding: b.funding ?? 0, estimate: false };
  } else if (sameDayLive) {
    // "If you closed now": a market close, so the exit fee is taker.
    const c = costsAt(b, sameDayLive.close, Date.now());
    result = c.net;
    if (b.rates) costs = { fees: c.fees, funding: c.funding, estimate: true };
  } else if (b.rates) {
    // No live price yet: the opening fee is known, and funding so far doesn't depend on the price.
    costs = { fees: openFee, funding: costsAt(b, b.entry, Date.now()).funding, estimate: false };
  }
  // Funding: received (+) or paid (−) so far; for open bets, when the next one is and how much it would be.
  const nextFunding = (Math.floor(Date.now() / FUNDING_PERIOD_MS) + 1) * FUNDING_PERIOD_MS;
  const perPeriod = b.rates ? b.qty * b.entry * b.rates.funding * (b.side === 'high' ? -1 : 1) : 0;
  const fundingTitle = !b.rates ? 'Placed before funding was charged'
    : b.status === 'settled'
      ? `Funding while open (00:00, 08:00, 16:00 UTC): ${fmtMoneyDiff(b.funding ?? 0, 100)}`
      : nextFunding <= b.dayClose
        ? `Next funding ${fmtLocalTime(nextFunding)}: ${fmtMoneyDiff(perPeriod, 100)} (${b.side === 'high' ? 'long pays' : 'short receives'} ${pctRate(b.rates.funding)} of ${fmtBalance(b.qty * b.entry)})`
        : 'No more funding before this bet settles';
  // Fee open: taker on the entry value. Fee close: maker on a target fill, taker otherwise, none when liquidated;
  // while open, what closing now (taker) would cost.
  const closeFee = !b.rates || b.reason === 'liquidated' ? null
    : b.status === 'settled' ? (b.exitPrice ?? b.entry) * b.qty * (b.reason === 'target' ? b.rates.maker : b.rates.taker)
    : null; // open: not charged until the bet closes
  const r = b.rates;
  // Step-by-step calculations shown on hover: price × amount = value; value × rate = fee.
  const feeLines = (priceLabel: string, price: number, rate: number, rateLabel: string, feeLabel: string): CalcLine[] => [
    { label: priceLabel, value: fmtPrice(price) },
    { op: '×', label: 'Amount', value: fmtQty(b.qty, b.coin) },
    { op: '=', label: 'Position value', value: fmtBalance(price * b.qty), result: true },
    { op: '×', label: rateLabel, value: pctRate(rate) },
    { op: '=', label: feeLabel, value: fmtBalance(cents(price * b.qty * rate)), result: true },
  ];
  const totalLines = (close: number, label: string): CalcLine[] => [
    { label: 'Fee open', value: fmtBalance(cents(openFee)), space: true },
    { op: '+', label, value: fmtBalance(cents(close)) },
    // Added from the rounded amounts shown, so the lines add up exactly.
    { op: '=', label: b.status === 'open' ? 'Total if closed now' : 'Total fees', value: fmtBalance(cents(openFee) + cents(close)), result: true },
  ];
  const livePrice = sameDayLive?.close ?? null;
  const closeTip: { title: string; lines: CalcLine[]; note?: string } | null = !r ? null
    : b.reason === 'liquidated'
      ? { title: 'Fee close · none (liquidated)', lines: [{ label: 'Margin lost instead', value: fmtBalance(b.margin ?? 0) }, ...totalLines(0, 'Fee close')],
          note: 'A liquidation has no closing trade of yours, so there is no closing fee; the whole margin is lost.' }
    : b.status === 'settled'
      ? (() => {
          const maker = b.reason === 'target';
          const exit = b.exitPrice ?? b.entry;
          const rate = maker ? r.maker : r.taker;
          return {
            title: `Fee close · ${maker ? 'maker' : 'taker'} ${pctRate(rate)}`,
            lines: [...feeLines('Exit price', exit, rate, maker ? 'Maker fee' : 'Taker fee', 'Fee close'), ...totalLines(exit * b.qty * rate, 'Fee close')],
            note: maker ? 'The target filled as a limit take-profit, so the cheaper maker rate applies.'
              : b.reason === 'manual' ? 'You closed it with a market order (taker).' : 'Closed at the end of the day with a market order (taker).',
          };
        })()
    : {
        // Still open: nothing charged yet. Show what it will be, depending on how the bet ends.
        title: 'Fee close · charged when the bet closes',
        lines: [
          { label: `If the target fills (maker ${pctRate(r.maker)})`, value: fmtBalance(cents(targetPrice(b) * b.qty * r.maker)) },
          ...(livePrice != null ? [{ label: `If closed now (taker ${pctRate(r.taker)})`, value: fmtBalance(cents(livePrice * b.qty * r.taker)) }] : []),
        ],
        note: 'The amount shows in this column once the bet closes. The “now” result already counts the fee for closing now.',
      };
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
      <td className="mono" title={b.leverage ? `Margin ${fmtBalance(b.margin ?? 0)} · liquidation ${b.liqPrice ? fmtPrice(b.liqPrice) : 'none'}` : undefined}>
        {fmtQty(b.qty, b.coin)}
        {b.leverage && <span className="cost-line">{b.leverage}× · liq {b.liqPrice ? fmtPrice(b.liqPrice) : '—'}</span>}
      </td>
      <td className="time-cell">
        {fmtLocalDateTime(b.placedAt)} → {end != null ? (sameDate ? fmtLocalTime(end) : fmtLocalDateTime(end)) : <span className="muted">now</span>}
        <span className="muted small"> · {fmtDuration((end ?? Date.now()) - b.placedAt)}</span>
      </td>
      <td className="mono">{fmtPrice(b.entry)} → {b.exitPrice != null && b.status === 'settled' ? fmtPrice(b.exitPrice) : <span className="muted">—</span>}</td>
      <td><StatusBadge b={b} />{detail && <span className="muted small"> {detail}</span>}</td>
      <td className="num mono fee-cell">
        {r ? (
          <CalcTip title={`Fee open · taker ${pctRate(r.taker)}`} lines={feeLines('Entry price', b.entry, r.taker, 'Taker fee', 'Fee open')}
            note="Charged when the bet opened (a market order, so taker).">
            {fmtMoneyDiff(-openFee, 100)}
          </CalcTip>
        ) : <span className="muted" title="Placed before fees were charged">—</span>}
      </td>
      <td className="num mono fee-cell">
        {closeFee != null && closeTip ? (
          <CalcTip title={closeTip.title} lines={closeTip.lines} note={closeTip.note}>
            {b.status === 'open' && <span className="small">now </span>}{fmtMoneyDiff(-closeFee, 100)}
          </CalcTip>
        ) : closeTip ? (
          <CalcTip title={closeTip.title} lines={closeTip.lines} note={closeTip.note}><span className="muted">—</span></CalcTip>
        ) : (
          <span className="muted" title={!r ? 'Placed before fees were charged' : 'Waiting for the live price'}>—</span>
        )}
      </td>
      <td className="num mono fee-cell" title={fundingTitle}>
        {costs ? fmtMoneyDiff(costs.funding, 100) : <span className="muted">—</span>}
      </td>
      <td className="num mono" style={{ color: result != null ? tone(result) : undefined }}>
        {result == null ? <span className="muted">—</span> : <>{b.status === 'open' && <span className="muted small">now </span>}{fmtMoneyDiff(result, 100)}</>}
      </td>
      <td className="actions">
        <CloseBetButton b={b} livePrice={sameDayLive && price?.fresh ? sameDayLive.close : null} onClose={onCloseBet} />
      </td>
    </tr>
  );
}
