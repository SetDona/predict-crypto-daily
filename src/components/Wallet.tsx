import { useEffect, useMemo, useRef, useState } from 'react';
import { pnlAt, summarize, targetPrice, type Bet, type LivePrice } from '../lib/bets';
import { fmtLocalDateTime, fmtMoneyDiff, fmtPrice, fmtQty, fmtUsd, formatMoney } from '../lib/format';
import { formatDayUTC } from '../lib/dates';
import { GREEN, RED } from '../lib/colors';
import { StatusBadge } from './StatusBadge';
import { CloseBetButton } from './CloseBetButton';

const tone = (v: number) => (v > 0 ? GREEN : v < 0 ? RED : undefined);

/** Header button: the wallet balance (sum of settled predictions) and how many are still open. */
export function WalletButton({ bets, onOpen }: { bets: Bet[]; onOpen: () => void }) {
  const s = summarize(bets);
  return (
    <button type="button" className="wallet-btn" onClick={onOpen} aria-haspopup="dialog">
      <span className="wallet-label">Wallet</span>
      <span className="mono wallet-balance" style={{ color: tone(s.balance) }}>{formatMoney(s.balance)}</span>
      {s.open > 0 && <span className="wallet-open">{s.open} open</span>}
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
  reset: () => void;
  saveFailed: boolean;
  closeBet: (id: string, livePrice: number | null) => Promise<string | null>;
}) {
  const { bets, onClose, liveByCoin, exportJson, importJson, reset, saveFailed, closeBet } = props;
  const closeRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [coinFilter, setCoinFilter] = useState<string>('all');
  const [confirmReset, setConfirmReset] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const coins = useMemo(() => [...new Set(bets.map((b) => b.coin))].sort(), [bets]);
  const shown = coinFilter === 'all' ? bets : bets.filter((b) => b.coin === coinFilter);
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

        <div className="drawer-balance mono" style={{ color: tone(s.balance) }}>{formatMoney(s.balance)}</div>
        <div className="drawer-stats muted small">
          {s.settled} settled · {s.settled ? Math.round((s.wins / s.settled) * 100) : 0}% won · {s.open} open
          {coinFilter !== 'all' && ` · ${coinFilter} only`}
        </div>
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
              const sameDay = lp && lp.candle.openTime === b.dayOpen ? lp : null;
              const now = sameDay ? pnlAt(b, sameDay.candle.close) : null;
              return (
                <li key={b.id} className="bet-row">
                  <div className="bet-main">
                    <strong>{b.coin}</strong> <span className="mono">{b.side === 'high' ? 'High +' : 'Low −'}{b.target}</span>
                    <span className="muted"> · {fmtQty(b.qty, b.coin)} (≈{fmtUsd(b.amount)})</span> <StatusBadge b={b} />
                  </div>
                  <div className="bet-sub muted mono">
                    entry {fmtPrice(b.entry)} → target {fmtPrice(targetPrice(b))} · placed {fmtLocalDateTime(b.placedAt)} · settles {fmtLocalDateTime(b.dayClose + 1)}
                  </div>
                  <div className="bet-pnl mono">
                    {now != null ? <>now <span style={{ color: tone(now) }}>{fmtMoneyDiff(now, 100)}</span></> : <span className="muted">checking…</span>}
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
              const d = new Date(b.dayOpen);
              return (
                <li key={b.id} className="bet-row">
                  <div className="bet-main">
                    <span className="muted">{formatDayUTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), false)}</span>{' '}
                    <strong>{b.coin}</strong> <span className="mono">{b.side === 'high' ? 'High +' : 'Low −'}{b.target}</span>
                    <span className="muted"> · {fmtQty(b.qty, b.coin)} (≈{fmtUsd(b.amount)})</span> <StatusBadge b={b} />
                  </div>
                  <div className="bet-sub muted mono">
                    {fmtPrice(b.entry)} → {fmtPrice(b.exitPrice ?? b.entry)} · placed {fmtLocalDateTime(b.placedAt)} · closed{' '}
                    {fmtLocalDateTime(b.settledAt ?? 0)} ({b.reason === 'target' ? 'target hit' : b.reason === 'manual' ? 'closed by you' : 'day close'})
                  </div>
                  <div className="bet-pnl mono" style={{ color: tone(b.pnl ?? 0) }}>{fmtMoneyDiff(b.pnl ?? 0, 100)}</div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="drawer-foot">
          <button type="button" className="ghost-btn" onClick={download} disabled={!bets.length}>Export backup</button>
          <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>Import</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onFile} />
          {confirmReset ? (
            <span className="reset-confirm small">
              Delete all predictions?{' '}
              <button type="button" className="ghost-btn danger" onClick={() => { reset(); setConfirmReset(false); setNote('Wallet reset to $0.'); }}>Yes, reset</button>
              <button type="button" className="ghost-btn" onClick={() => setConfirmReset(false)}>Cancel</button>
            </span>
          ) : (
            <button type="button" className="ghost-btn danger" onClick={() => setConfirmReset(true)} disabled={!bets.length}>Reset wallet</button>
          )}
        </div>
        {note && <p className="muted small" role="status">{note}</p>}
      </aside>
    </div>
  );
}
