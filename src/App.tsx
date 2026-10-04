import { useEffect, useMemo, useRef, useState } from 'react';
import { Controls, type ControlsValue } from './components/Controls';
import { Summary } from './components/Summary';
import { ForecastPanel } from './components/ForecastPanel';
import { PriceChart } from './components/PriceChart';
import { LiveBadge } from './components/LiveBadge';
import { ChartSkeleton, ForecastSkeleton, SummarySkeleton } from './components/Skeletons';
import { useMonthData, type MonthState } from './hooks/useMonthData';
import { useLiveKline } from './hooks/useLiveKline';
import { useRecentDays } from './hooks/useRecentDays';
import { mergeLive, mergeLiveCandles } from './lib/live';
import { MONTH_NAMES, daysInMonth, isCurrentMonth, todayUTC } from './lib/dates';
import { forecastTomorrow, type Forecast } from './lib/forecast';
import { localZoneLabel } from './lib/format';
import { QUOTE, type CoinId } from './lib/types';
import { addRecentCoin, clearRecentCoins, loadRecentCoins } from './lib/recentCoins';

export default function App() {
  const t = todayUTC();
  const [ctl, setCtl] = useState<ControlsValue>({
    coin: 'ETH', year: t.year, month: t.month, mode: 'candle', showVol: true,
  });
  const [sel, setSel] = useState<number | null>(null);
  const symbol = `${ctl.coin}${QUOTE}`;
  const { state: fetched, retry, refresh: refreshMonth } = useMonthData(symbol, ctl.year, ctl.month);
  // The forecast is always for tomorrow, so it has its own data: the coin's last ~62 days up to today.
  const { state: recent, refresh: refreshRecent } = useRecentDays(symbol);
  const currentMonth = isCurrentMonth(ctl.year, ctl.month);

  // Live stream for today's candle. It feeds the forecast (tomorrow's estimated open) whatever month is on screen,
  // and the chart/tiles only when the current month is shown (past months are final).
  const [livePaused, setLivePaused] = useState(false);
  const onReconnected = () => {
    refreshRecent();
    if (currentMonth) refreshMonth();
  };
  const live = useLiveKline(symbol, !livePaused && recent.status === 'ready', onReconnected);
  const liveCandle = live.symbol === symbol ? live.candle : null;
  const state: MonthState = useMemo(() => {
    if (fetched.status !== 'ready' || !currentMonth) return fetched;
    const data = mergeLive(fetched.data, liveCandle, ctl.year, ctl.month);
    return data === fetched.data ? fetched : { status: 'ready', data };
  }, [fetched, liveCandle, currentMonth, ctl.year, ctl.month]);
  const recentCandles = useMemo(
    () => (recent.status === 'ready' ? mergeLiveCandles(recent.candles, liveCandle) : []),
    [recent, liveCandle],
  );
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

  // Always tomorrow: the day after the latest candle, from the last 30 completed days. Not tied to the active day.
  const forecast: Forecast | null = useMemo(() => {
    if (recent.status === 'error') return { ok: false, after: null, reason: recent.message, daysUsed: 0 };
    if (recent.status !== 'ready') return null;
    if (!recentCandles.length) return { ok: false, after: null, reason: 'No recent candles for this coin.', daysUsed: 0 };
    return forecastTomorrow(recentCandles);
  }, [recent, recentCandles]);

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
            <LiveBadge live={live} paused={livePaused} onToggle={() => setLivePaused((p) => !p)} waiting={recent.status === 'loading'} />
            <div className="muted small">Days are UTC (a day opens 07:00 Phnom Penh) · times in your zone ({localZoneLabel()})</div>
          </div>
        </header>

        <Controls value={ctl} onChange={update} recentCoins={recentCoins} onClearRecent={clearRecent} />
        {state.status === 'loading' ? <SummarySkeleton /> : <Summary coin={ctl.coin} day={candles[selIdx] ?? null} />}

        {recent.status === 'loading' ? <ForecastSkeleton /> : <ForecastPanel forecast={forecast} />}

        {state.status === 'loading' && <ChartSkeleton label={`Loading ${symbol} for ${monthLabel}`} />}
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
