import { describe, expect, it } from 'vitest';
import { addRecentCoin, loadRecentCoins, normalizeCoin, removeRecentCoin } from './recentCoins';

function memStorage(initial?: string) {
  let v: string | null = initial ?? null;
  return { getItem: () => v, setItem: (_k: string, val: string) => { v = val; }, get value() { return v; } };
}

describe('normalizeCoin', () => {
  it('accepts symbols in the forms people type', () => {
    expect(normalizeCoin(' pepe ')).toBe('PEPE');
    expect(normalizeCoin('ethusdt')).toBe('ETH');
    expect(normalizeCoin('SOL/USDT')).toBe('SOL');
    expect(normalizeCoin('1000sats')).toBe('1000SATS');
  });
  it('rejects things that cannot be a symbol', () => {
    expect(normalizeCoin('')).toBeNull();
    expect(normalizeCoin('x')).toBeNull();
    expect(normalizeCoin('btc!')).toBeNull();
    expect(normalizeCoin('USDT')).toBeNull();
  });
});

describe('recent coins storage', () => {
  it('adds newest first, de-duplicates, and skips presets', () => {
    const s = memStorage();
    let list = addRecentCoin('PENDLE', [], s);
    list = addRecentCoin('WIF', list, s);
    list = addRecentCoin('PENDLE', list, s);
    list = addRecentCoin('BTC', list, s); // preset: not stored
    expect(list).toEqual(['PENDLE', 'WIF']);
    expect(loadRecentCoins(s)).toEqual(['PENDLE', 'WIF']);
    expect(removeRecentCoin('WIF', list, s)).toEqual(['PENDLE']);
    expect(loadRecentCoins(s)).toEqual(['PENDLE']);
  });

  it('survives junk or blocked storage', () => {
    expect(loadRecentCoins(memStorage('{not json'))).toEqual([]);
    expect(loadRecentCoins(memStorage('{"a":1}'))).toEqual([]);
    expect(loadRecentCoins(memStorage('["wif", 5, "bad!"]'))).toEqual(['WIF']);
    const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadRecentCoins(throwing)).toEqual([]);
    expect(addRecentCoin('WIF', [], throwing)).toEqual(['WIF']);
  });
});
