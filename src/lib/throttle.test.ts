import { describe, expect, it } from 'vitest';
import { latestEvery } from './throttle';

function fakeClock() {
  let t = 0;
  let task: { at: number; fn: () => void } | null = null;
  return {
    clock: {
      now: () => t,
      set: (fn: () => void, ms: number) => ((task = { at: t + ms, fn }), 1),
      clear: () => { task = null; },
    },
    advance(ms: number) {
      t += ms;
      if (task && task.at <= t) { const f = task.fn; task = null; f(); }
    },
  };
}

describe('latestEvery', () => {
  it('sends the first value at once, then at most one per window, ending with the latest', () => {
    const c = fakeClock();
    const out: number[] = [];
    const th = latestEvery<number>(1000, (v) => out.push(v), c.clock);
    th.push(1);
    expect(out).toEqual([1]);
    // Futures-like: a tick every 250 ms
    for (let i = 2; i <= 9; i++) { c.advance(250); th.push(i); }
    c.advance(1000);
    // t=1000 → 4, t=2000 → 8, then the trailing 9
    expect(out).toEqual([1, 4, 8, 9]);
  });

  it('cancel drops the pending value', () => {
    const c = fakeClock();
    const out: number[] = [];
    const th = latestEvery<number>(1000, (v) => out.push(v), c.clock);
    th.push(1);
    c.advance(100);
    th.push(2);
    th.cancel();
    c.advance(5000);
    expect(out).toEqual([1]);
  });

  it('a value after a quiet period goes straight through', () => {
    const c = fakeClock();
    const out: number[] = [];
    const th = latestEvery<number>(1000, (v) => out.push(v), c.clock);
    th.push(1);
    c.advance(3000);
    th.push(2);
    expect(out).toEqual([1, 2]);
  });
});
