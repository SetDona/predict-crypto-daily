import { memo, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import type { Bet, LivePrice } from '../lib/bets';
import { Positions, loadView, saveView, type PositionsView } from './Positions';
import { ViewToggle } from './ViewToggle';
import { OrderHistory } from './OrderHistory';

type Tab = 'open' | 'history';

/**
 * The positions card below the chart and the ticket, with two tabs: open positions (all coins, newest first)
 * and Order History (closed ones, with filters and totals). List / Grid applies to both.
 * An old #/history link opens straight on the Order History tab (read before the address is rewritten to the coin).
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
  const [tab, setTab] = useState<Tab>(() => (/^#\/?history/.test(window.location.hash) ? 'history' : 'open'));
  const [view, setView] = useState<PositionsView>(() => loadView());
  // Open positions and waiting limit orders; closed and cancelled ones are in Order History.
  const open = bets.filter((b) => b.status === 'open' || b.status === 'pending').sort((a, b) => b.placedAt - a.placedAt);
  const closedCount = bets.length - open.length;
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'open', label: 'My Positions', count: open.length },
    { id: 'history', label: 'Order History', count: closedCount },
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
        <ViewToggle view={view} onChange={(v) => { setView(v); saveView(v); }} />
      </div>
      <div id="pos-panel" role="tabpanel" aria-labelledby={`pos-tab-${tab}`}>
        {tab === 'history' ? (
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
