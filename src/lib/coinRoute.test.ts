import { describe, expect, it } from 'vitest';
import { calendarFromHash, calendarHash, coinFromHash, coinHash } from './coinRoute';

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
    expect(coinFromHash('#/calendar')).toBeNull();
    expect(coinFromHash('#/Calendar/2026-10')).toBeNull();
    expect(coinFromHash('#/USDT')).toBeNull();
    expect(coinFromHash('#/b')).toBeNull();
    expect(coinFromHash('#/%E0%A4%A')).toBeNull();
    expect(coinFromHash('#/<script>')).toBeNull();
  });
  it('round-trips with coinHash', () => {
    expect(coinFromHash(coinHash('PEPE'))).toBe('PEPE');
  });
});

describe('calendarFromHash', () => {
  it('reads the calendar page and its month', () => {
    expect(calendarFromHash('#/calendar')).toEqual({ month: null });
    expect(calendarFromHash('#/Calendar/2026-10')).toEqual({ month: { year: 2026, month: 10 } });
    expect(calendarFromHash('#calendar/2026-1')).toEqual({ month: { year: 2026, month: 1 } });
    expect(calendarFromHash('#/calendar/junk')).toEqual({ month: null });
  });
  it('is null for coins and other pages', () => {
    expect(calendarFromHash('#/BTC')).toBeNull();
    expect(calendarFromHash('#/history')).toBeNull();
    expect(calendarFromHash('')).toBeNull();
  });
  it('round-trips with calendarHash', () => {
    expect(calendarHash()).toBe('#/calendar');
    expect(calendarHash({ year: 2026, month: 3 })).toBe('#/calendar/2026-03');
    expect(calendarFromHash(calendarHash({ year: 2026, month: 3 }))).toEqual({ month: { year: 2026, month: 3 } });
  });
});
