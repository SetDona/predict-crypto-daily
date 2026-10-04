import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTestnetAccount, fetchTestnetStatus } from './testnet';

const respond = (body: string, status = 200, type = 'application/json') =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: { 'content-type': type } })));

afterEach(() => vi.unstubAllGlobals());

describe('testnet client', () => {
  it('reads the configured flag', async () => {
    respond('{"configured":true}');
    expect(await fetchTestnetStatus()).toBe('configured');
    respond('{"configured":false}');
    expect(await fetchTestnetStatus()).toBe('not-configured');
  });

  it('reports unavailable when there is no dev server behind /testnet (HTML fallback or network error)', async () => {
    respond('<!doctype html><html></html>', 200, 'text/html');
    expect(await fetchTestnetStatus()).toBe('unavailable');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await fetchTestnetStatus()).toBe('unavailable');
  });

  it('surfaces the server error message', async () => {
    respond('{"error":"The testnet rejected the key."}', 401);
    await expect(fetchTestnetAccount()).rejects.toThrow('The testnet rejected the key.');
  });
});
