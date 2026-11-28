import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IntervalSwitch, ModeSwitch, type ControlsValue } from './components/Controls';
import { CoinPicker } from './components/CoinPicker';
import { Summary } from './components/Summary';
import { MyPositions } from './components/MyPositions';
import { HeaderClock } from './components/HeaderClock';
import { PriceChart } from './components/PriceChart';
import { PredictBar } from './components/PredictBar';
import { WalletButton, WalletDrawer } from './components/Wallet';
import { useBets } from './hooks/useBets';
import { useLiveBetPrices } from './hooks/useLiveBetPrices';
import { summarize, type BetSide, type LivePrice } from './lib/bets';
import { ChartSkeleton } from './components/Skeletons';
import { useLiveKline } from './hooks/useLiveKline';
import { useRecentDays } from './hooks/useRecentDays';
import { useCoinRoute } from './hooks/useCoinRoute';
import { useOlderDays } from './hooks/useOlderDays';
import { useIntradayCandles } from './hooks/useIntradayCandles';
import { DEFAULT_VIEW, intervalLabel, isIntraday, loadInterval, saveInterval, type Interval } from './lib/intervals';
import { mergeLiveCandles } from './lib/live';
import { forecastTomorrow, type Forecast } from './lib/forecast';
import { QUOTE, type Candle, type CoinId, type GraphMode } from './lib/types';
import { fmtPrice } from './lib/format';
import { addRecentCoin, clearRecentCoins, loadRecentCoins } from './lib/recentCoins';
import { currentSource } from './api/source';

/** Days in view when a coin opens (today included); the wheel / a pinch zooms between MIN and MAX. */
const CHART_DAYS = 30;
const MIN_DAYS = 10;
const MAX_DAYS = 1000;
/** Start loading the next older page when the view gets this close to the oldest loaded day. */
const PREFETCH_DAYS = 30;

const noHover = () => {};

