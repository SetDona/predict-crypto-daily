import type { AccountSummary, OrderRow } from '../../server/testnet';

export type { AccountSummary, Balance, OrderRow } from '../../server/testnet';

/**
 * Browser side of the Binance Spot Testnet connection. It only talks to /testnet/* on the local dev server
 * (server/testnet.ts), which holds the key and signs requests. No key or secret ever reaches the browser.
 */

/** 'unavailable': no /testnet endpoint (not running `npm run dev`, e.g. a production build). */
export type TestnetStatus = 'unavailable' | 'not-configured' | 'configured';

export class TestnetClientError extends Error {
  constructor(message: string, public readonly unavailable = false) {
    super(message);
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/testnet${path}`, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new TestnetClientError('The local dev server isn’t responding.', true);
  }
  // Without the dev-server plugin, the request falls through to index.html (or a 404).
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) {
    throw new TestnetClientError('Testnet needs the local dev server (npm run dev).', true);
  }
  const body = await res.json();
  if (!res.ok) throw new TestnetClientError(body?.error ?? `Testnet error (HTTP ${res.status}).`);
  return body as T;
}

export async function fetchTestnetStatus(signal?: AbortSignal): Promise<TestnetStatus> {
  try {
    const s = await getJson<{ configured: boolean }>('/status', signal);
    return s.configured ? 'configured' : 'not-configured';
  } catch (e) {
    if (e instanceof TestnetClientError && e.unavailable) return 'unavailable';
    throw e;
  }
}

export const fetchTestnetAccount = (signal?: AbortSignal) => getJson<AccountSummary>('/account', signal);

export const fetchTestnetOrders = (symbol: string, signal?: AbortSignal) =>
  getJson<OrderRow[]>(`/orders?symbol=${encodeURIComponent(symbol)}`, signal);
