import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchKlines } from '../api/binance';
import { QUOTE, type Candle, type CoinId } from '../lib/types';
import { applyMinutes, applyTick, BETS_KEY, closeBet, createBet, loadBets, parseBets, saveBets, type Bet, type NewBetInput } from '../lib/bets';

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

  useEffect(() => {
    setSaveFailed(!saveBets(bets));
  }, [bets]);

  // Another tab changed the wallet: take its version, so both tabs agree (and duplicates can't sneak in).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === BETS_KEY) setBets(parseBets(e.newValue));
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
        if (b.status !== 'open' || !tick) return b;
        const u = applyTick(b, tick);
        if (u !== b) changed = true;
        return u;
      });
      return changed ? next : prev;
    });
  }, []);

  // REST check of every open bet: on start, every minute, and when the tab becomes visible again.
  useEffect(() => {
    let cancelled = false;
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        for (const b of betsRef.current.filter((x) => x.status === 'open')) {
          if (cancelled) return;
          const now = Date.now();
          const end = Math.min(now, b.dayClose);
          if (b.checkedUntil > end) continue;
          const minutes: Candle[] = [];
          let start = b.checkedUntil;
          // Up to 1,440 minutes in a day; Binance returns at most 1,000 per request.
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

  const place = useCallback((input: Omit<NewBetInput, 'now'>): string | null => {
    // Check against what's saved too (another tab may have just placed the same side).
    const byId = new Map([...loadBets(), ...betsRef.current].map((b) => [b.id, b]));
    const res = createBet(input, [...byId.values()]);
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

  const reset = useCallback(() => setBets([]), []);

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
      const minutes: Candle[] = [];
      let start = b.checkedUntil;
      while (start <= now) {
        const page = await fetchKlines({ symbol, interval: '1m', startTime: start, endTime: now, limit: 1000 });
        if (!page.length) break;
        minutes.push(...page);
        start = page[page.length - 1].openTime + MIN;
        if (page.length < 1000) break;
      }
      const price = livePrice ?? minutes[minutes.length - 1]?.close ??
        (await fetchKlines({ symbol, interval: '1m', startTime: now - 2 * MIN, endTime: now, limit: 2 })).at(-1)?.close;
      if (price == null) return 'Couldn’t get the current price. Try again.';
      setBets((prev) => prev.map((x) => (x.id === id ? closeBet(applyMinutes(x, minutes, now), price, now) : x)));
      return null;
    } catch {
      return 'Couldn’t reach Binance to close it. Try again.';
    }
  }, []);

  return { bets, place, closeNow, applyTicks, exportJson, importJson, reset, saveFailed };
}
