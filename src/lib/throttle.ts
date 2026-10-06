/**
 * Pass on at most one value per `ms`, always ending with the latest one.
 * Binance futures push the daily kline about every 250 ms; React only needs ~1 update a second.
 * The first value goes through at once; values inside the window replace each other and the last one is sent
 * when the window ends. `cancel()` drops a pending value (call it when the stream closes or the hook unmounts).
 */
export function latestEvery<T>(
  ms: number,
  emit: (value: T) => void,
  clock: { now: () => number; set: (fn: () => void, ms: number) => unknown; clear: (id: unknown) => void } = {
    now: () => Date.now(),
    set: (fn, wait) => setTimeout(fn, wait),
    clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  },
) {
  let last = -Infinity;
  let pending: { value: T } | null = null;
  let timer: unknown = null;

  const flush = () => {
    timer = null;
    if (!pending) return;
    const { value } = pending;
    pending = null;
    last = clock.now();
    emit(value);
  };

  return {
    push(value: T) {
      const wait = last + ms - clock.now();
      if (wait <= 0 && timer === null) {
        last = clock.now();
        emit(value);
        return;
      }
      pending = { value };
      if (timer === null) timer = clock.set(flush, Math.max(0, wait));
    },
    cancel() {
      if (timer !== null) clock.clear(timer);
      timer = null;
      pending = null;
    },
  };
}
