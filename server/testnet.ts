import { createHmac } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

/**
 * Binance Spot Testnet, read-only, run inside the Vite dev server.
 *
 * The browser never sees the API secret: it calls /testnet/* on the local dev server, and this module signs the
 * request with the secret from .env.local (BINANCE_TESTNET_KEY / BINANCE_TESTNET_SECRET) and forwards it to the
 * testnet. Only GET endpoints are exposed, so nothing here can place or cancel orders.
 */

export const DEFAULT_BASE = 'https://testnet.binance.vision';

/** HMAC-SHA256 of the query string, hex. This is Binance's request signature. */
export function sign(query: string, secret: string): string {
  return createHmac('sha256', secret).update(query).digest('hex');
}

export class TestnetError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: number) {
    super(message);
  }
}

export interface Balance {
  asset: string;
  free: number;
  locked: number;
  total: number;
  /** Value in USDT at testnet prices (null when there's no USDT pair). */
  usdt: number | null;
}

export interface AccountSummary {
  canTrade: boolean;
  fees: { maker: number; taker: number } | null;
  balances: Balance[];
  totalUsdt: number;
  updateTime: number;
}

export interface OrderRow {
  orderId: number;
  time: number;
  side: string;
  type: string;
  status: string;
  price: number;
  origQty: number;
  executedQty: number;
  quoteQty: number;
}

export interface TestnetConfig {
  key?: string;
  secret?: string;
  base?: string;
  fetchImpl?: typeof fetch;
}

export function createTestnetClient(cfg: TestnetConfig) {
  const base = (cfg.base || DEFAULT_BASE).replace(/\/$/, '');
  const f = cfg.fetchImpl ?? fetch;
  const key = cfg.key?.trim() ?? '';
  const secret = cfg.secret?.trim() ?? '';
  let offset = 0; // server time − local time, learned if the clocks disagree

  async function call(path: string, params: Record<string, string>, signed: boolean) {
    const run = async () => {
      let url = `${base}${path}`;
      const headers: Record<string, string> = {};
      const qs = new URLSearchParams(signed ? { ...params, recvWindow: '5000', timestamp: String(Date.now() + offset) } : params).toString();
      if (signed) {
        url += `?${qs}&signature=${sign(qs, secret)}`;
        headers['X-MBX-APIKEY'] = key;
      } else if (qs) {
        url += `?${qs}`;
      }
      let res: Response;
      try {
        res = await f(url, { headers });
      } catch {
        throw new TestnetError('Could not reach the Binance testnet from this computer.', 502);
      }
      const body = await res.json().catch(() => null);
      return { res, body };
    };
    let { res, body } = await run();
    // -1021: our clock is off from Binance's. Learn the difference once and retry.
    if (!res.ok && body?.code === -1021) {
      const t = await f(`${base}/api/v3/time`).then((r) => r.json()).catch(() => null);
      if (t?.serverTime) offset = t.serverTime - Date.now();
      ({ res, body } = await run());
    }
    if (!res.ok) throw toError(res.status, body);
    return body;
  }

  return {
    configured: Boolean(key && secret),

    async account(): Promise<AccountSummary> {
      const [acct, tickers] = await Promise.all([
        call('/api/v3/account', { omitZeroBalances: 'true' }, true),
        call('/api/v3/ticker/price', {}, false).catch(() => []),
      ]);
      const price = new Map<string, number>((tickers as { symbol: string; price: string }[]).map((t) => [t.symbol, Number(t.price)]));
      const balances: Balance[] = (acct.balances as { asset: string; free: string; locked: string }[])
        .map((b) => {
          const free = Number(b.free);
          const locked = Number(b.locked);
          const total = free + locked;
          const p = b.asset === 'USDT' ? 1 : price.get(`${b.asset}USDT`);
          return { asset: b.asset, free, locked, total, usdt: p != null ? total * p : null };
        })
        .filter((b) => b.total > 0)
        .sort((a, b) => (b.usdt ?? -1) - (a.usdt ?? -1) || a.asset.localeCompare(b.asset));
      const r = acct.commissionRates;
      return {
        canTrade: Boolean(acct.canTrade),
        fees: r ? { maker: Number(r.maker), taker: Number(r.taker) } : null,
        balances,
        totalUsdt: balances.reduce((s, b) => s + (b.usdt ?? 0), 0),
        updateTime: Number(acct.updateTime) || Date.now(),
      };
    },

    async orders(symbol: string): Promise<OrderRow[]> {
      const rows = (await call('/api/v3/allOrders', { symbol, limit: '50' }, true)) as Record<string, string | number>[];
      return rows
        .map((o) => ({
          orderId: Number(o.orderId),
          time: Number(o.time),
          side: String(o.side),
          type: String(o.type),
          status: String(o.status),
          price: Number(o.price),
          origQty: Number(o.origQty),
          executedQty: Number(o.executedQty),
          quoteQty: Number(o.cummulativeQuoteQty),
        }))
        .sort((a, b) => b.time - a.time);
    },
  };
}

function toError(status: number, body: { code?: number; msg?: string } | null): TestnetError {
  const code = body?.code;
  if (code === -2015 || code === -2014 || code === -1022 || status === 401) {
    return new TestnetError(
      'The testnet rejected the key. Check BINANCE_TESTNET_KEY and BINANCE_TESTNET_SECRET in .env.local. ' +
        'The testnet is reset about once a month and keys can disappear; if so, generate a new one.',
      401, code,
    );
  }
  if (code === -1121) return new TestnetError('That pair doesn’t exist on the testnet.', 400, code);
  if (status === 429 || status === 418) return new TestnetError('The testnet is rate-limiting requests. Wait a minute.', 429, code);
  if (status === 451 || status === 403) return new TestnetError('The testnet isn’t available from this network.', 451, code);
  return new TestnetError(body?.msg ? `Testnet error: ${body.msg}` : `Testnet error (HTTP ${status}).`, status >= 400 ? status : 502, code);
}

type Client = ReturnType<typeof createTestnetClient>;

/** Handles GET /testnet/status, /testnet/account and /testnet/orders?symbol=ETHUSDT. */
export function createTestnetHandler(client: Client) {
  return async (req: IncomingMessage, res: ServerResponse, next?: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status: number, data: unknown) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(data));
    };
    if (req.method !== 'GET') return send(405, { error: 'Read-only: only GET is allowed.' });
    try {
      switch (url.pathname) {
        case '/status':
          return send(200, { configured: client.configured });
        case '/account':
          if (!client.configured) return send(400, { error: 'not-configured' });
          return send(200, await client.account());
        case '/orders': {
          if (!client.configured) return send(400, { error: 'not-configured' });
          const symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
          if (!/^[A-Z0-9]{2,20}$/.test(symbol)) return send(400, { error: 'Invalid symbol.' });
          return send(200, await client.orders(symbol));
        }
        default:
          return next ? next() : send(404, { error: 'Not found.' });
      }
    } catch (e) {
      const err = e instanceof TestnetError ? e : new TestnetError('Unexpected testnet error.', 500);
      return send(err.status, { error: err.message, code: err.code });
    }
  };
}

/** Vite plugin: mounts the handler at /testnet on the dev server (localhost only; not part of production builds). */
export function testnetPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'binance-testnet',
    configureServer(server) {
      const client = createTestnetClient({
        key: env.BINANCE_TESTNET_KEY,
        secret: env.BINANCE_TESTNET_SECRET,
        base: env.BINANCE_TESTNET_BASE,
      });
      server.middlewares.use('/testnet', createTestnetHandler(client));
    },
  };
}
