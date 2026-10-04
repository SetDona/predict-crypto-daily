import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchTestnetAccount, fetchTestnetOrders, fetchTestnetStatus,
  type AccountSummary, type OrderRow, type TestnetStatus,
} from '../api/testnet';

export interface TestnetState {
  status: TestnetStatus | 'loading' | 'error';
  error: string | null;
  account: AccountSummary | null;
  orders: OrderRow[] | null;
  ordersError: string | null;
  loadedAt: number | null;
  refreshing: boolean;
}

const INITIAL: TestnetState = { status: 'loading', error: null, account: null, orders: null, ordersError: null, loadedAt: null, refreshing: false };
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Unexpected error.');

/** Loads the testnet account and the orders for one pair. Read-only; refreshes only when asked or the pair changes. */
export function useTestnet(symbol: string) {
  const [state, setState] = useState<TestnetState>(INITIAL);
  const ctl = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    ctl.current?.abort();
    const ac = new AbortController();
    ctl.current = ac;
    setState((s) => ({ ...s, refreshing: true }));
    try {
      const status = await fetchTestnetStatus(ac.signal);
      if (status !== 'configured') {
        setState({ ...INITIAL, status, loadedAt: Date.now() });
        return;
      }
      const [acct, orders] = await Promise.allSettled([fetchTestnetAccount(ac.signal), fetchTestnetOrders(symbol, ac.signal)]);
      if (ac.signal.aborted) return;
      if (acct.status === 'rejected') {
        setState({ ...INITIAL, status: 'error', error: msg(acct.reason), loadedAt: Date.now() });
        return;
      }
      setState({
        status: 'configured', error: null, account: acct.value,
        orders: orders.status === 'fulfilled' ? orders.value : null,
        ordersError: orders.status === 'rejected' ? msg(orders.reason) : null,
        loadedAt: Date.now(), refreshing: false,
      });
    } catch (e) {
      if (ac.signal.aborted) return;
      setState({ ...INITIAL, status: 'error', error: msg(e), loadedAt: Date.now() });
    }
  }, [symbol]);

  useEffect(() => {
    load();
    return () => ctl.current?.abort();
  }, [load]);

  return { state, refresh: load };
}
