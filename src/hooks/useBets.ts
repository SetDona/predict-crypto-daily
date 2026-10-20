import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchKlines } from '../api/binance';
import { QUOTE, type Candle, type CoinId } from '../lib/types';
import {
  applyMinutes, applyTick, BETS_KEY, cancelOrder, closeBet, editTpSl, COSTS_KEY, createBet, loadBets, loadCostSettings, parseBets, parseCostSettings,
  loadLeverage, loadWalletStart, parseWalletStart, saveBets, saveCostSettings, saveLeverage, saveWalletStart, summarize, WALLET_KEY,
  type Bet, type CostSettings, type NewBetInput, type WalletStart,
} from '../lib/bets';

const CHECK_EVERY_MS = 60_000;
const MIN = 60_000;

/**
 * The prediction wallet: bets saved in this browser, settled by live ticks (`applyTicks`, for every coin with a
 * live price) and by one-minute candles from Binance for every open bet (so bets left open while the app was
 * closed still settle correctly).
 */
export function useBets() {
  const [bets, setBets] = useState<Bet[]>(() => loadBets());
  const [saveFailed, setSaveFailed] = useState(false);
  const betsRef = useRef(bets);
  betsRef.current = bets;
  // Futures-style fees and funding for NEW bets; each bet keeps the rates it was placed with.
  const [costs, setCostsState] = useState<CostSettings>(() => loadCostSettings());
  const costsRef = useRef(costs);
  costsRef.current = costs;
  const setCosts = useCallback((c: CostSettings) => {
    setCostsState(c);
    saveCostSettings(c);
  }, []);
  // Starting balance (default $1,000); the balance is this plus every settled result.
  const [start, setStart] = useState<WalletStart>(() => loadWalletStart());
  const startRef = useRef(start);
  startRef.current = start;
  // Leverage for new bets (isolated margin), remembered in this browser.
  const [leverage, setLeverageState] = useState(() => loadLeverage());
  const leverageRef = useRef(leverage);
  leverageRef.current = leverage;
  const setLeverage = useCallback((n: number) => {
    setLeverageState(n);
    saveLeverage(n);
  }, []);

  useEffect(() => {
    setSaveFailed(!saveBets(bets));
  }, [bets]);

  // Another tab changed the wallet: take its version, so both tabs agree (and duplicates can't sneak in).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === BETS_KEY) setBets(parseBets(e.newValue));
      if (e.key === COSTS_KEY) setCostsState(parseCostSettings(e.newValue));
      if (e.key === WALLET_KEY) setStart(parseWalletStart(e.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  /** Live ticks by coin: instant target hits / day-close settlement. */
  const applyTicks = useCallback((byCoin: Record<CoinId, Candle>) => {
    setBets((prev) => {
      let changed = false;
      const next = prev.map((b) => {
        const tick = byCoin[b.coin];
        if ((b.status !== 'open' && b.status !== 'pending') || !tick) return b;
        const u = applyTick(b, tick);
        if (u !== b) changed = true;
        return u;
      });
      return changed ? next : prev;
    });
  }, []);

  // REST check of every open bet and waiting limit order: on start, every minute, and when the tab becomes visible again.
  useEffect(() => {
    let cancelled = false;
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        for (const b of betsRef.current.filter((x) => x.status === 'open' || x.status === 'pending')) {
          if (cancelled) return;
          const now = Date.now();
          const end = now;
          if (b.checkedUntil > end) continue;
          const minutes: Candle[] = [];
          let start = b.checkedUntil;
          // A position can run for days; Binance returns at most 1,000 minutes per request, so page through.
          while (start <= end && !cancelled) {
            const page = await fetchKlines({ symbol: `${b.coin}${QUOTE}`, interval: '1m', startTime: start, endTime: end, limit: 1000 });
            if (!page.length) break;
            minutes.push(...page);
            start = page[page.length - 1].openTime + MIN;
            if (page.length < 1000) break;
          }
          if (cancelled || !minutes.length) continue;
          setBets((prev) => prev.map((x) => (x.id === b.id ? applyMinutes(x, minutes, Date.now()) : x)));
        }
      } catch {
        // Network trouble: try again on the next round.
      } finally {
        running = false;
      }
    };
    check();
    const id = setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const place = useCallback((input: Omit<NewBetInput, 'now' | 'rates' | 'leverage' | 'available'>): string | null => {
    // Check against what's saved too (another tab may have just placed the same side).
    const byId = new Map([...loadBets(), ...betsRef.current].map((b) => [b.id, b]));
    const c = costsRef.current;
    const all = [...byId.values()];
    const available = summarize(all, startRef.current.start).available;
    const res = createBet({ ...input, rates: c.on ? c.rates : undefined, leverage: leverageRef.current, available }, all);
    if ('error' in res) return res.error;
    setBets((prev) => [...prev, res]);
    return null;
  }, []);

  const exportJson = useCallback(() => JSON.stringify(betsRef.current, null, 2), []);

  /** Merge bets from a backup file; returns how many were added or updated. */
  const importJson = useCallback((text: string): number => {
    const incoming = parseBets(text);
    if (!incoming.length) return 0;
    setBets((prev) => {
      const byId = new Map(prev.map((b) => [b.id, b]));
      incoming.forEach((b) => byId.set(b.id, b));
      return [...byId.values()].sort((a, b) => a.placedAt - b.placedAt);
    });
    return incoming.length;
  }, []);

  /** Delete every prediction and start again from `amount`. */
  const reset = useCallback((amount: number) => {
    const w = { start: amount, since: Date.now() };
    setBets([]);
    setStart(w);
    saveWalletStart(w);
  }, []);

  /**
   * Close an open bet now. First catch up on the minutes since the last check (a target already reached still wins
   * at the target), then settle at the live price (the coin on screen) or the latest one-minute close from Binance.
   * Returns an error message, or null when done.
   */
  const closeNow = useCallback(async (id: string, livePrice: number | null): Promise<string | null> => {
    const b = betsRef.current.find((x) => x.id === id);
    if (!b || b.status !== 'open') return null;
    const now = Date.now();
    try {
      const symbol = `${b.coin}${QUOTE}`;
      const minutes = await minutesSince(b, now);
      const price = livePrice ?? minutes[minutes.length - 1]?.close ??
        (await fetchKlines({ symbol, interval: '1m', startTime: now - 2 * MIN, endTime: now, limit: 2 })).at(-1)?.close;
      if (price == null) return 'Couldn’t get the current price. Try again.';
      setBets((prev) => prev.map((x) => (x.id === id ? closeBet(applyMinutes(x, minutes, now), price, now) : x)));
      return null;
    } catch {
      return 'Couldn’t reach Binance to close it. Try again.';
    }
  }, []);

  /**
   * Cancel a waiting limit order. First catch up on the minutes since the last check: if its price was already
   * reached, it has filled and stays as a position (and the message says so).
   */
  const cancelNow = useCallback(async (id: string): Promise<string | null> => {
    const b = betsRef.current.find((x) => x.id === id);
    if (!b || b.status !== 'pending') return null;
    const now = Date.now();
    try {
      const caught = applyMinutes(b, await minutesSince(b, now), now);
      setBets((prev) => prev.map((x) => (x.id === id && x.status === 'pending' ? cancelOrder(caught, now) : x)));
      return caught.status === 'pending' ? null : 'It had already filled, so it’s an open position now. Close it instead.';
    } catch {
      return 'Couldn’t reach Binance to check the latest prices. Try again.';
    }
  }, []);

  /**
   * Change an open position's TP and SL. First catch up on the minutes since the last check (a level already
   * reached settles the bet as before), then apply the new levels from now on. Needs the coin's live candle.
   */
  const editNow = useCallback(async (id: string, target: number | undefined, sl: number | undefined, live: Candle): Promise<string | null> => {
    const b = betsRef.current.find((x) => x.id === id);
    if (!b || (b.status !== 'open' && b.status !== 'pending')) return 'This position has already closed.';
    const now = Date.now();
    try {
      const minutes = await minutesSince(b, now);
      const caught = applyMinutes(b, minutes, now);
      if (caught.status !== 'open' && caught.status !== 'pending') {
        setBets((prev) => prev.map((x) => (x.id === id ? caught : x)));
        return 'This position closed before the change (a level was already reached).';
      }
      const res = editTpSl(caught, target, sl, live, now);
      if ('error' in res) return res.error;
      setBets((prev) => prev.map((x) => (x.id === id && (x.status === 'open' || x.status === 'pending') ? res : x)));
      return null;
    } catch {
      return 'Couldn’t reach Binance to check the latest prices. Try again.';
    }
  }, []);

  return { bets, place, closeNow, cancelNow, editNow, applyTicks, exportJson, importJson, reset, saveFailed, costs, setCosts, start: start.start, startedAt: start.since, leverage, setLeverage };
}

/** One-minute candles for a bet's coin from its bookmark up to `now` (pages of up to 1,000). */
async function minutesSince(b: Bet, now: number): Promise<Candle[]> {
  const symbol = `${b.coin}${QUOTE}`;
  const minutes: Candle[] = [];
  let start = b.checkedUntil;
  while (start <= now) {
    const page = await fetchKlines({ symbol, interval: '1m', startTime: start, endTime: now, limit: 1000 });
    if (!page.length) break;
    minutes.push(...page);
    start = page[page.length - 1].openTime + MIN;
    if (page.length < 1000) break;
  }
  return minutes;
}
