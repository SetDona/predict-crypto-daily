import { useEffect, useMemo, useRef, useState } from 'react';
import { Controls, type ControlsValue } from './components/Controls';
import { Summary } from './components/Summary';
import { ForecastPanel } from './components/ForecastPanel';
import { PriceChart } from './components/PriceChart';
import { LiveBadge } from './components/LiveBadge';
import { ChartSkeleton, ForecastSkeleton, SummarySkeleton } from './components/Skeletons';
import { useMonthData, type MonthState } from './hooks/useMonthData';
import { useLiveKline } from './hooks/useLiveKline';
import { mergeLive } from './lib/live';
import { MONTH_NAMES, daysInMonth, isCurrentMonth, todayUTC } from './lib/dates';
import { forecastAfter } from './lib/forecast';
import { localZoneLabel } from './lib/format';
import { QUOTE, type CoinId } from './lib/types';
import { addRecentCoin, clearRecentCoins, loadRecentCoins } from './lib/recentCoins';

export default function App() {
  const t = todayUTC();
  const [ctl, setCtl] = useState<ControlsValue>({
    coin: 'ETH', year: t.year, month: t.month, mode: 'line', labels: 'all', showVol: true,
  });
  const [sel, setSel] = useState<number | null>(null);
  const symbol = `${ctl.coin}${QUOTE}`;
  const { state: fetched, retry, refresh } = useMonthData(symbol, ctl.year, ctl.month);

  // Live stream: only for the current month (past months are final) and only once the REST data is in.
  const [livePaused, setLivePaused] = useState(false);
  const currentMonth = isCurrentMonth(ctl.year, ctl.month);
  const live = useLiveKline(symbol, currentMonth && !livePaused && fetched.status === 'ready', refresh);
  const state: MonthState = useMemo(() => {
    if (fetched.status !== 'ready' || live.symbol !== symbol) return fetched;
    const data = mergeLive(fetched.data, live.candle, ctl.year, ctl.month);
    return data === fetched.data ? fetched : { status: 'ready', data };
  }, [fetched, live.candle, live.symbol, symbol, ctl.year, ctl.month]);
  const [recentCoins, setRecentCoins] = useState<CoinId[]>(() => loadRecentCoins());
  // Last coin that loaded fine, so an unknown symbol can offer a way back.
  const lastGood = useRef<CoinId>(ctl.coin);

  // Save a typed coin to Recent only once Binance has confirmed the pair (and returned candles).
  useEffect(() => {
    if (state.status !== 'ready') return;
    lastGood.current = ctl.coin;
    if (state.data.all.length > 0) setRecentCoins((list) => addRecentCoin(ctl.coin, list));
  }, [state, ctl.coin]);

  const update = (patch: Partial<ControlsValue>) => {
    setCtl((c) => ({ ...c, ...patch }));
    // A new month starts on its default day; a new coin keeps the day you were looking at.
    if ('year' in patch || 'month' in patch) setSel(null);
  };
  const clearRecent = () => setRecentCoins(clearRecentCoins());

  const monthName = MONTH_NAMES[ctl.month - 1];
  const monthLabel = `${monthName} ${ctl.year}`;
  const monthShort = `${monthName.slice(0, 3)} ${ctl.year}`;
  const candles = state.status === 'ready' ? state.data.month : [];
  // Active day: what you picked on the chart, otherwise today (current month) or day 1 (any other month).
  const selIdx = sel != null && sel < candles.length ? sel : currentMonth ? candles.length - 1 : 0;

  const forecast = useMemo(() => {
    if (state.status !== 'ready') return null;
    const target = state.data.month[selIdx];
    if (!target) return { ok: false as const, after: null, reason: 'No candles in this period, so there is nothing to forecast from.', daysUsed: 0 };
    return forecastAfter(state.data.all, state.data.all.indexOf(target));
  }, [state, selIdx]);

  return (
    <div className="page">
      <div className="container">
        <header className="header">
          <div className="brand">
            <Logo />
            <div>
              <h1>Crypto Daily</h1>
              <div className="muted small">Binance · daily candles (1D)</div>
            </div>
          </div>
          <div className="header-right">
            <LiveBadge live={live} paused={livePaused} onToggle={() => setLivePaused((p) => !p)} available={currentMonth} waiting={fetched.status === 'loading'} />
            <div className="muted small">Days are UTC (a day opens 07:00 Phnom Penh) · times in your zone ({localZoneLabel()})</div>
          </div>
        </header>

        <Controls value={ctl} onChange={update} recentCoins={recentCoins} onClearRecent={clearRecent} />
        {state.status === 'loading' ? <SummarySkeleton /> : <Summary coin={ctl.coin} day={candles[selIdx] ?? null} />}

        {state.status === 'ready' && <ForecastPanel forecast={forecast} />}

        {state.status === 'loading' && (
          <>
            <ForecastSkeleton />
            <ChartSkeleton label={`Loading ${symbol} for ${monthLabel}`} />
          </>
        )}
        {state.status === 'future' && <Placeholder>{monthLabel} hasn’t started yet.</Placeholder>}
        {state.status === 'error' && (
          <Placeholder>
            <div className="strong">Couldn’t load data</div>
            <div>{state.message}</div>
            {state.kind === 'invalid-symbol' ? (
              lastGood.current !== ctl.coin && (
                <button type="button" className="retry" onClick={() => update({ coin: lastGood.current })}>Back to {lastGood.current}</button>
              )
            ) : (
              <button type="button" className="retry" onClick={retry}>Retry</button>
            )}
          </Placeholder>
        )}
        {state.status === 'ready' && candles.length === 0 && (
          <Placeholder>
            <div className="strong">No data for this period</div>
            <div>{symbol} may not have been trading on Binance in {monthLabel}. Pick a later month or another coin.</div>
          </Placeholder>
        )}
        {state.status === 'ready' && candles.length > 0 && (
          <PriceChart
            candles={candles}
            days={daysInMonth(ctl.year, ctl.month)}
            mode={ctl.mode}
            labels={ctl.labels}
            showVol={ctl.showVol}
            selIdx={selIdx}
            onSelect={(i) => setSel((cur) => (cur === i ? cur : i))}
            monthShort={monthShort}
          />
        )}

        <footer className="footer muted small">
          <span>Data: Binance public market data. Range estimates are statistics, not trading advice.</span>
          <span className="mono">GET /api/v3/klines?symbol={symbol}&amp;interval=1d</span>
        </footer>
      </div>
    </div>
  );
}

function Placeholder({ children }: { children: React.ReactNode }) {
  return <section className="card placeholder" role="status">{children}</section>;
}

function Logo() {
  return (
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <rect x="0.5" y="0.5" width="35" height="35" rx="9" stroke="#30363D" fill="#161B22" />
      <path d="M12 9v18M24 7v20M18 12v14" stroke="#8B949E" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="9.5" y="13" width="5" height="9" rx="1" fill="#2DD4BF" />
      <rect x="21.5" y="11" width="5" height="11" rx="1" fill="#FB923C" />
      <rect x="15.5" y="15" width="5" height="7" rx="1" fill="#2DD4BF" />
    </svg>
  );
}
