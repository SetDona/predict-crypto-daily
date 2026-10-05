import { describe, expect, it } from 'vitest';
import { coinFromHash, coinHash } from './coinRoute';

describe('coinFromHash', () => {
  it('reads the coin, any case or pair spelling', () => {
    expect(coinFromHash('#/BTC')).toBe('BTC');
    expect(coinFromHash('#/eth')).toBe('ETH');
    expect(coinFromHash('#/solusdt')).toBe('SOL');
    expect(coinFromHash('#/wif-usdt')).toBe('WIF');
    expect(coinFromHash('#BTC')).toBe('BTC');
    expect(coinFromHash('#/BTC/anything?x=1')).toBe('BTC');
  });
  it('ignores empty, old page names and junk', () => {
    expect(coinFromHash('')).toBeNull();
    expect(coinFromHash('#/')).toBeNull();
    expect(coinFromHash('#/history')).toBeNull();
    expect(coinFromHash('#/dashboard')).toBeNull();
    expect(coinFromHash('#/USDT')).toBeNull();
    expect(coinFromHash('#/b')).toBeNull();
    expect(coinFromHash('#/%E0%A4%A')).toBeNull();
    expect(coinFromHash('#/<script>')).toBeNull();
  });
  it('round-trips with coinHash', () => {
    expect(coinFromHash(coinHash('PEPE'))).toBe('PEPE');
  });
});
