import { useMemo, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { summarize, type Bet, type BetEnd, type LivePrice } from '../lib/bets';
import { betStatus } from '../lib/betStatus';
import { fmtMoneyDiff } from '../lib/format';
import { Positions, REASON, tone, type PositionsView } from './Positions';

const DAY = 86_400_000;
type Period = 'all' | 'today' | '7d' | '30d';
type Outcome = 'all' | 'win' | 'lose' | 'even';

/**
 * Order History: every closed position, newest first, with filters and totals for what's shown.
 * Shown as a tab of the positions card (MyPositions), which owns the List / Grid choice.
 */
export function OrderHistory({ bets, coin, view, liveByCoin, onSelectCoin, onCloseBet, onEdit }: {
  bets: Bet[];
  coin: CoinId;
  view: PositionsView;
  liveByCoin: Record<string, LivePrice>;
  onSelectCoin: (coin: CoinId) => void;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  onEdit: (id: string, target: number | undefined, sl: number | undefined, live: Candle) => Promise<string | null>;
}) {
  const [coinF, setCoinF] = useState<string>('all');
  const [side, setSide] = useState<'all' | 'high' | 'low'>('all');
  const [outcome, setOutcome] = useState<Outcome>('all');
  const [ended, setEnded] = useState<'all' | BetEnd>('all');
  const [period, setPeriod] = useState<Period>('all');

  const closed = useMemo(() => bets.filter((b) => b.status === 'settled').sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0)), [bets]);
  const coins = useMemo(() => [...new Set(closed.map((b) => b.coin))].sort(), [closed]);
  const since = period === 'all' ? 0 : period === 'today' ? Math.floor(Date.now() / DAY) * DAY : Date.now() - (period === '7d' ? 7 : 30) * DAY;
  const shown = closed.filter((b) =>
    (coinF === 'all' || b.coin === coinF) &&
    (side === 'all' || b.side === side) &&
    (outcome === 'all' || betStatus(b) === outcome) &&
    (ended === 'all' || (b.reason ?? 'close') === ended) &&
    (b.settledAt ?? 0) >= since);
  const s = summarize(shown);
  const pnls = shown.map((b) => b.pnl ?? 0);
  const filtered = coinF !== 'all' || side !== 'all' || outcome !== 'all' || ended !== 'all' || period !== 'all';
  const reset = () => { setCoinF('all'); setSide('all'); setOutcome('all'); setEnded('all'); setPeriod('all'); };

  return (
    <div className="history">

      <div className="history-filters">
        <Select label="Coin" value={coinF} onChange={setCoinF} options={[['all', 'All coins'], ...coins.map((c) => [c, c] as [string, string])]} />
        <Select label="Side" value={side} onChange={(v) => setSide(v as typeof side)} options={[['all', 'All'], ['high', 'Buy (long)'], ['low', 'Sell (short)']]} />
        <Select label="Outcome" value={outcome} onChange={(v) => setOutcome(v as Outcome)} options={[['all', 'All'], ['win', 'Win'], ['lose', 'Lose'], ['even', 'Even']]} />
        <Select label="Ended by" value={ended} onChange={(v) => setEnded(v as typeof ended)}
          options={[['all', 'All'], ...(Object.keys(REASON) as BetEnd[]).map((k) => [k, REASON[k][0].toUpperCase() + REASON[k].slice(1)] as [string, string])]} />
        <Select label="Period" value={period} onChange={(v) => setPeriod(v as Period)} options={[['all', 'All time'], ['today', 'Today (UTC)'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days']]} />
        {filtered && <button type="button" className="link-btn" onClick={reset}>Clear filters</button>}
      </div>

      <dl className="history-stats">
        <div><dt>Positions</dt><dd className="mono">{shown.length}</dd></div>
        <div><dt>Win rate</dt><dd className="mono">{shown.length ? `${Math.round((s.wins / shown.length) * 100)}%` : '—'}</dd></div>
        <div><dt>Net total</dt><dd className="mono" style={{ color: tone(s.pnl) }}>{fmtMoneyDiff(s.pnl, 100)}</dd></div>
        <div><dt>Fees paid</dt><dd className="mono">{fmtMoneyDiff(-s.fees, 100)}</dd></div>
        <div><dt>Funding</dt><dd className="mono">{fmtMoneyDiff(s.funding, 100)}</dd></div>
        <div><dt>Best · worst</dt><dd className="mono">{pnls.length ? <><span style={{ color: tone(Math.max(...pnls)) }}>{fmtMoneyDiff(Math.max(...pnls), 100)}</span> · <span style={{ color: tone(Math.min(...pnls)) }}>{fmtMoneyDiff(Math.min(...pnls), 100)}</span></> : '—'}</dd></div>
      </dl>

      {closed.length === 0 ? (
        <p className="muted small bets-empty">No closed positions yet. They show up here when a position hits its TP or SL, is closed by you, liquidated, or settles at the day close.</p>
      ) : shown.length === 0 ? (
        <p className="muted small bets-empty">Nothing matches these filters. <button type="button" className="link-btn" onClick={reset}>Clear filters</button></p>
      ) : (
        <Positions bets={shown} coin={coin} view={view} liveByCoin={liveByCoin} onCloseBet={onCloseBet} onEdit={onEdit} onSelectCoin={onSelectCoin} />
      )}
    </div>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="history-filter">
      <span className="muted small">{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
}
