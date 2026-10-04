import { useEffect, useMemo, useRef, useState } from 'react';
import { Controls, type ControlsValue } from './components/Controls';
import { Summary } from './components/Summary';
import { EstimateLine } from './components/EstimateLine';
import { PriceChart } from './components/PriceChart';
import { PredictBar } from './components/PredictBar';
import { WalletButton, WalletDrawer } from './components/Wallet';
import { TestnetButton, TestnetDrawer } from './components/Testnet';
import { useBets } from './hooks/useBets';
import { useLiveBetPrices } from './hooks/useLiveBetPrices';
import { summarize, type LivePrice } from './lib/bets';
import { ChartSkeleton, SummarySkeleton } from './components/Skeletons';
import { useMonthData, type MonthState } from './hooks/useMonthData';
import { useLiveKline } from './hooks/useLiveKline';
import { useRecentDays } from './hooks/useRecentDays';
import { mergeLive, mergeLiveCandles } from './lib/live';
import { MONTH_NAMES, daysInMonth, isCurrentMonth, todayUTC } from './lib/dates';
import { forecastTomorrow, type Forecast } from './lib/forecast';
import { localZoneLabel } from './lib/format';
import { QUOTE, type Candle, type CoinId } from './lib/types';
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
  const onReconnected = () => {
    refreshRecent();
    if (currentMonth) refreshMonth();
  };
  const live = useLiveKline(symbol, recent.status === 'ready', onReconnected);
  const liveCandle = live.symbol === symbol ? live.candle : null;
  // Bets take their entry from the live price, so it must be current (not a stale tick from a dead connection).
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);
  const liveFresh = live.status === 'live' && !!liveCandle?.live && live.lastUpdate != null && Math.max(clock, live.lastUpdate) - live.lastUpdate < 15_000;

  const wallet = useBets();
  const [walletOpen, setWalletOpen] = useState(false);
  const [testnetOpen, setTestnetOpen] = useState(false);

  // Live prices for every coin with an open prediction, so results and Close work whichever coin is on screen.
  const betCoins = useMemo(
    () => [...new Set(wallet.bets.filter((b) => b.status === 'open' && b.coin !== ctl.coin).map((b) => b.coin))],
    [wallet.bets, ctl.coin],
  );
  const others = useLiveBetPrices(betCoins);
  const liveByCoin = useMemo(() => {
    const m: Record<string, LivePrice> = {};
    for (const [coin, candle] of Object.entries(others.candles)) {
      const at = others.updated[coin] ?? 0;
      m[coin] = { candle, fresh: candle.live && Math.max(clock, at) - at < 15_000 };
    }
    if (liveCandle) m[ctl.coin] = { candle: liveCandle, fresh: liveFresh };
    return m;
  }, [others, liveCandle, liveFresh, ctl.coin, clock]);
  useEffect(() => {
    const ticks: Record<string, Candle> = { ...others.candles };
    if (liveCandle) ticks[ctl.coin] = liveCandle;
    wallet.applyTicks(ticks);
  }, [others.candles, liveCandle, ctl.coin, wallet.applyTicks]);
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
  const typicalMoves = forecast?.ok
    ? { high: +(forecast.estOpen * forecast.bands.up50).toPrecision(2), low: +(forecast.estOpen * forecast.bands.down50).toPrecision(2) }
    : null;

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
          <div className="header-actions">
            <TestnetButton onOpen={() => setTestnetOpen(true)} />
            <WalletButton bets={wallet.bets} start={wallet.start} onOpen={() => setWalletOpen(true)} />
          </div>
        </header>

        <Controls value={ctl} onChange={update} recentCoins={recentCoins} onClearRecent={clearRecent} />
        {state.status === 'loading' ? <SummarySkeleton /> : <Summary coin={ctl.coin} day={candles[selIdx] ?? null} />}

        <EstimateLine forecast={forecast} />
        <PredictBar
          coin={ctl.coin}
          live={liveCandle}
          liveFresh={liveFresh}
          bets={wallet.bets}
          typical={typicalMoves}
          onPlace={(side, target, qty) => (liveCandle ? wallet.place({ coin: ctl.coin, side, target, qty, live: liveCandle }) : 'Waiting for the live price…')}
          onOpenHistory={() => setWalletOpen(true)}
          onCloseBet={wallet.closeNow}
          onSelectCoin={(c) => update({ coin: c })}
          liveByCoin={liveByCoin}
          costs={wallet.costs}
          leverage={wallet.leverage}
          onLeverage={wallet.setLeverage}
          available={summarize(wallet.bets, wallet.start).available}
        />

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

        {walletOpen && (
          <WalletDrawer
            bets={wallet.bets}
            onClose={() => setWalletOpen(false)}
            liveByCoin={liveByCoin}
            exportJson={wallet.exportJson}
            importJson={wallet.importJson}
            reset={wallet.reset}
            start={wallet.start}
            startedAt={wallet.startedAt}
            saveFailed={wallet.saveFailed}
            closeBet={wallet.closeNow}
            costs={wallet.costs}
            setCosts={wallet.setCosts}
          />
        )}

        {testnetOpen && <TestnetDrawer symbol={symbol} onClose={() => setTestnetOpen(false)} />}

        <footer className="footer muted small">
          <span>Data: Binance public market data. Days are UTC (a day opens 07:00 Phnom Penh); times in your zone ({localZoneLabel()}). Virtual money; not trading advice.</span>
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
