/**
 * Where market data comes from. The app prefers real Binance futures; when the viewer's network can't reach it
 * (blocked, region-restricted, or the dev proxy can't get through), it falls back to the futures testnet, which
 * has the same `/fapi/v1` API and streams but prices that only roughly track the real market.
 *
 * The choice is made once, before the app renders (see main.tsx), so every request and stream uses the same source.
 */
export interface DataSource {
  kind: 'live' | 'testnet';
  /** REST base, e.g. https://fapi.binance.com (paths are appended as /fapi/v1/...). */
  rest: string;
  /** WebSocket base, e.g. wss://fstream.binance.com/market/ws */
  ws: string;
}

const env = import.meta.env ?? {};

export const LIVE: DataSource = {
  kind: 'live',
  rest: (env.VITE_BINANCE_BASE as string | undefined) ?? '/binance',
  ws: (env.VITE_BINANCE_WS as string | undefined) ?? 'wss://fstream.binance.com/market/ws',
};

/** Set VITE_BINANCE_FALLBACK_BASE to an empty string to turn the fallback off. */
const fallbackRest = (env.VITE_BINANCE_FALLBACK_BASE as string | undefined) ?? 'https://testnet.binancefuture.com';
export const TESTNET: DataSource | null = fallbackRest
  ? {
      kind: 'testnet',
      rest: fallbackRest,
      ws: (env.VITE_BINANCE_FALLBACK_WS as string | undefined) ?? 'wss://fstream.binancefuture.com/market/ws',
    }
  : null;

let current: DataSource = LIVE;

export const currentSource = (): DataSource => current;
export const restBase = (): string => current.rest;
export const wsBase = (): string => current.ws;

/** For tests. */
export function setSource(s: DataSource): void {
  current = s;
}

/** HTTP status of GET {base}/fapi/v1/time, or 0 when it can't be reached within `timeoutMs`. */
async function probe(base: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<number> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return (await fetchImpl(`${base}/fapi/v1/time`, { signal: ctl.signal })).status;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

const ok = (status: number) => status >= 200 && status < 300;

/**
 * Probe real Binance; if it doesn't answer, switch to the testnet. A rate-limit answer (429/418) still means
 * Binance is reachable, so it keeps the live source. If the testnet is unreachable too, stay on live so the
 * app's usual error messages explain what's wrong.
 */
export async function resolveSource(
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; live?: DataSource; fallback?: DataSource | null } = {},
): Promise<DataSource> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 4000;
  const live = opts.live ?? LIVE;
  const fallback = opts.fallback === undefined ? TESTNET : opts.fallback;

  const status = await probe(live.rest, fetchImpl, timeoutMs);
  const liveOk = ok(status) || status === 429 || status === 418;
  current = liveOk || !fallback || !ok(await probe(fallback.rest, fetchImpl, timeoutMs)) ? live : fallback;
  return current;
}
