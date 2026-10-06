import { memo, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { livePriceOf, openTotals, type Bet, type LivePrice } from '../lib/bets';
import { fmtMoneyDiff } from '../lib/format';
import { GREEN, RED } from '../lib/colors';
import { Positions, loadView, saveView, type PositionsView } from './Positions';
import { ViewToggle } from './ViewToggle';
import { OrderHistory } from './OrderHistory';
import { CloseAllButton } from './CloseBetButton';
import { CalendarPage } from './CalendarPage';
import { calendarFromHash } from '../lib/coinRoute';
import type { YearMonth } from '../lib/calendar';

type Tab = 'open' | 'history' | 'calendar';

/**
 * The positions card below the chart and the ticket, with three tabs: open positions (all coins, newest first),
 * Order History (closed ones, with filters and totals) and Calendar (P/L per day). List / Grid applies to all three.
 * An old #/history or #/calendar[/YYYY-MM] link opens straight on that tab (read before the address is rewritten to the coin).
 */
export const MyPositions = memo(function MyPositions({ bets, coin, liveByCoin, onCloseBet, onCancelOrder, onEditBet, onSelectCoin }: {
  bets: Bet[];
  coin: CoinId;
  liveByCoin: Record<string, LivePrice>;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  /** Cancel a waiting limit order. */
  onCancelOrder: (id: string) => Promise<string | null>;
  /** Change an open position's TP/SL (needs the coin's live candle). */
  onEditBet: (id: string, target: number | undefined, sl: number | undefined, live: Candle) => Promise<string | null>;
  /** Switch the dashboard to a coin (clicking a coin in the table). */
  onSelectCoin: (coin: CoinId) => void;
}) {
  const [tab, setTab] = useState<Tab>(() => (/^#\/?history/i.test(window.location.hash) ? 'history' : calendarFromHash(window.location.hash) ? 'calendar' : 'open'));
  // The calendar's month (null = this month); kept while you switch tabs.
  const [month, setMonth] = useState<YearMonth | null>(() => calendarFromHash(window.location.hash)?.month ?? null);
  const [view, setView] = useState<PositionsView>(() => loadView());
  // Open positions and waiting limit orders; closed and cancelled ones are in Order History.
  const open = bets.filter((b) => b.status === 'open' || b.status === 'pending').sort((a, b) => b.placedAt - a.placedAt);
  const closedCount = bets.length - open.length;
  // Positions that are filled (Close all closes these; waiting limit orders stay).
  const openOnly = open.filter((b) => b.status === 'open');
  // The open positions' total: the same number the wallet shows as "Open positions" (sum of the Total column).
  const openNow = openTotals(open, (b) => livePriceOf(b, liveByCoin));
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'open', label: 'My Positions', count: open.length },
    { id: 'history', label: 'Order History', count: closedCount },
    { id: 'calendar', label: 'Calendar', count: 0 },
  ];

  return (
    <section className="card positions-card" aria-label="Positions">
      <div className="bets-head">
        <div className="segmented pos-tabs" role="tablist" aria-label="Positions">
          {tabs.map((t) => (
            <button key={t.id} id={`pos-tab-${t.id}`} type="button" role="tab" className="seg-btn" aria-selected={tab === t.id}
              aria-controls="pos-panel" onClick={() => setTab(t.id)}>
              {t.label}{t.count > 0 && <span className="nav-count">{t.count}</span>}
            </button>
          ))}
        </div>
        {tab === 'open' && openNow.priced > 0 && (
          <span className="pos-sum small" title="Sum of the Total column: what your open positions would add to the wallet if you closed them all now. The wallet shows the same number.">
            Open total <span className="mono" style={{ color: openNow.unrealized > 0 ? GREEN : openNow.unrealized < 0 ? RED : undefined }}>≈ {fmtMoneyDiff(openNow.unrealized, 100)}</span>
          </span>
        )}
        {tab === 'open' && (
          <CloseAllButton
            open={openOnly}
            expected={openNow.unpriced ? null : openNow.unrealized}
            waiting={open.length - openOnly.length}
            livePriceOf={(b) => livePriceOf(b, liveByCoin)}
            onClose={onCloseBet}
          />
        )}
        <ViewToggle view={view} onChange={(v) => { setView(v); saveView(v); }} />
      </div>
      <div id="pos-panel" role="tabpanel" aria-labelledby={`pos-tab-${tab}`}>
        {tab === 'calendar' ? (
          <CalendarPage bets={bets} month={month} onMonth={setMonth} coin={coin} view={view} liveByCoin={liveByCoin} onSelectCoin={onSelectCoin} onCloseBet={onCloseBet} onCancelOrder={onCancelOrder} onEdit={onEditBet} />
        ) : tab === 'history' ? (
          <OrderHistory bets={bets} coin={coin} view={view} liveByCoin={liveByCoin} onSelectCoin={onSelectCoin} onCloseBet={onCloseBet} onCancelOrder={onCancelOrder} onEdit={onEditBet} />
        ) : open.length === 0 ? (
          <p className="muted small bets-empty">No open positions or waiting orders. Closed ones are in Order History.</p>
        ) : (
          <Positions bets={open} coin={coin} view={view} liveByCoin={liveByCoin} onCloseBet={onCloseBet} onCancelOrder={onCancelOrder} onEdit={onEditBet} onSelectCoin={onSelectCoin} />
        )}
      </div>
    </section>
  );
});
