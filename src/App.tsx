import { useEffect, useMemo, useRef, useState } from 'react';
import { ModeSwitch, type ControlsValue } from './components/Controls';
import { CoinPicker } from './components/CoinPicker';
import { Summary } from './components/Summary';
import { MyPositions } from './components/MyPositions';
import { HeaderClock } from './components/HeaderClock';
import { PriceChart } from './components/PriceChart';
import { PredictBar } from './components/PredictBar';
import { WalletButton, WalletDrawer } from './components/Wallet';
import { useBets } from './hooks/useBets';
import { useLiveBetPrices } from './hooks/useLiveBetPrices';
import { summarize, type LivePrice } from './lib/bets';
import { ChartSkeleton } from './components/Skeletons';
import { useLiveKline } from './hooks/useLiveKline';
import { useRecentDays } from './hooks/useRecentDays';
import { useCoinRoute } from './hooks/useCoinRoute';
import { mergeLiveCandles } from './lib/live';
import { forecastTomorrow, type Forecast } from './lib/forecast';
import { QUOTE, type Candle, type CoinId, type GraphMode } from './lib/types';
import { addRecentCoin, clearRecentCoins, loadRecentCoins } from './lib/recentCoins';

/** The chart always shows the last 30 UTC days, today included. */
const CHART_DAYS = 30;

export default function App() {
  // The coin is in the address (#/BTC): bookmarkable, shareable, Back / Forward switch coins.
  const [coin, goCoin] = useCoinRoute('ETH');
  const [mode, setMode] = useState<GraphMode>('candle');
  const ctl: ControlsValue = { coin, mode };
  useEffect(() => {
    document.title = `${coin}/${QUOTE} · Crypto Daily`;
  }, [coin]);
  // The active day, by its open time (not its index), so it stays put when a new day starts or the coin changes.
  const [selTime, setSelTime] = useState<number | null>(null);
  const symbol = `${ctl.coin}${QUOTE}`;
  // One source for the chart, the market bar and the forecast: the coin's last ~62 daily candles up to today.
  const { state: recent, refresh: refreshRecent, retry } = useRecentDays(symbol);

  // Live stream for today's candle; after a reconnect, refetch to fill any gap it missed.
  const live = useLiveKline(symbol, recent.status === 'ready', refreshRecent);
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
  const recentCandles = useMemo(
    () => (recent.status === 'ready' ? mergeLiveCandles(recent.candles, liveCandle) : []),
    [recent, liveCandle],
  );
  const candles = useMemo(() => recentCandles.slice(-CHART_DAYS), [recentCandles]);
  const [recentCoins, setRecentCoins] = useState<CoinId[]>(() => loadRecentCoins());
  // Last coin that loaded fine, so an unknown symbol can offer a way back.
  const lastGood = useRef<CoinId>(ctl.coin);

  // Save a typed coin to Recent only once Binance has confirmed the pair (and returned candles).
  useEffect(() => {
    if (recent.status !== 'ready') return;
    lastGood.current = ctl.coin;
    if (recent.candles.length > 0) setRecentCoins((list) => addRecentCoin(ctl.coin, list));
  }, [recent, ctl.coin]);

  // A new coin keeps the day you were looking at (same dates).
  const update = (patch: Partial<ControlsValue>) => {
    if (patch.coin) goCoin(patch.coin);
    if (patch.mode) setMode(patch.mode);
  };
  const clearRecent = () => setRecentCoins(clearRecentCoins());

  // Active day: what you picked on the chart, otherwise today (the newest candle).
  const picked = selTime == null ? -1 : candles.findIndex((c) => c.openTime === selTime);
  const selIdx = picked >= 0 ? picked : candles.length - 1;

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
            <HeaderClock />
            <WalletButton bets={wallet.bets} start={wallet.start} onOpen={() => setWalletOpen(true)} />
          </div>
        </header>


        {/* Body: controls, summary and chart on the left; the order ticket on the right, the same height (stacked below 1100px). My Positions is a full-width row below. */}
        <div className="dash-body">
          <div className="dash-main">
            {/* Market bar: coin picker and the active day's numbers in one card. Always rendered,
                so the coin picker stays usable while a coin loads or fails. */}
            <Summary
              coin={ctl.coin}
              day={candles[selIdx] ?? null}
              forecast={forecast}
              picker={<CoinPicker compact value={ctl.coin} recent={recentCoins} onSelect={(coin) => update({ coin })} onClearRecent={clearRecent} />}
            />
            {recent.status === 'loading' && <ChartSkeleton label={`Loading ${symbol}, last ${CHART_DAYS} days`} />}
            {recent.status === 'error' && (
              <Placeholder>
                <div className="strong">Couldn’t load data</div>
                <div>{recent.message}</div>
                {recent.kind === 'invalid-symbol' ? (
                  lastGood.current !== ctl.coin && (
                    <button type="button" className="retry" onClick={() => update({ coin: lastGood.current })}>Back to {lastGood.current}</button>
                  )
                ) : (
                  <button type="button" className="retry" onClick={retry}>Retry</button>
                )}
              </Placeholder>
            )}
            {recent.status === 'ready' && candles.length === 0 && (
              <Placeholder>
                <div className="strong">No recent data</div>
                <div>{symbol} has no daily candles on Binance in the last {CHART_DAYS} days. Try another coin.</div>
              </Placeholder>
            )}
            {recent.status === 'ready' && candles.length > 0 && (
              <PriceChart
                candles={candles}
                days={CHART_DAYS}
                mode={ctl.mode}
                selIdx={selIdx}
                onSelect={(i) => setSelTime(candles[i]?.openTime ?? null)}
                modeSwitch={<ModeSwitch value={ctl.mode} onChange={(mode) => update({ mode })} />}
              />
            )}
          </div>
          <aside className="dash-side" aria-label="Order ticket and positions">
            <PredictBar
              coin={ctl.coin}
              live={liveCandle}
              liveFresh={liveFresh}
              bets={wallet.bets}
              typical={typicalMoves}
              onPlace={(side, target, qty, sl) => (liveCandle ? wallet.place({ coin: ctl.coin, side, target, qty, sl, live: liveCandle }) : 'Waiting for the live price…')}
              costs={wallet.costs}
              leverage={wallet.leverage}
              onLeverage={wallet.setLeverage}
              available={summarize(wallet.bets, wallet.start).available}
            />
          </aside>
        </div>
        <MyPositions
          bets={wallet.bets}
          coin={ctl.coin}
          liveByCoin={liveByCoin}
          onCloseBet={wallet.closeNow}
          onEditBet={wallet.editNow}
          onSelectCoin={(c) => update({ coin: c })}
        />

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

        <footer className="footer">
          <span>Created by <strong className="footer-name">dona.dev</strong></span>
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