export default function App() {
  // The coin is in the address (#/BTC): bookmarkable, shareable, Back / Forward switch it.
  const { coin, goCoin } = useCoinRoute('ETH');
  const [mode, setMode] = useState<GraphMode>('candle');
  // Candle period of the chart. Intraday periods change the chart only: positions, forecast and the market bar stay daily.
  const [interval, setIntervalState] = useState<Interval>(loadInterval);
  const intraday = isIntraday(interval);
  const ctl: ControlsValue = { coin, mode };
  // The active day, by its open time (not its index), so it stays put when a new day starts or the coin changes.
  // The day the pointer is on in the chart (its open time); the market bar shows it, or today when null.
  const [hoverTime, setHoverTime] = useState<number | null>(null);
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
  // Tab title: "67,432.10 · BTC/USDT · Crypto Daily". The price shows only while it is fresh, so a dead stream never leaves a stale number in the tab.
  const titlePrice = liveFresh && liveCandle ? fmtPrice(liveCandle.close) : null;
  useEffect(() => {
    document.title = titlePrice ? `${titlePrice} · ${coin}/${QUOTE} · Crypto Daily` : `${coin}/${QUOTE} · Crypto Daily`;
  }, [coin, titlePrice]);

  const wallet = useBets();
  const [walletOpen, setWalletOpen] = useState(false);

  // Live prices for every coin with an open prediction, so results and Close work whichever coin is on screen.
  const betCoins = useMemo(
    () => [...new Set(wallet.bets.filter((b) => (b.status === 'open' || b.status === 'pending') && b.coin !== ctl.coin).map((b) => b.coin))],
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
  // Scrolling back: older days load page by page and sit in front of the recent ones.
  const older = useOlderDays(symbol, recentCandles[0]?.openTime ?? null);
  const dailyCandles = useMemo(() => {
    const first = recentCandles[0]?.openTime ?? Infinity;
    return [...older.candles.filter((c) => c.openTime < first), ...recentCandles];
  }, [older.candles, recentCandles]);
  // Intraday periods: their own candles (latest page, older pages on demand) and their own live stream.
  const intra = useIntradayCandles(symbol, interval, intraday);
  const intraLive = useLiveKline(symbol, intraday && intra.status === 'ready', intra.refresh, interval);
  const intraTick = intraLive.symbol === symbol && intraLive.interval === interval ? intraLive.candle : null;
  const intraCandles = useMemo(() => mergeLiveCandles(intra.candles, intraTick), [intra.candles, intraTick]);
  // What the chart draws: daily candles (with the older pages) or the intraday ones.
  const allCandles = intraday ? intraCandles : dailyCandles;
  const olderLoading = intraday ? intra.loadingOlder : older.loading;
  const olderDone = intraday ? intra.done : older.done;
  const olderError = intraday ? intra.olderError : older.error;
  const loadOlder = intraday ? intra.loadOlder : older.loadMore;
  // Chart view: how many days (zoom) and how far back from today (scroll). A new coin starts at today, same zoom.
  const [zoom, setZoom] = useState(CHART_DAYS);
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [symbol]);
  const changeInterval = (next: Interval) => {
    if (next === interval) return;
    saveInterval(next);
    setIntervalState(next);
    setZoom(DEFAULT_VIEW[next]); // each period opens at a sensible width (96 × 15m ≈ a day, 30 × 1D ≈ a month)
    setOffset(0);
  };
  // Zooming out past the loaded history shows what's loaded and asks for more.
  const shown = Math.min(zoom, allCandles.length);
  const maxOffset = Math.max(0, allCandles.length - shown);
  const off = Math.min(offset, maxOffset);
  const candles = useMemo(() => allCandles.slice(allCandles.length - shown - off, allCandles.length - off), [allCandles, shown, off]);
  const changeView = (days: number, nextOffset: number) => {
    const d = Math.max(MIN_DAYS, Math.min(MAX_DAYS, Math.round(days)));
    setZoom(d);
    setOffset(Math.max(0, Math.min(Math.round(nextOffset), allCandles.length - Math.min(d, allCandles.length))));
  };
  // Fetch the next older page before the view reaches the oldest loaded day (or when zoomed out past it).
  const needOlder = allCandles.length - (shown + off) < PREFETCH_DAYS || zoom > allCandles.length;
  const chartReady = intraday ? intra.status === 'ready' : recent.status === 'ready' && recentCandles.length > 0;
  useEffect(() => {
    if (chartReady && needOlder && !olderDone && !olderLoading && !olderError) loadOlder();
  }, [chartReady, needOlder, olderDone, olderLoading, olderError, loadOlder]);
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

  // Day shown in the market bar: the one hovered on the chart, otherwise today (the newest candle).
  const latest = dailyCandles[dailyCandles.length - 1] ?? null;
  const selected = (hoverTime == null ? null : dailyCandles.find((c) => c.openTime === hoverTime)) ?? latest;
  // Entry lines on the chart: open positions and waiting limit orders on the coin on screen.
  const chartPositions = useMemo(() => wallet.bets.filter((b) => b.coin === ctl.coin && (b.status === 'open' || b.status === 'pending')), [wallet.bets, ctl.coin]);

  // Always tomorrow: the day after the latest candle, from the last 30 completed days. Not tied to the active day.
  const forecast: Forecast | null = useMemo(() => {
    if (recent.status === 'error') return { ok: false, after: null, reason: recent.message, daysUsed: 0 };
    if (recent.status !== 'ready') return null;
    if (!recentCandles.length) return { ok: false, after: null, reason: 'No recent candles for this coin.', daysUsed: 0 };
    return forecastTomorrow(recentCandles);
  }, [recent, recentCandles]);
  // Stable props, so zooming / hovering the chart doesn't re-render the order ticket and the positions table.
  const typicalMoves = useMemo(() => (forecast?.ok
    ? { high: +(forecast.estOpen * forecast.bands.up50).toPrecision(2), low: +(forecast.estOpen * forecast.bands.down50).toPrecision(2) }
    : null), [forecast]);
  const selectCoin = useCallback((c: CoinId) => goCoin(c), [goCoin]);
  const placeOrder = useCallback(
    (side: BetSide, target: number | undefined, qty: number, sl: number | undefined, limit?: number) =>
      (liveCandle ? wallet.place({ coin: ctl.coin, side, target, qty, sl, limit, live: liveCandle }) : 'Waiting for the live price…'),
    [liveCandle, wallet.place, ctl.coin],
  );
  const available = useMemo(() => summarize(wallet.bets, wallet.start).available, [wallet.bets, wallet.start]);

  return (
    <div className="page">
      <div className="container">
        <header className="header">
          <div className="brand">
            <Logo />
            <div>
              <h1>
                Crypto Daily
                {currentSource().kind === 'testnet' && (
                  <span className="source-badge" title="Binance isn't reachable from this network, so prices come from the Binance futures testnet. They roughly track the real market but aren't real.">
                    Testnet data
                  </span>
                )}
              </h1>
              <div className="muted small">Binance · {intraday ? `${intervalLabel(interval)} chart · daily positions` : 'daily candles (1D)'}</div>
            </div>
          </div>
          <div className="header-actions">
            <HeaderClock />
            <WalletButton bets={wallet.bets} start={wallet.start} liveByCoin={liveByCoin} onOpen={() => setWalletOpen(true)} />
          </div>
        </header>


        {/* Body: controls, summary and chart on the left; the order ticket on the right, the same height (stacked below 1100px). My Positions is a full-width row below. */}
        <div className="dash-body">
          <div className="dash-main">
            {/* Market bar: coin picker and the active day's numbers in one card. Always rendered,
                so the coin picker stays usable while a coin loads or fails. */}
            <Summary
              coin={ctl.coin}
              day={selected}
              forecast={forecast}
              picker={<CoinPicker compact value={ctl.coin} recent={recentCoins} onSelect={(coin) => update({ coin })} onClearRecent={clearRecent} />}
            />
            {recent.status === 'loading' && <ChartSkeleton label={`Loading ${symbol}, last ${CHART_DAYS} days`} />}
            {recent.status === 'ready' && intraday && intra.status === 'loading' && <ChartSkeleton label={`Loading ${symbol}, ${intervalLabel(interval)} candles`} />}
            {recent.status === 'ready' && intraday && intra.status === 'error' && (
              <Placeholder>
                <div className="strong">Couldn’t load {intervalLabel(interval)} candles</div>
                <div>{intra.error}</div>
                <button type="button" className="retry" onClick={intra.retry}>Retry</button>
                <button type="button" className="link-btn" onClick={() => changeInterval('1d')}>Back to daily</button>
              </Placeholder>
            )}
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
            {recent.status === 'ready' && !intraday && candles.length === 0 && (
              <Placeholder>
                <div className="strong">No recent data</div>
                <div>{symbol} has no daily candles on Binance in the last {CHART_DAYS} days. Try another coin.</div>
              </Placeholder>
            )}
            {recent.status === 'ready' && candles.length > 0 && (!intraday || intra.status === 'ready') && (
              <PriceChart
                candles={candles}
                mode={ctl.mode}
                latest={intraday ? candles[candles.length - 1] : (latest ?? candles[candles.length - 1])}
                interval={interval}
                // The market bar is daily: an intraday candle must not drive it (a 00:00 UTC candle would match a day).
                onHover={intraday ? noHover : setHoverTime}
                positions={chartPositions}
                view={{
                  days: shown,
                  offset: off,
                  onChange: changeView,
                  loadingOlder: olderLoading,
                  atStart: olderDone && shown + off >= allCandles.length,
                  olderError,
                  onRetryOlder: loadOlder,
                  onToday: () => setOffset(0),
                }}
                intervalSwitch={<IntervalSwitch value={interval} onChange={changeInterval} />}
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
              onPlace={placeOrder}
              costs={wallet.costs}
              leverage={wallet.leverage}
              onLeverage={wallet.setLeverage}
              available={available}
            />
          </aside>
        </div>
        <MyPositions
          bets={wallet.bets}
          coin={ctl.coin}
          liveByCoin={liveByCoin}
          onCloseBet={wallet.closeNow}
          onCancelOrder={wallet.cancelNow}
          onEditBet={wallet.editNow}
          onSelectCoin={selectCoin}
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
