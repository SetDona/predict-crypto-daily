import { describe, expect, it } from 'vitest';
import { stackTags } from './chartTags';

describe('stackTags (price-axis tags never overlap, and the layout always ends)', () => {
  it('leaves tags that are far apart where they are', () => {
    expect(stackTags(100, [200, 300], 20)).toEqual([200, 300]);
  });

  it('moves a tag that would cover the price tag just below it', () => {
    expect(stackTags(100, [105], 20)).toEqual([120]);
    expect(stackTags(100, [95], 20)).toEqual([120]);
  });

  it('stacks several close tags one under another, keeping their order', () => {
    expect(stackTags(100, [101, 102, 103], 20)).toEqual([120, 140, 160]);
  });

  it('the case that froze the page: fractional pixels just under one gap apart', () => {
    // (120.75002139632365 + 20) − 120.75002139632365 === 19.999999999999986 in floating point
    expect(stackTags(120.75002139632365, [121.34486809531658], 20)).toEqual([141]);
    expect(stackTags(252.86701905653095, [267.3484745044652], 20)).toEqual([273]);
  });

  it('always finishes and never overlaps, for thousands of random layouts', () => {
    for (let k = 0; k < 5000; k++) {
      const fixed = 58 + Math.random() * 360;
      const ys = Array.from({ length: 1 + Math.floor(Math.random() * 6) }, () => fixed + (Math.random() - 0.5) * 80);
      const out = stackTags(fixed, ys, 20);
      const all = [Math.round(fixed), ...out].sort((a, b) => a - b);
      for (let j = 1; j < all.length; j++) expect(all[j] - all[j - 1]).toBeGreaterThanOrEqual(20);
    }
  });
});
