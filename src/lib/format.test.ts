import { describe, expect, it } from 'vitest';
import { fmtDiff, fmtMoneyDiff, fmtPct, fmtPrice } from './format';

describe('format', () => {
  it('formats differences with sign and size-appropriate decimals', () => {
    expect(fmtDiff(50.4, 2600)).toBe('+50');
    expect(fmtDiff(-25.2, 2600)).toBe('−25');
    expect(fmtDiff(3.456, 145)).toBe('+3.5');
    expect(fmtDiff(-0.01234, 0.58)).toBe('−0.0123');
    expect(fmtDiff(1234.5, 62000)).toBe('+1,235');
    // Tiny-priced coins keep significant digits instead of rounding to zero
    expect(fmtDiff(0.00000045, 0.00001234)).toBe('+0.00000045');
  });

  it('keeps significant digits for tiny prices', () => {
    expect(fmtPrice(0.00001234)).toBe('0.00001234');
    expect(fmtPrice(0.000000123456)).toBe('0.0000001235');
  });

  it('formats prices and percents', () => {
    expect(fmtPrice(2611.5)).toBe('2,611.50');
    expect(fmtPrice(0.58123)).toBe('0.5812');
    expect(fmtPct(0.0312)).toBe('+3.12%');
    expect(fmtPct(-0.0158)).toBe('−1.58%');
  });

  it('formats money differences for the High / Low price tiles', () => {
    expect(fmtMoneyDiff(2777.33 - 2686.01, 2686.01)).toBe('+$91.32');
    expect(fmtMoneyDiff(2650.88 - 2686.01, 2686.01)).toBe('\u2212$35.13');
    expect(fmtMoneyDiff(0.00000045, 0.00001234)).toBe('+$0.00000045');
  });

  it('formats durations', async () => {
    const { fmtDuration } = await import('./format');
    expect(fmtDuration(20_000)).toBe('<1m');
    expect(fmtDuration(25 * 60_000)).toBe('25m');
    expect(fmtDuration(92 * 60_000)).toBe('1h 32m');
    expect(fmtDuration(51 * 3_600_000)).toBe('2d 3h');
  });
});
