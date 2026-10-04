import { describe, expect, it } from 'vitest';
import { createTestnetClient, createTestnetHandler, sign } from './testnet';

describe('sign', () => {
  it('matches Binance’s documented HMAC-SHA256 example', () => {
    const secret = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
    const query = 'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559';
    expect(sign(query, secret)).toBe('c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71');
  });
});

/** A fake testnet that checks the signature the way Binance does. Synthetic data, not real balances. */
function fakeTestnet(opts: { secret: string; skewFirst?: boolean }) {
  const seen: string[] = [];
  let skew = opts.skewFirst ?? false;
  const impl = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    seen.push(url.pathname);
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    if (url.pathname === '/api/v3/time') return json(200, { serverTime: Date.now() });
    if (url.pathname === '/api/v3/ticker/price') return json(200, [{ symbol: 'BTCUSDT', price: '60000' }, { symbol: 'ETHUSDT', price: '2000' }]);
    const sig = url.searchParams.get('signature');
    const qs = url.search.slice(1).replace(/&signature=[0-9a-f]+$/, '');
    const headers = new Headers(init?.headers);
    if (headers.get('X-MBX-APIKEY') !== 'k' || sig !== sign(qs, opts.secret)) return json(401, { code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' });
    if (skew) {
      skew = false;
      return json(400, { code: -1021, msg: 'Timestamp for this request is outside of the recvWindow.' });
    }
    if (url.pathname === '/api/v3/account') {
      return json(200, {
        canTrade: true, updateTime: 1, commissionRates: { maker: '0.00100000', taker: '0.00100000' },
        balances: [{ asset: 'ETH', free: '1.5', locked: '0.5' }, { asset: 'USDT', free: '1000', locked: '0' }, { asset: 'XYZ', free: '3', locked: '0' }],
      });
    }
    if (url.pathname === '/api/v3/allOrders') {
      return json(200, [{ orderId: 7, time: 5, side: 'BUY', type: 'MARKET', status: 'FILLED', price: '0', origQty: '1', executedQty: '1', cummulativeQuoteQty: '2000' }]);
    }
    return json(404, {});
  }) as unknown as typeof fetch;
  return { impl, seen };
}

describe('testnet client', () => {
  it('signs requests, values balances in USDT and reads the fee rates', async () => {
    const t = fakeTestnet({ secret: 's' });
    const c = createTestnetClient({ key: 'k', secret: 's', base: 'http://fake', fetchImpl: t.impl });
    const a = await c.account();
    expect(a.fees).toEqual({ maker: 0.001, taker: 0.001 });
    expect(a.balances.map((b) => [b.asset, b.total, b.usdt])).toEqual([['ETH', 2, 4000], ['USDT', 1000, 1000], ['XYZ', 3, null]]);
    expect(a.totalUsdt).toBe(5000);
    expect((await c.orders('ETHUSDT'))[0]).toMatchObject({ side: 'BUY', status: 'FILLED', quoteQty: 2000 });
  });

  it('re-syncs the clock once when Binance says the timestamp is off', async () => {
    const t = fakeTestnet({ secret: 's', skewFirst: true });
    const c = createTestnetClient({ key: 'k', secret: 's', base: 'http://fake', fetchImpl: t.impl });
    await expect(c.orders('ETHUSDT')).resolves.toHaveLength(1);
    expect(t.seen).toContain('/api/v3/time');
  });

  it('explains a rejected key', async () => {
    const t = fakeTestnet({ secret: 'right' });
    const c = createTestnetClient({ key: 'k', secret: 'wrong', base: 'http://fake', fetchImpl: t.impl });
    await expect(c.account()).rejects.toMatchObject({ status: 401, message: expect.stringContaining('.env.local') });
  });
});

describe('handler', () => {
  function call(handler: ReturnType<typeof createTestnetHandler>, method: string, url: string) {
    return new Promise<{ status: number; body: Record<string, unknown> }>((resolve) => {
      const res = {
        statusCode: 0, setHeader() {},
        end(s: string) { resolve({ status: this.statusCode, body: JSON.parse(s) }); },
      };
      handler({ method, url } as never, res as never);
    });
  }

  it('is read-only and never exposes the secret', async () => {
    const t = fakeTestnet({ secret: 's' });
    const h = createTestnetHandler(createTestnetClient({ key: 'k', secret: 's', base: 'http://fake', fetchImpl: t.impl }));
    expect((await call(h, 'POST', '/orders')).status).toBe(405);
    const status = await call(h, 'GET', '/status');
    expect(status.body).toEqual({ configured: true });
    const acct = await call(h, 'GET', '/account');
    expect(JSON.stringify(acct.body)).not.toContain('"s"');
    expect((await call(h, 'GET', '/orders?symbol=eth;rm')).status).toBe(400);
  });

  it('reports when no key is configured', async () => {
    const h = createTestnetHandler(createTestnetClient({}));
    expect((await call(h, 'GET', '/status')).body).toEqual({ configured: false });
    expect((await call(h, 'GET', '/account')).status).toBe(400);
  });
});
