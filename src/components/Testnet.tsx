import { useEffect, useRef, useState } from 'react';
import { useTestnet } from '../hooks/useTestnet';
import { fmtLocalDateTime, fmtPrice } from '../lib/format';
import { GREEN, RED } from '../lib/colors';

const BALANCES_SHOWN = 8;
const num = (v: number, max = 8) => v.toLocaleString('en-US', { maximumFractionDigits: max });
const usdt = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

/** Header button that opens the Binance Spot Testnet panel. */
export function TestnetButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="testnet-btn" onClick={onOpen} aria-haspopup="dialog">
      Testnet
    </button>
  );
}

/** Read-only view of the Binance Spot Testnet demo account: balances, fees and orders for the pair on screen. */
export function TestnetDrawer({ symbol, onClose }: { symbol: string; onClose: () => void }) {
  const { state, refresh } = useTestnet(symbol);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [showAll, setShowAll] = useState(false);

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

  const a = state.account;
  const balances = a ? (showAll ? a.balances : a.balances.slice(0, BALANCES_SHOWN)) : [];

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="testnet-title" aria-busy={state.refreshing}>
        <div className="drawer-head">
          <div>
            <h2 id="testnet-title" className="drawer-title">Binance Testnet</h2>
            <div className="muted small">Demo account · test funds · read-only</div>
          </div>
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Close testnet panel">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {state.status === 'loading' && <p className="muted small" role="status">Connecting to the testnet…</p>}

        {state.status === 'unavailable' && (
          <div className="testnet-note" role="status">
            <strong>Testnet needs the local dev server.</strong>
            <span>Run <code>npm run dev</code> and open the app from it. The key is used only on your computer, so this panel doesn’t work in a production build.</span>
          </div>
        )}

        {state.status === 'not-configured' && (
          <div className="testnet-note" role="status">
            <strong>No testnet key found.</strong>
            <span>Add <code>BINANCE_TESTNET_KEY</code> and <code>BINANCE_TESTNET_SECRET</code> to <code>.env.local</code>, then restart <code>npm run dev</code>.</span>
          </div>
        )}

        {state.status === 'error' && (
          <div className="testnet-note warn" role="alert">
            <strong>Couldn’t load the testnet account.</strong>
            <span>{state.error}</span>
          </div>
        )}

        {a && (
          <>
            <div>
              <div className="muted small">Total at testnet prices</div>
              <div className="drawer-balance mono">≈ {usdt(a.totalUsdt)} <span className="testnet-unit">USDT</span></div>
            </div>
            <div className="testnet-facts small">
              <span>
                Fees{' '}
                <span className="mono">{a.fees ? `maker ${pct(a.fees.maker)} · taker ${pct(a.fees.taker)}` : 'unknown'}</span>
              </span>
              <span>
                Trading <span style={{ color: a.canTrade ? GREEN : RED }}>{a.canTrade ? 'allowed' : 'not allowed'}</span>
              </span>
            </div>

            <h3 className="drawer-section">Balances ({a.balances.length})</h3>
            {a.balances.length === 0 ? <p className="muted small">This account has no balances.</p> : (
              <div className="bets-table-wrap">
                <table className="bets-table testnet-table">
                  <thead>
                    <tr><th>Asset</th><th className="num">Free</th><th className="num">Locked</th><th className="num">≈ USDT</th></tr>
                  </thead>
                  <tbody>
                    {balances.map((b) => (
                      <tr key={b.asset}>
                        <td><strong>{b.asset}</strong></td>
                        <td className="num mono">{num(b.free)}</td>
                        <td className="num mono">{b.locked ? num(b.locked) : <span className="muted">0</span>}</td>
                        <td className="num mono">{b.usdt != null ? usdt(b.usdt) : <span className="muted">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {a.balances.length > BALANCES_SHOWN && (
              <button type="button" className="ghost-btn testnet-more" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show fewer' : `Show all ${a.balances.length}`}
              </button>
            )}

            <h3 className="drawer-section">{symbol} orders</h3>
            {state.ordersError ? <p className="warn-text small">{state.ordersError}</p>
              : !state.orders?.length ? <p className="muted small">No testnet orders for {symbol} yet.</p> : (
                <div className="bets-table-wrap">
                  <table className="bets-table testnet-table">
                    <thead>
                      <tr><th>Time</th><th>Side</th><th>Type</th><th>Status</th><th className="num">Price</th><th className="num">Filled</th></tr>
                    </thead>
                    <tbody>
                      {state.orders.map((o) => {
                        // Filled orders show the average fill price; open limit orders show their limit price.
                        const avg = o.executedQty > 0 ? o.quoteQty / o.executedQty : o.price;
                        return (
                          <tr key={o.orderId}>
                            <td>{fmtLocalDateTime(o.time)}</td>
                            <td style={{ color: o.side === 'BUY' ? GREEN : RED, fontWeight: 600 }}>{o.side}</td>
                            <td className="muted">{o.type}</td>
                            <td>{o.status}</td>
                            <td className="num mono">{avg > 0 ? fmtPrice(avg) : '—'}</td>
                            <td className="num mono">{num(o.executedQty)} / {num(o.origQty)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
          </>
        )}

        <div className="drawer-foot">
          <button type="button" className="ghost-btn" onClick={refresh} disabled={state.refreshing}>
            {state.refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          {state.loadedAt && <span className="muted small">Updated {fmtLocalDateTime(state.loadedAt)}</span>}
        </div>
        <p className="muted small testnet-disclaimer">
          Testnet prices come from a separate test market and don’t match the real Binance price, so they won’t agree
          with the chart or your wallet. Test funds have no value, and the testnet is reset about once a month.
        </p>
      </aside>
    </div>
  );
}
