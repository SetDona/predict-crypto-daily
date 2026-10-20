import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_START, costsAt, hitInputOf, hitPreview, livePriceOf, openTotals, stopPrice, FUTURES_RATES, isValidStart, summarize, targetPrice, type Bet, type CostRates, type CostSettings, type LivePrice, type OpenTotals, type WalletSummary } from '../lib/bets';
import { fmtBalance, fmtLocalDateTime, fmtMoneyDiff, fmtPrice, fmtQty, fmtUsd, formatMoney } from '../lib/format';
import { formatDayUTC } from '../lib/dates';
import { GREEN, RED } from '../lib/colors';
import { StatusBadge } from './StatusBadge';
import { CloseBetButton } from './CloseBetButton';
import { CostLine, pctRate, REASON } from './Positions';

const tone = (v: number) => (v > 0 ? GREEN : v < 0 ? RED : undefined);

/**
 * The wallet's three numbers, like Binance, all from the same calculation as My Positions:
 * - balance: start + closed results (what's actually settled)
 * - open: the open positions' "≈ total if closed now", the sum of the Total column
 * - equity = balance + open: what the wallet would hold if everything were closed now
 */
export function walletNow(bets: Bet[], start: number, liveByCoin: Record<string, LivePrice>): { s: WalletSummary; open: OpenTotals; equity: number } {
  const s = summarize(bets, start);
  const open = openTotals(bets, (b) => livePriceOf(b, liveByCoin));
  return { s, open, equity: Math.round((s.balance + open.unrealized) * 100) / 100 };
}

/** Header button: equity (balance + open positions now), and the open positions' result next to it. */
export function WalletButton({ bets, start, liveByCoin, onOpen }: { bets: Bet[]; start: number; liveByCoin: Record<string, LivePrice>; onOpen: () => void }) {
  const { s, open, equity } = walletNow(bets, start, liveByCoin);
  const hasOpen = s.open > 0;
  const tip = hasOpen
    ? `Balance ${fmtBalance(s.balance)} (closed trades) ${open.unrealized >= 0 ? '+' : '−'} open positions ≈ ${fmtBalance(Math.abs(open.unrealized))} = ${fmtBalance(equity)} if you closed everything now. Available ${fmtBalance(s.available)}.`
    : `Balance ${fmtBalance(s.balance)} · started at ${fmtBalance(start)} · result ${formatMoney(s.pnl)}`;
  return (
    <button type="button" className="wallet-btn" onClick={onOpen} aria-haspopup="dialog" title={tip}>
      <span className="wallet-label">Wallet</span>
      <span className="mono wallet-balance" style={{ color: tone(equity - start) }}>{hasOpen && open.priced > 0 ? '≈ ' : ''}{fmtBalance(equity)}</span>
      {s.open + s.pending > 0 && (
        <span className="wallet-open">
          {hasOpen ? <>{s.open} open{open.priced > 0 && <> <span className="mono" style={{ color: tone(open.unrealized) }}>{fmtMoneyDiff(open.unrealized, 100)}</span></>}</> : ''}
          {hasOpen && s.pending > 0 ? ' · ' : ''}{s.pending > 0 ? `${s.pending} waiting` : ''}
        </span>
      )}
    </button>
  );
}

