import { afterEach, describe, expect, it } from 'vitest';
import { LIVE, resolveSource, restBase, setSource, wsBase, type DataSource } from './source';
import { klineStreamUrl } from './binanceWs';

const live: DataSource = { kind: 'live', rest: 'https://live.test', ws: 'wss://live.test/market/ws' };
const testnet: DataSource = { kind: 'testnet', rest: 'https://testnet.test', ws: 'wss://testnet.test/market/ws' };

/** Answers each host with the given status; a missing host behaves like a blocked network (fetch throws). */
function hosts(byHost: Record<string, number>): typeof fetch {
  return (async (url: string) => {
    const status = byHost[new URL(url).host];
    if (status == null) throw new TypeError('Failed to fetch');
    return new Response('{"serverTime":0}', { status });
  }) as unknown as typeof fetch;
}

afterEach(() => setSource(LIVE));

describe('resolveSource', () => {
  it('keeps real Binance when it answers', async () => {
    const s = await resolveSource({ live, fallback: testnet, fetchImpl: hosts({ 'live.test': 200, 'testnet.test': 200 }) });
    expect(s.kind).toBe('live');
    expect(restBase()).toBe('https://live.test');
  });

  it('switches to the testnet when Binance is unreachable, for REST and streams', async () => {
    await resolveSource({ live, fallback: testnet, fetchImpl: hosts({ 'testnet.test': 200 }) });
    expect(restBase()).toBe('https://testnet.test');
    expect(wsBase()).toBe('wss://testnet.test/market/ws');
    expect(klineStreamUrl('BTCUSDT')).toBe('wss://testnet.test/market/ws/btcusdt@kline_1d');
  });

  it('switches when Binance answers with a region block (451)', async () => {
    const s = await resolveSource({ live, fallback: testnet, fetchImpl: hosts({ 'live.test': 451, 'testnet.test': 200 }) });
    expect(s.kind).toBe('testnet');
  });

  it('treats a rate limit as reachable', async () => {
    const s = await resolveSource({ live, fallback: testnet, fetchImpl: hosts({ 'live.test': 429, 'testnet.test': 200 }) });
    expect(s.kind).toBe('live');
  });

  it('stays on live when the testnet is unreachable too, or the fallback is off', async () => {
    expect((await resolveSource({ live, fallback: testnet, fetchImpl: hosts({}) })).kind).toBe('live');
    expect((await resolveSource({ live, fallback: null, fetchImpl: hosts({}) })).kind).toBe('live');
  });

  it('gives up on a host that hangs after the timeout', async () => {
    const hang = ((url: string, init?: RequestInit) =>
      new URL(url).host === 'testnet.test'
        ? Promise.resolve(new Response('{}'))
        : new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch;
    const s = await resolveSource({ live, fallback: testnet, fetchImpl: hang, timeoutMs: 20 });
    expect(s.kind).toBe('testnet');
  });
});
