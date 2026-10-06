import { useMemo, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import type { Bet, LivePrice } from '../lib/bets';
import {
  compareMonth, dailyTotals, emptyDay, monthCells, monthOf, shiftMonth, sumDays,
  type DayTotals, type YearMonth,
} from '../lib/calendar';
import { DAY_MS, MONTH_NAMES } from '../lib/dates';
import { dateFormat, fmtLocalTime, fmtMoneyDiff, localZoneLabel, numFormat } from '../lib/format';
import { alpha, GREEN, RED } from '../lib/colors';
import { Positions, tone, type PositionsView } from './Positions';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_TITLE = dateFormat({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const MINUS = '−';

/** +$3.93 → "+$3.9", +$1,250 → "+$1.3K": short enough for a phone-width day cell. */
function moneyShort(v: number): string {
  const abs = Math.abs(v);
  const s = abs < 10 ? numFormat({ maximumFractionDigits: 2 }).format(abs) : numFormat({ notation: 'compact', maximumFractionDigits: 1 }).format(abs);
  return (v >= 0 ? '+' : MINUS) + '$' + s;
}
const money = (v: number) => fmtMoneyDiff(v, 100);

/** Day cell tint: the net result's sign picks green / red, its size (vs the month's biggest day) the strength. */
function tint(net: number, maxAbs: number): string | undefined {
  if (!net || !maxAbs) return undefined;
  return alpha(net > 0 ? GREEN : RED, 0.07 + 0.2 * Math.min(1, Math.abs(net) / maxAbs));
}

/**
 * P/L calendar: one cell per UTC day of the month with the day's TP and SL totals (how many, and their net result)
 * and the day's net over every closed position. Click a day for its positions. Months page with ‹ ›.
 * Shown as the Calendar tab of the positions card (MyPositions), which owns the month and the List / Grid choice.
 */
export function CalendarPage({ bets, month, onMonth, coin, view, liveByCoin, onSelectCoin, onCloseBet, onCancelOrder, onEdit }: {
  bets: Bet[];
  /** null = this month. */
  month: YearMonth | null;
  onMonth: (m: YearMonth | null) => void;
  coin: CoinId;
  view: PositionsView;
  liveByCoin: Record<string, LivePrice>;
  onSelectCoin: (coin: CoinId) => void;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  onCancelOrder: (id: string) => Promise<string | null>;
  onEdit: (id: string, target: number | undefined, sl: number | undefined, live: Candle) => Promise<string | null>;
}) {
  const now = Date.now();
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const thisMonth = monthOf(now);
  const ym = month && compareMonth(month, thisMonth) <= 0 ? month : thisMonth;
  const isThisMonth = compareMonth(ym, thisMonth) === 0;

  const [coinF, setCoinF] = useState<string>('all');
  const closed = useMemo(() => bets.filter((b) => b.status === 'settled'), [bets]);
  const coins = useMemo(() => [...new Set(closed.map((b) => b.coin))].sort(), [closed]);
  const picked = useMemo(() => (coinF === 'all' ? closed : closed.filter((b) => b.coin === coinF)), [closed, coinF]);
  const days = useMemo(() => dailyTotals(picked), [picked]);

  // The oldest month with a closed position (‹ stops there; you can't page before your first trade).
  const firstMonth = useMemo(() => (closed.length ? monthOf(Math.min(...closed.map((b) => b.dayOpen))) : thisMonth), [closed]);
  const canPrev = compareMonth(ym, firstMonth) > 0;

  const cells = monthCells(ym);
  const inMonth = cells.filter((c): c is number => c != null).map((t) => days.get(t)).filter((d): d is DayTotals => !!d);
  const total = sumDays(inMonth);
  const maxAbs = Math.max(0, ...inMonth.map((d) => Math.abs(d.net)));

  // Selected day: what you clicked, else today (this month) or the month's last day with trades.
  const [clicked, setPicked] = useState<number | null>(null);
  const inThisGrid = clicked != null && cells.includes(clicked);
  const selected = inThisGrid ? clicked : isThisMonth && days.has(today) ? today : inMonth.length ? inMonth[inMonth.length - 1].dayOpen : null;
  const sel = selected != null ? days.get(selected) ?? emptyDay(selected) : null;
  const selBets = useMemo(
    () => (selected == null ? [] : picked.filter((b) => b.dayOpen === selected).sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0))),
    [picked, selected],
  );

  const go = (delta: number) => {
    const next = shiftMonth(ym, delta);
    onMonth(compareMonth(next, thisMonth) >= 0 ? null : next);
    setPicked(null);
  };

  return (
    <div className="cal-tab">
      <section className="cal-card" aria-label="P/L calendar">
        <div className="cal-head">
          <div className="cal-month">
            <button type="button" className="icon-btn" onClick={() => go(-1)} disabled={!canPrev} aria-label="Previous month">‹</button>
            <h2 className="cal-title" aria-live="polite">{MONTH_NAMES[ym.month - 1]} {ym.year}</h2>
            <button type="button" className="icon-btn" onClick={() => go(1)} disabled={isThisMonth} aria-label="Next month">›</button>
            {!isThisMonth && <button type="button" className="link-btn" onClick={() => { onMonth(null); setPicked(null); }}>This month</button>}
          </div>
          <div className="cal-tools">
            <label className="history-filter">
              <span className="muted small">Coin</span>
              <select className="select" value={coinF} onChange={(e) => setCoinF(e.target.value)}>
                <option value="all">All coins</option>
                {coins.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>
        </div>

        <dl className="history-stats cal-stats">
          <Stat label="Net" value={total.count ? money(total.net) : '—'} color={tone(total.net)} sub={total.count ? `${total.count} closed · ${Math.round((total.wins / total.count) * 100)}% win` : 'no closed positions'} />
          <Stat label="TP hit" value={total.tp.count ? money(total.tp.pnl) : '—'} color={tone(total.tp.pnl)} sub={count(total.tp.count)} />
          <Stat label="SL hit" value={total.sl.count ? money(total.sl.pnl) : '—'} color={tone(total.sl.pnl)} sub={count(total.sl.count)} />
          <Stat label="Day close · by you" value={total.close.count + total.manual.count ? money(total.close.pnl + total.manual.pnl) : '—'} color={tone(total.close.pnl + total.manual.pnl)}
            sub={`${total.close.count} at close · ${total.manual.count} by you`} />
          {total.liq.count > 0 && <Stat label="Liquidated" value={money(total.liq.pnl)} color={tone(total.liq.pnl)} sub={count(total.liq.count)} />}
          <Stat label="Days" value={total.days ? `${total.greenDays} up · ${total.redDays} down` : '—'}
            sub={total.best && total.worst ? `best ${moneyShort(total.best.net)} · worst ${moneyShort(total.worst.net)}` : 'trading days'} />
        </dl>

        <div className="cal-grid" role="grid" aria-label={`${MONTH_NAMES[ym.month - 1]} ${ym.year}, net result per day (UTC)`}>
          <div className="cal-row" role="row">
            {WEEKDAYS.map((w) => <div key={w} className="cal-wd" role="columnheader">{w}</div>)}
          </div>
          {Array.from({ length: cells.length / 7 }, (_, r) => (
            <div key={r} className="cal-row" role="row">
              {cells.slice(r * 7, r * 7 + 7).map((t, i) => {
                if (t == null) return <div key={`b${i}`} className="cal-cell cal-blank" role="gridcell" aria-hidden="true" />;
                const d = days.get(t);
                const future = t > today;
                const dayNum = new Date(t).getUTCDate();
                return (
                  <button key={t} type="button" role="gridcell" className="cal-cell" disabled={future}
                    data-today={t === today || undefined} aria-selected={t === selected}
                    style={{ background: d ? tint(d.net, maxAbs) : undefined }}
                    onClick={() => setPicked(t)} title={d ? dayTip(t, d) : undefined}
                    aria-label={d ? dayTip(t, d) : `${DAY_TITLE.format(t)}: no closed positions`}>
                    <span className="cal-top">
                      <span className="cal-day">{dayNum}</span>
                      {d && <span className="cal-count" title={count(d.count)}>{d.count}<span className="cal-full"> {d.count === 1 ? 'position' : 'positions'}</span><span className="cal-short"> pos</span></span>}
                    </span>
                    {d && (
                      <span className="cal-net mono" style={{ color: tone(d.net) }}>
                        <span className="cal-full">{money(d.net)}</span><span className="cal-short">{moneyShort(d.net)}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <p className="muted small cal-note">
          Days are UTC (00:00 UTC = {fmtLocalTime(today)} {localZoneLabel(today)}), like the chart and the day close. Amounts are net results after fees and funding.
          Each day shows its total and how many positions closed.
        </p>
      </section>

      <section className="cal-detail" aria-label="Day details">
        {sel == null ? (
          <p className="muted small bets-empty">No closed positions in {MONTH_NAMES[ym.month - 1]}. Days fill in as positions hit their TP or SL, settle at the day close, or you close them.</p>
        ) : (
          <>
            <div className="cal-detail-head">
              <h3 className="cal-detail-title">{DAY_TITLE.format(sel.dayOpen)}</h3>
              {sel.count > 0 && (
                <div className="cal-chips small">
                  <span className="cal-chip">{count(sel.count)}</span>
                  <span className="cal-chip strong">Total <span className="mono" style={{ color: tone(sel.net) }}>{money(sel.net)}</span></span>
                </div>
              )}
            </div>
            {selBets.length === 0 ? (
              <p className="muted small bets-empty">No closed positions on this day{coinF !== 'all' ? ` for ${coinF}` : ''}.</p>
            ) : (
              <Positions bets={selBets} coin={coin} view={view} liveByCoin={liveByCoin} onCloseBet={onCloseBet} onCancelOrder={onCancelOrder} onEdit={onEdit} onSelectCoin={onSelectCoin} />
            )}
          </>
        )}
      </section>
    </div>
  );
}

const count = (n: number) => `${n} position${n === 1 ? '' : 's'}`;

function Stat({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="mono" style={{ color }}>{value}</dd>
      {sub && <dd className="dim small cal-stat-sub">{sub}</dd>}
    </div>
  );
}

function dayTip(t: number, d: DayTotals): string {
  return `${DAY_TITLE.format(t)}: total ${money(d.net)} from ${count(d.count)}.`;
}