/** Slide-in panel listing open and settled predictions, with backup and reset. */
export function WalletDrawer(props: {
  bets: Bet[];
  onClose: () => void;
  /** Live price per coin (the coin on screen and every coin with an open prediction). */
  liveByCoin: Record<string, LivePrice>;
  exportJson: () => string;
  importJson: (text: string) => number;
  reset: (amount: number) => void;
  /** Starting balance and when the wallet was last reset. */
  start: number;
  startedAt: number | null;
  saveFailed: boolean;
  closeBet: (id: string, livePrice: number | null) => Promise<string | null>;
  costs: CostSettings;
  setCosts: (c: CostSettings) => void;
}) {
  const { bets, onClose, liveByCoin, exportJson, importJson, reset, saveFailed, closeBet, costs, setCosts, start, startedAt } = props;
  const [resetAmount, setResetAmount] = useState(String(DEFAULT_START));
  const resetN = Number(resetAmount);
  const resetOk = resetAmount.trim() !== '' && isValidStart(resetN);
  const closeRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [coinFilter, setCoinFilter] = useState<string>('all');
  const [confirmReset, setConfirmReset] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // The parent passes a new onClose on every render (live ticks), so read it from a ref: focus and listeners are set once.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current();
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const coins = useMemo(() => [...new Set(bets.map((b) => b.coin))].sort(), [bets]);
  const shown = coinFilter === 'all' ? bets : bets.filter((b) => b.coin === coinFilter);
  const { s: total, open: openNow, equity } = walletNow(bets, start, liveByCoin);
  const s = summarize(shown);
  const open = shown.filter((b) => b.status === 'open').sort((a, b) => b.placedAt - a.placedAt);
  const settled = shown.filter((b) => b.status === 'settled').sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0));

  const download = () => {
    const blob = new Blob([exportJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crypto-daily-wallet-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const n = importJson(await f.text());
    setNote(n ? `Imported ${n} prediction${n === 1 ? '' : 's'}.` : 'No valid predictions found in that file.');
  };

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="wallet-title">
        <div className="drawer-head">
          <div>
            <h2 id="wallet-title" className="drawer-title">Wallet</h2>
            <div className="muted small">Virtual money · saved in this browser</div>
          </div>
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Close wallet">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {/* Equity = balance (closed trades) + open positions now; the same numbers as the header and My Positions. */}
        <div className="drawer-balance mono" style={{ color: tone(equity - start) }}>{total.open > 0 && openNow.priced > 0 ? '≈ ' : ''}{fmtBalance(equity)}</div>
        <div className="drawer-stats small">
          <span className="mono" style={{ color: tone(equity - start) }}>{formatMoney(equity - start)}</span>
          <span className="muted"> since {startedAt ? `reset on ${fmtLocalDateTime(startedAt)}` : 'start'} · started with {fmtBalance(start)}</span>
        </div>
        <dl className="wallet-breakdown small">
          <div><dt>Balance <span className="dim">closed trades</span></dt><dd className="mono">{fmtBalance(total.balance)}</dd></div>
          <div><dt>Open positions <span className="dim">≈ if closed now</span></dt>
            <dd className="mono" style={{ color: tone(openNow.unrealized) }}>{total.open ? fmtMoneyDiff(openNow.unrealized, 100) : '—'}{openNow.unpriced > 0 && <span className="dim"> +{openNow.unpriced} waiting for a price</span>}</dd></div>
          <div className="wallet-breakdown-total"><dt>= If you closed everything now</dt><dd className="mono">{fmtBalance(equity)}</dd></div>
        </dl>
        <div className="drawer-stats muted small">
          Available <span className="mono">{fmtBalance(total.available)}</span> · in margin <span className="mono">{fmtBalance(total.inUse)}</span>
        </div>
        <div className="drawer-stats muted small">
          {coinFilter !== 'all' && <>{coinFilter}: <span className="mono" style={{ color: tone(s.pnl) }}>{formatMoney(s.pnl)}</span> · </>}
          {s.settled} settled · {s.settled ? Math.round((s.wins / s.settled) * 100) : 0}% won · {s.open} open{s.pending ? ` · ${s.pending} waiting` : ''}
        </div>
        {(s.fees !== 0 || s.funding !== 0) && (
          <div className="drawer-stats muted small">
            Included{coinFilter !== 'all' ? ` (${coinFilter})` : ''}: fees <span className="mono">{formatMoney(-s.fees)}</span> · funding <span className="mono">{formatMoney(s.funding)}</span>
          </div>
        )}
        {saveFailed && <div className="warn-text small">This browser isn’t saving data (private mode or storage full). Export a backup.</div>}

        {coins.length > 1 && (
          <label className="drawer-filter small">
            <span className="muted">Coin</span>
            <select className="select" value={coinFilter} onChange={(e) => setCoinFilter(e.target.value)}>
              <option value="all">All coins</option>
              {coins.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}

        <h3 className="drawer-section">Open ({open.length})</h3>
        {open.length === 0 ? <p className="muted small">No open predictions.</p> : (
          <ul className="bet-list">
            {open.map((b) => {
              const lp = liveByCoin[b.coin];
              const sameDay = lp && lp.candle.openTime >= b.dayOpen ? lp : null;
              const c = sameDay ? costsAt(b, sameDay.candle.close, Date.now()) : null; // ≈ if closed now
              const now = c?.net ?? null;
              return (
                <li key={b.id} className="bet-row">
                  <div className="bet-main">
                    <strong>{b.coin}</strong> <span className="mono">{b.side === 'high' ? 'Buy' : 'Sell'}{b.target ? ` · TP ${fmtMoneyDiff(hitPreview(hitInputOf(b), 'tp', b.target).net, 100)}` : ''}</span>
                    <span className="muted"> · {fmtQty(b.qty, b.coin)} (≈{fmtUsd(b.amount)}){b.leverage ? ` · ${b.leverage}×` : ''}</span> <StatusBadge b={b} />
                  </div>
                  <div className="bet-sub muted mono">
                    {b.leverage ? `margin ${fmtBalance(b.margin ?? 0)} · liq ${b.liqPrice ? fmtPrice(b.liqPrice) : 'none'} · ` : ''}entry {fmtPrice(b.entry)}{b.target ? ` · TP ${fmtPrice(targetPrice(b)!)}` : ''}{b.sl ? ` · SL ${fmtPrice(stopPrice(b)!)}` : ''} · placed {fmtLocalDateTime(b.placedAt)} · open until TP / SL / you close it
                  </div>
                  <div className="bet-pnl mono">
                    {now != null ? <>now <span style={{ color: tone(now) }}>≈ {fmtMoneyDiff(now, 100)}</span></> : <span className="muted">checking…</span>}
                    {c && b.rates && <CostLine fees={c.fees} funding={c.funding} />}
                  </div>
                  <div className="bet-actions">
                    <CloseBetButton b={b} livePrice={sameDay?.fresh ? sameDay.candle.close : null} onClose={closeBet} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <h3 className="drawer-section">History ({settled.length})</h3>
        {settled.length === 0 ? <p className="muted small">Settled predictions will appear here.</p> : (
          <ul className="bet-list">
            {settled.map((b) => {
              const d = new Date(b.settledAt ?? b.dayOpen);
              return (
                <li key={b.id} className="bet-row">
                  <div className="bet-main">
                    <span className="muted">{formatDayUTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), false)}</span>{' '}
                    <strong>{b.coin}</strong> <span className="mono">{b.side === 'high' ? 'Buy' : 'Sell'}{b.target ? ` · TP ${fmtMoneyDiff(hitPreview(hitInputOf(b), 'tp', b.target).net, 100)}` : ''}</span>
                    <span className="muted"> · {fmtQty(b.qty, b.coin)} (≈{fmtUsd(b.amount)})</span> <StatusBadge b={b} />
                  </div>
                  <div className="bet-sub muted mono">
                    {fmtPrice(b.entry)} → {fmtPrice(b.exitPrice ?? b.entry)} · placed {fmtLocalDateTime(b.placedAt)} · closed{' '}
                    {fmtLocalDateTime(b.settledAt ?? 0)} ({REASON[b.reason ?? 'close']})
                  </div>
                  <div className="bet-pnl mono">
                    <span style={{ color: tone(b.pnl ?? 0) }}>{fmtMoneyDiff(b.pnl ?? 0, 100)}</span>
                    {b.rates && <CostLine fees={b.fees ?? 0} funding={b.funding ?? 0} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <CostSettingsForm costs={costs} setCosts={setCosts} />

        <div className="drawer-foot">
          <button type="button" className="ghost-btn" onClick={download} disabled={!bets.length}>Export backup</button>
          <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>Import</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onFile} />
          {confirmReset ? (
            <span className="reset-confirm small">
              <label className="reset-amount">
                Delete all predictions and start with $
                <input className="predict-input mono" type="number" inputMode="decimal" min={0} step="any" value={resetAmount}
                  aria-label="New starting balance in dollars" aria-invalid={!resetOk} onChange={(e) => setResetAmount(e.target.value)} />
              </label>
              <button type="button" className="ghost-btn danger" disabled={!resetOk}
                onClick={() => { reset(resetN); setConfirmReset(false); setNote(`Wallet reset to ${fmtBalance(resetN)}.`); }}>Yes, reset</button>
              <button type="button" className="ghost-btn" onClick={() => setConfirmReset(false)}>Cancel</button>
            </span>
          ) : (
            <button type="button" className="ghost-btn danger" onClick={() => { setResetAmount(String(DEFAULT_START)); setConfirmReset(true); }}>Reset wallet</button>
          )}
        </div>
        {note && <p className="muted small" role="status">{note}</p>}
      </aside>
    </div>
  );
}

const FIELDS: { key: keyof CostRates; label: string; min: number }[] = [
  { key: 'taker', label: 'Taker fee %', min: 0 },
  { key: 'maker', label: 'Maker fee %', min: 0 },
  { key: 'funding', label: 'Funding % / 8 h', min: -1 },
];
const toPct = (v: number) => String(+(v * 100).toFixed(4));

/** Fees and funding for new predictions (each prediction keeps the rates it was placed with). */
function CostSettingsForm({ costs, setCosts }: { costs: CostSettings; setCosts: (c: CostSettings) => void }) {
  const [text, setText] = useState(() => ({ taker: toPct(costs.rates.taker), maker: toPct(costs.rates.maker), funding: toPct(costs.rates.funding) }));
  // Another tab (or Reset) changed the saved rates: show them.
  useEffect(() => {
    setText({ taker: toPct(costs.rates.taker), maker: toPct(costs.rates.maker), funding: toPct(costs.rates.funding) });
  }, [costs.rates.taker, costs.rates.maker, costs.rates.funding]);

  const change = (key: keyof CostRates, value: string, min: number) => {
    setText((t) => ({ ...t, [key]: value }));
    const n = Number(value);
    if (value.trim() !== '' && Number.isFinite(n) && n >= min && n <= 1) setCosts({ ...costs, rates: { ...costs.rates, [key]: n / 100 } });
  };
  const isDefault = (Object.keys(FUTURES_RATES) as (keyof CostRates)[]).every((k) => costs.rates[k] === FUTURES_RATES[k]);

  return (
    <section className="cost-settings" aria-labelledby="cost-settings-title">
      <h3 id="cost-settings-title" className="drawer-section">Futures costs</h3>
      <label className="cost-toggle small">
        <input type="checkbox" checked={costs.on} onChange={(e) => setCosts({ ...costs, on: e.target.checked })} />
        Charge fees and funding on new predictions
      </label>
      <div className="cost-fields">
        {FIELDS.map((f) => {
          const n = Number(text[f.key]);
          const bad = text[f.key].trim() === '' || !Number.isFinite(n) || n < f.min || n > 1;
          return (
            <label key={f.key} className="predict-field">
              <span className="muted small">{f.label}</span>
              <input className="predict-input mono" type="number" inputMode="decimal" step="any" min={f.min} max={1}
                value={text[f.key]} disabled={!costs.on} aria-invalid={bad}
                onChange={(e) => change(f.key, e.target.value, f.min)} />
            </label>
          );
        })}
      </div>
      <p className="muted small cost-help">
        Buy = long, Sell = short. Taker to open a market order and to close at the day end, at the SL or early; maker to
        open a limit order and when the TP fills. Funding at 00:00, 08:00 and 16:00 UTC on entry × amount: longs pay,
        shorts receive when it’s positive.
        The real funding rate changes every 8 h; this uses a fixed one. Changes apply to new predictions only.
        {!isDefault && (
          <>
            {' '}
            <button type="button" className="link-btn" onClick={() => setCosts({ ...costs, rates: FUTURES_RATES })}>
              Reset to Binance futures ({pctRate(FUTURES_RATES.taker)} / {pctRate(FUTURES_RATES.maker)} / {pctRate(FUTURES_RATES.funding)})
            </button>
          </>
        )}
      </p>
    </section>
  );
}
