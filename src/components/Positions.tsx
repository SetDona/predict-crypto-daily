import { useEffect, useId, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import {
  type Bet, type LivePrice, checkTpSl, costsAt, distanceForNet, hitInputOf, hitPreview, roundTripFees, fundingCount, FUNDING_PERIOD_MS, openFeeOf, openRateOf, stopPrice, targetPrice,
} from '../lib/bets';
import { numFormat, fmtBalance, fmtDuration, fmtLocalDateTime, fmtLocalTime, fmtMoneyDiff, fmtPrice, fmtQty } from '../lib/format';
import { GREEN, RED } from '../lib/colors';
import { StatusBadge } from './StatusBadge';
import { CancelOrderButton, CloseBetButton } from './CloseBetButton';
import { CalcTip, type CalcLine } from './CalcTip';

export type PositionsView = 'list' | 'grid';
const VIEW_KEY = 'pcd.positionsView.v1';

export function loadView(): PositionsView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}
export function saveView(v: PositionsView) {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    // not saved; the choice still works for this session
  }
}

export const tone = (v: number) => (v > 0 ? GREEN : v < 0 ? RED : undefined);
export const cents = (v: number) => Math.round(v * 100) / 100;
export const pctRate = (v: number) => `${+(v * 100).toFixed(4)}%`;
export const REASON = { target: 'TP hit', stop: 'SL hit', close: 'day close', manual: 'closed by you', liquidated: 'liquidated' } as const;

/** A signed price difference with the same decimals as `ref` is shown with: +10.59 next to 2,699.41. */
function signedLike(diff: number, ref: number): string {
  const dp = (fmtPrice(ref).split('.')[1] ?? '').length;
  return (diff >= 0 ? '+' : '−') + numFormat({ minimumFractionDigits: dp, maximumFractionDigits: dp }).format(Math.abs(diff));
}

/** 2h 05m 09s */
function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}h ${String(m).padStart(2, '0')}m ${String(sec).padStart(2, '0')}s`;
}

/** "fees −$1.68 · funding −$0.24" under a result in the wallet drawer; nothing for bets without costs. */
export function CostLine({ fees, funding }: { fees: number; funding: number }) {
  return (
    <span className="cost-line muted">
      fees {fmtMoneyDiff(-fees, 100)}{Math.abs(funding) >= 0.005 && <> · funding {fmtMoneyDiff(funding, 100)}</>}
    </span>
  );
}

interface Tip {
  title: string | (() => string);
  lines: CalcLine[] | (() => CalcLine[]);
  note?: string | (() => string | undefined);
}

/** Everything a position shows (as a table row or a card), with the step-by-step calculations behind each number. */
function positionModel(b: Bet, price: LivePrice | null) {
  const now = Date.now();
  const r = b.rates;
  const open = b.status === 'open';
  // A waiting limit order, or one that ended unfilled: no position, so no price move, fees or result.
  const pending = b.status === 'pending';
  const inactive = pending || b.status === 'cancelled';
  const up = b.side === 'high';
  const live = price && price.candle.openTime === b.dayOpen ? price.candle : null;
  const livePrice = live?.close ?? null;
  const openFee = openFeeOf(b);
  const tp = targetPrice(b);
  const sp = stopPrice(b);

  // ---- total ----
  // Open positions show an ESTIMATE (marked ≈): the total if closed now, with the closing fee at the taker rate.
  let result: number | null = null;
  if (b.status === 'settled') result = b.pnl ?? 0;
  else if (open && live) result = costsAt(b, live.close, now).net;
  const estimate = open;
  const fundingSoFar = !r || inactive ? null : open ? costsAt(b, b.entry, now).funding : b.funding ?? 0;

  // ---- fees: fee open + fee close + funding as one number; the hover shows each part ----
  const exitMaker = b.reason === 'target';
  const closeFee = !r || b.reason === 'liquidated' ? null
    : open ? (livePrice != null ? livePrice * b.qty * r.taker : null) // ≈ if closed now (market order, taker)
    : (b.exitPrice ?? b.entry) * b.qty * (exitMaker ? r.maker : r.taker);
  // Each part is rounded to the cent, so the column equals the sum shown in its hover.
  const fees: number | null = !r || inactive ? null : -cents(openFee) - cents(closeFee ?? 0) + cents(fundingSoFar ?? 0);
  const feesTip: Tip | null = !r || inactive ? null : (() => {
    const entryValue = b.qty * b.entry;
    const perFunding = cents(Math.abs(entryValue * r.funding));
    const pays = up ? r.funding >= 0 : r.funding < 0;
    const n = fundingCount(b.placedAt, open ? now : b.settledAt ?? b.placedAt);
    const exit = b.exitPrice ?? b.entry;
    const closeLine: CalcLine = b.reason === 'liquidated'
      ? { op: '+', label: 'Fee close · none (liquidated)', value: fmtMoneyDiff(0, 100) }
      : open
        ? { op: '+', label: `Fee close · ≈ now, taker ${pctRate(r.taker)}`, value: closeFee != null ? fmtMoneyDiff(-cents(closeFee), 100) : 'waiting…' }
        : { op: '+', label: `Fee close · ${exitMaker ? 'maker' : 'taker'} ${pctRate(exitMaker ? r.maker : r.taker)}`, value: fmtMoneyDiff(-cents(closeFee ?? 0), 100) };
    const parts: CalcLine[] = [
      { label: `Fee open · ${b.type === 'limit' ? 'maker (limit)' : 'taker'} ${pctRate(openRateOf(b, r))}`, value: fmtMoneyDiff(-cents(openFee), 100) },
      closeLine,
      { op: '+', label: `Funding · ${pays ? 'paid' : 'received'} ${n} × ${fmtBalance(perFunding)}`, value: fmtMoneyDiff(cents(fundingSoFar ?? 0), 100) },
      { op: '=', label: open ? '≈ Fees if closed now' : 'Fees', value: fmtMoneyDiff(fees ?? 0, 100), result: true },
      { label: 'Position value at entry', value: fmtBalance(entryValue), space: true },
      ...(open
        ? (livePrice != null ? [{ label: 'Position value now', value: fmtBalance(livePrice * b.qty) }] : [])
        : b.reason !== 'liquidated' ? [{ label: 'Position value at exit', value: fmtBalance(exit * b.qty) }] : []),
      ...(open && tp != null ? [{ label: `Fee close at the TP instead (maker ${pctRate(r.maker)})`, value: fmtMoneyDiff(-cents(tp * b.qty * r.maker), 100) }] : []),
    ];
    const times = [0, 8, 16].map((h) => fmtLocalTime(b.dayOpen + h * 3_600_000)).join(', ');
    const fundingNote = `Funding is charged at 00:00, 08:00 and 16:00 UTC (${times} your time) while a position is open; with a positive rate a Buy (long) pays and a Sell (short) receives.`;
    if (!open) {
      const closeNote = b.reason === 'liquidated' ? 'A liquidation has no closing trade of yours, so no fee close; the margin is lost instead (see Total).'
        : exitMaker ? 'The TP filled as a limit order, so the fee close is at the cheaper maker rate.'
        : b.reason === 'stop' ? 'The SL triggered a market order, so the fee close is at the taker rate.'
        : b.reason === 'manual' ? 'You closed it with a market order (taker).' : 'Closed at the end of the day with a market order (taker).';
      return { title: `Fees · ${REASON[b.reason ?? 'close']}`, lines: parts, note: `${closeNote} ${fundingNote}` };
    }
    return {
      title: 'Fees · ≈ if closed now',
      // Live while open: the countdown to the next funding.
      lines: () => {
        const t = Date.now();
        const next = (Math.floor(t / FUNDING_PERIOD_MS) + 1) * FUNDING_PERIOD_MS;
        return [
          ...parts,
          next <= b.dayClose
            ? { label: `Next funding · ${fmtLocalTime(next)}`, value: countdown(next - t) }
            : { label: 'No more funding before the day close', value: fmtLocalTime(b.dayClose + 1) },
        ];
      },
      note: `An estimate: the fee close isn’t charged yet; it’s charged when the position closes, at the price then (maker if the TP fills, taker otherwise). ${fundingNote}`,
    };
  })();

  // ---- result tip ----
  const resultTip: Tip | null = result == null ? null : (() => {
    const costLines = (cf: number | null, est = false): CalcLine[] => !r ? [] : [
      { op: '−', label: 'Fee open', value: fmtBalance(cents(openFee)) },
      ...(cf != null ? [{ op: '−', label: est ? 'Fee close (≈ now)' : 'Fee close', value: fmtBalance(cents(cf)) }] : []),
      { op: (fundingSoFar ?? 0) >= 0 ? '+' : '−', label: `Funding ${(fundingSoFar ?? 0) >= 0 ? 'received' : 'paid'}`, value: fmtBalance(Math.abs(cents(fundingSoFar ?? 0))) },
    ];
    const finalLine: CalcLine = { op: '=', label: open ? '≈ Total if closed now' : 'Total', value: fmtMoneyDiff(result, 100), result: true };
    const check = (parts: number[]) => {
      const sum = cents(parts.reduce((a, v) => a + v, 0));
      return Math.abs(sum - cents(result)) >= 0.005
        ? ` Each line is rounded to the cent, so together they make ${fmtMoneyDiff(sum, 100)}; the exact total is ${fmtMoneyDiff(result, 100)}.`
        : '';
    };
    if (b.reason === 'liquidated') {
      return {
        title: 'Total · liquidated',
        lines: [{ label: 'Margin lost', value: fmtMoneyDiff(-(b.margin ?? 0), 100) }, ...costLines(null), finalLine],
        note: `The price reached the liquidation price ${b.liqPrice ? fmtPrice(b.liqPrice) : ''}, so the whole margin was lost.${check([-(b.margin ?? 0), -cents(openFee), cents(fundingSoFar ?? 0)])}`,
      };
    }
    const exit = open ? livePrice! : b.exitPrice ?? b.entry;
    const move = up ? exit - b.entry : b.entry - exit;
    const gross = move * b.qty;
    const exitLabel = open ? 'Price now' : b.reason === 'target' ? 'TP price' : b.reason === 'stop' ? 'SL price' : 'Exit price';
    const lines: CalcLine[] = [
      ...(up
        ? [{ label: exitLabel, value: fmtPrice(exit) }, { op: '−', label: 'Entry price', value: fmtPrice(b.entry) }]
        : [{ label: 'Entry price', value: fmtPrice(b.entry) }, { op: '−', label: exitLabel, value: fmtPrice(exit) }]),
      { op: '=', label: 'Move per coin', value: signedLike(move, b.entry), result: true },
      { op: '×', label: 'Amount', value: fmtQty(b.qty, b.coin) },
      { op: '=', label: 'Price move', value: fmtMoneyDiff(gross, 100), result: true },
      ...costLines(closeFee, open),
      ...(r ? [finalLine] : []),
    ];
    const how = up ? 'A Buy (long) gains when the price rises.' : 'A Sell (short) gains when the price falls.';
    const pending = open && r
      ? ` An estimate while it’s open: the fee close is what closing now would cost${tp != null ? ` (at the TP it would be ${fmtBalance(cents(tp * b.qty * r.maker))})` : ''}, and funding is what’s been charged so far.`
      : '';
    const extra = r ? check([cents(gross), -cents(openFee), -cents(closeFee ?? 0), cents(fundingSoFar ?? 0)]) : '';
    return {
      title: open ? 'Total · ≈ if closed now' : `Total · ${REASON[b.reason ?? 'close']}`,
      lines,
      note: `${how}${pending}${r ? '' : ' Placed before fees were charged.'}${extra}`,
    };
  })();

  // ---- price move: (exit or price now − entry) × amount, signed by side; a liquidation loses the margin ----
  const exitNow = inactive ? null : open ? livePrice : b.exitPrice ?? b.entry;
  const liquidated = b.reason === 'liquidated';
  const priceMove: number | null = exitNow == null ? null
    : liquidated && b.margin != null ? -b.margin
    : (up ? exitNow - b.entry : b.entry - exitNow) * b.qty;
  const priceMoveTip: Tip | null = exitNow == null ? null : (() => {
    const move = up ? exitNow - b.entry : b.entry - exitNow;
    const exitLabel = open ? 'Price now' : b.reason === 'target' ? 'TP price' : b.reason === 'stop' ? 'SL price' : liquidated ? 'Liquidation price' : 'Exit price';
    const lines: CalcLine[] = [
      ...(up
        ? [{ label: exitLabel, value: fmtPrice(exitNow) }, { op: '−', label: 'Entry price', value: fmtPrice(b.entry) }]
        : [{ label: 'Entry price', value: fmtPrice(b.entry) }, { op: '−', label: exitLabel, value: fmtPrice(exitNow) }]),
      { op: '=', label: 'Move per coin', value: signedLike(move, b.entry), result: true },
      { op: '×', label: 'Amount', value: fmtQty(b.qty, b.coin) },
      { op: '=', label: liquidated ? 'Move at liquidation' : 'Price move', value: fmtMoneyDiff(move * b.qty, 100), result: true },
      ...(liquidated && b.margin != null ? [{ label: 'Counted instead: margin lost', value: fmtMoneyDiff(-b.margin, 100), space: true, result: true }] : []),
    ];
    return {
      title: `Price move · ${open ? 'so far' : REASON[b.reason ?? 'close']}`,
      lines,
      note: `${up ? 'A Buy (long) gains when the price rises.' : 'A Sell (short) gains when the price falls.'} Before fees and funding.${liquidated ? ' A liquidation takes the whole margin, so that is what counts.' : ''}`,
    };
  })();

  // ---- TP / SL tip ----
  const levelsTip: Tip = {
    title: `${up ? 'Buy (long)' : 'Sell (short)'} · TP / SL`,
    lines: [
      { label: 'Entry price', value: fmtPrice(b.entry) },
      ...(tp != null && b.target
        ? [{ label: 'TP price', value: fmtPrice(tp) }, { label: 'Result at TP (after fees)', value: fmtMoneyDiff(hitPreview(hitInputOf(b), 'tp', b.target).net, 100) }]
        : [{ label: 'TP', value: 'none' }]),
      ...(sp != null && b.sl
        ? [{ label: 'SL price', value: fmtPrice(sp), space: true }, { label: 'Result at SL (after fees)', value: fmtMoneyDiff(hitPreview(hitInputOf(b), 'sl', b.sl).net, 100) }]
        : [{ label: 'SL', value: 'none', space: true }]),
      ...(b.liqPrice ? [{ label: `Liquidation (${b.leverage}×)`, value: fmtPrice(b.liqPrice), space: true }] : []),
    ],
    note: !open ? (b.target || b.sl ? 'Results at TP / SL are before funding.' : undefined)
      : b.target || b.sl ? 'Results at TP / SL are before funding. Not reached by the day close? It settles at the close price.'
      : 'No TP or SL: it runs until you close it, it’s liquidated, or the day closes (then it settles at the close price).',
  };

  // ---- Amount tip (list view): the position, then its TP / SL / liquidation ----
  const amountTip: Tip = {
    title: `${up ? 'Buy (long)' : 'Sell (short)'} · ${fmtQty(b.qty, b.coin)}${b.leverage ? ` · ${b.leverage}×` : ''}`,
    lines: [
      { label: 'Entry price', value: fmtPrice(b.entry) },
      { op: '×', label: 'Amount', value: fmtQty(b.qty, b.coin) },
      { op: '=', label: 'Position value', value: fmtBalance(b.qty * b.entry), result: true },
      ...(b.leverage && b.margin != null
        ? [{ op: '÷', label: 'Leverage', value: `${b.leverage}×` }, { op: '=', label: 'Margin', value: fmtBalance(b.margin), result: true }]
        : []),
      ...(levelsTip.lines as CalcLine[]).slice(1).map((l, i) => (i === 0 ? { ...l, space: true } : l)),
    ],
    note: levelsTip.note as string | undefined,
  };

  // ---- Margin tip: position value ÷ leverage (isolated), and what it means for liquidation ----
  const marginTip: Tip | null = b.leverage && b.margin != null ? {
    title: `Margin · isolated ${b.leverage}×`,
    lines: [
      { label: 'Entry price', value: fmtPrice(b.entry) },
      { op: '×', label: 'Amount', value: fmtQty(b.qty, b.coin) },
      { op: '=', label: 'Position value', value: fmtBalance(b.qty * b.entry), result: true },
      { op: '÷', label: 'Leverage', value: `${b.leverage}×` },
      { op: '=', label: 'Margin', value: fmtBalance(b.margin), result: true },
      ...(b.liqPrice ? [{ label: 'Liquidation price', value: fmtPrice(b.liqPrice), space: true }] : []),
    ],
    note: open
      ? 'Locked from your balance while the position is open. Isolated: a liquidation loses this margin (plus fees), not the rest of your balance.'
      : pending ? 'Reserved from your balance while the limit order waits (freed if it’s cancelled or expires).'
      : 'Was locked while the position was open and returned (plus or minus the total) when it closed.',
  } : null;

  // ---- Leverage tip: position value ÷ margin, and how far the liquidation price is ----
  const leverageTip: Tip | null = b.leverage && b.margin != null ? {
    title: `Leverage · ${b.leverage}× isolated`,
    lines: [
      { label: 'Position value', value: fmtBalance(b.qty * b.entry) },
      { op: '÷', label: 'Margin', value: fmtBalance(b.margin) },
      { op: '=', label: 'Leverage', value: `${b.leverage}×`, result: true },
      ...(b.liqPrice ? [
        { label: 'Entry price', value: fmtPrice(b.entry), space: true },
        { label: 'Liquidation price', value: fmtPrice(b.liqPrice) },
        { op: '=', label: 'Room before liquidation', value: `${((Math.abs(b.entry - b.liqPrice) / b.entry) * 100).toFixed(2)}%`, result: true },
        ...(open && livePrice != null ? [{ label: 'Room from price now', value: `${((Math.abs(livePrice - b.liqPrice) / livePrice) * 100).toFixed(2)}%` }] : []),
      ] : []),
    ],
    note: `Each 1% the price moves against you is about ${b.leverage}% of the margin. Higher leverage puts the liquidation price closer.`,
  } : null;

  // ---- Time tip: opened → closed (or now), how long, and when an open position settles ----
  const end = !open && !pending && b.settledAt ? b.settledAt : null;
  const timeTip: Tip = pending
    ? {
        title: () => `Waiting for ${fmtDuration(Date.now() - b.placedAt)}`,
        lines: () => [
          { label: 'Ordered', value: fmtLocalDateTime(b.placedAt) },
          { label: 'Expires at the day close', value: fmtLocalDateTime(b.dayClose + 1), space: true },
          { label: 'Time left', value: countdown(b.dayClose + 1 - Date.now()) },
        ],
      }
    : b.status === 'cancelled'
    ? {
        title: b.cancelReason === 'expired' ? 'Expired unfilled' : 'Cancelled',
        lines: [
          { label: 'Ordered', value: fmtLocalDateTime(b.orderedAt ?? b.placedAt) },
          { label: b.cancelReason === 'expired' ? 'Expired (day close)' : 'Cancelled', value: fmtLocalDateTime(end ?? b.placedAt) },
        ],
      }
    : open
    ? {
        title: () => `Open for ${fmtDuration(Date.now() - b.placedAt)}`,
        lines: () => [
          ...(b.orderedAt ? [{ label: 'Limit order placed', value: fmtLocalDateTime(b.orderedAt) }] : []),
          { label: b.orderedAt ? 'Filled' : 'Opened', value: fmtLocalDateTime(b.placedAt) },
          { label: 'Now', value: fmtLocalTime(Date.now()) },
          { op: '=', label: 'Open for', value: fmtDuration(Date.now() - b.placedAt), result: true },
          { label: 'Day close (auto-settle)', value: fmtLocalDateTime(b.dayClose + 1), space: true },
          { label: 'Time left', value: countdown(b.dayClose + 1 - Date.now()) },
        ],
      }
    : {
        title: `Held for ${fmtDuration((end ?? b.placedAt) - b.placedAt)}`,
        lines: [
          ...(b.orderedAt ? [{ label: 'Limit order placed', value: fmtLocalDateTime(b.orderedAt) }] : []),
          { label: b.orderedAt ? 'Filled' : 'Opened', value: fmtLocalDateTime(b.placedAt) },
          { label: `Closed (${REASON[b.reason ?? 'close']})`, value: fmtLocalDateTime(end ?? b.placedAt) },
          { op: '=', label: 'Held for', value: fmtDuration((end ?? b.placedAt) - b.placedAt), result: true },
        ],
      };
  return {
    r, open, pending, inactive, up, live, livePrice, openFee, closeFee, tp, sp, result, fundingSoFar,
    fees, feesTip, marginTip, leverageTip, resultTip, levelsTip, amountTip, timeTip, priceMove, priceMoveTip, estimate, end,
    canClose: live && price?.fresh ? live.close : null,
    detail: open || inactive ? '' : REASON[b.reason ?? 'close'],
    // How far the price still has to go to fill a waiting limit order (+ = up), from the live price.
    toFill: pending && livePrice != null ? (b.entry - livePrice) / livePrice : null,
  };
}

type Model = ReturnType<typeof positionModel>;

// ---------------------------------------------------------------------------------------------------------------

export interface PositionsProps {
  bets: Bet[];
  /** The coin on screen (its coin link isn't a button). */
  coin: CoinId;
  view: PositionsView;
  liveByCoin: Record<string, LivePrice>;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  /** Cancel a waiting limit order. */
  onCancelOrder: (id: string) => Promise<string | null>;
  onEdit: (id: string, target: number | undefined, sl: number | undefined, live: Candle) => Promise<string | null>;
  onSelectCoin: (coin: CoinId) => void;
}

/** My Positions, as a table (list) or as cards (grid). */
export function Positions({ bets, coin, view, liveByCoin, onCloseBet, onCancelOrder, onEdit, onSelectCoin }: PositionsProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const items = bets.map((b) => ({ b, m: positionModel(b, liveByCoin[b.coin] ?? null), price: liveByCoin[b.coin] ?? null }));
  const common = (b: Bet) => ({
    onSelectCoin: b.coin === coin ? undefined : onSelectCoin,
    onCloseBet,
    onCancelOrder,
    editing: editing === b.id,
    onToggleEdit: () => setEditing((cur) => (cur === b.id ? null : b.id)),
    onSave: async (target: number | undefined, sl: number | undefined) => {
      const p = liveByCoin[b.coin];
      if (!p?.fresh || p.candle.openTime !== b.dayOpen) return 'Waiting for the live price…';
      const err = await onEdit(b.id, target, sl, p.candle);
      if (!err) setEditing(null);
      return err;
    },
  });

  if (view === 'grid') {
    return (
      <div className="pos-grid">
        {items.map(({ b, m, price }) => <PositionCard key={b.id} b={b} m={m} price={price} {...common(b)} />)}
      </div>
    );
  }
  return (
    <div className="bets-table-wrap">
      <table className="bets-table">
        <thead>
          <tr>
            <th scope="col">Coin</th><th scope="col">Amount</th><th scope="col" className="num mid-num">Margin</th><th scope="col" className="lev-cell">Leverage</th><th scope="col">Time</th>
            <th scope="col">Entry → exit</th><th scope="col">Status</th><th scope="col" className="num">Price move</th><th scope="col" className="num">Fees</th>
            <th scope="col" className="num">Total</th>
            <th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ b, m, price }) => <PositionRow key={b.id} b={b} m={m} price={price} {...common(b)} />)}
        </tbody>
      </table>
    </div>
  );
}

interface ItemProps {
  b: Bet;
  m: Model;
  price: LivePrice | null;
  onSelectCoin?: (coin: CoinId) => void;
  onCloseBet: (id: string, livePrice: number | null) => Promise<string | null>;
  onCancelOrder: (id: string) => Promise<string | null>;
  editing: boolean;
  onToggleEdit: () => void;
  onSave: (target: number | undefined, sl: number | undefined) => Promise<string | null>;
}

// ---- shared pieces ----

function CoinName({ b, onSelectCoin }: { b: Bet; onSelectCoin?: (coin: CoinId) => void }) {
  return onSelectCoin
    ? <button type="button" className="coin-link" onClick={() => onSelectCoin(b.coin)} title={`Show ${b.coin}`}>{b.coin}</button>
    : <strong>{b.coin}</strong>;
}

function SideChip({ b, label }: { b: Bet; label?: boolean }) {
  const up = b.side === 'high';
  return (
    <span className={`pred-chip ${up ? 'up' : 'down'}`}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {up ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
      </svg>
      <span className={label ? undefined : 'sr-only'}>{up ? 'Buy' : 'Sell'}</span>
    </span>
  );
}

function Levels({ b, m, editing, onToggleEdit }: Pick<ItemProps, 'b' | 'm' | 'editing' | 'onToggleEdit'>) {
  return (
    <span className="levels">
      <CalcTip title={m.levelsTip.title} lines={m.levelsTip.lines} note={m.levelsTip.note}>
        <span className="levels-text mono">
          <span style={{ color: b.target ? tone(hitPreview(hitInputOf(b), 'tp', b.target).net) : undefined }} className={b.target ? undefined : 'levels-sl'}>
            TP {b.target ? fmtMoneyDiff(hitPreview(hitInputOf(b), 'tp', b.target).net, 100) : '—'}
          </span>
          <span className="levels-sl" style={{ color: b.sl ? RED : undefined }}>SL {b.sl ? fmtMoneyDiff(hitPreview(hitInputOf(b), 'sl', b.sl).net, 100) : '—'}</span>
        </span>
      </CalcTip>
      {(m.open || m.pending) && <EditButton b={b} editing={editing} onToggleEdit={onToggleEdit} />}
    </span>
  );
}

function EditButton({ b, editing, onToggleEdit }: Pick<ItemProps, 'b' | 'editing' | 'onToggleEdit'>) {
  return (
    <button type="button" className="edit-btn" aria-expanded={editing} onClick={onToggleEdit}
      aria-label={`Edit TP/SL of ${b.coin} ${b.side === 'high' ? 'Buy' : 'Sell'}`} title="Edit TP/SL">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    </button>
  );
}

function Money({ tip, value, sign = 1, muted, approx }: { tip: Tip | null; value: number | null; sign?: 1 | -1; muted?: boolean; approx?: boolean }) {
  if (value == null) {
    return tip ? <CalcTip title={tip.title} lines={tip.lines} note={tip.note}><span className="muted">—</span></CalcTip> : <span className="muted">—</span>;
  }
  // ≈ marks an estimate (open positions: what closing now would give).
  const text = <>{approx && <span className="approx" aria-label="about">≈ </span>}{fmtMoneyDiff(sign * value, 100)}</>;
  return tip ? <CalcTip title={tip.title} lines={tip.lines} note={tip.note}>{text}</CalcTip> : <span className={muted ? 'muted' : undefined}>{text}</span>;
}

function timeText(b: Bet, m: Model) {
  const sameDate = m.end != null && new Date(m.end).toDateString() === new Date(b.placedAt).toDateString();
  return (
    <>
      {fmtLocalDateTime(b.placedAt)} → {m.end != null ? (sameDate ? fmtLocalTime(m.end) : fmtLocalDateTime(m.end)) : <span className="muted">now</span>}
      <span className="muted small"> · {fmtDuration((m.end ?? Date.now()) - b.placedAt)}</span>
    </>
  );
}

/** "2,700.00 → 2,750.00"; a limit order shows its price, "limit", and how far the price still has to go to fill it. */
function EntryExit({ b, m }: { b: Bet; m: Model }) {
  if (m.pending) {
    return (
      <span title="Waiting for the price to reach the limit">
        {fmtPrice(b.entry)} <span className="dim">limit</span>
        {m.toFill != null && <span className="muted small"> · {m.toFill >= 0 ? '↑' : '↓'} {Math.abs(m.toFill * 100).toFixed(2)}% to fill</span>}
      </span>
    );
  }
  if (b.status === 'cancelled') return <span>{fmtPrice(b.entry)} <span className="dim">limit</span> → <span className="muted">—</span></span>;
  return (
    <>
      {fmtPrice(b.entry)}{b.type === 'limit' && <span className="dim" title="Opened by a limit order"> L</span>} → {!m.open && b.exitPrice != null ? fmtPrice(b.exitPrice) : <span className="muted">—</span>}
    </>
  );
}

// ---- list row ----

function PositionRow(p: ItemProps) {
  const { b, m } = p;
  return (
    <>
      <tr>
        <td><CoinName b={b} onSelectCoin={p.onSelectCoin} /> <SideChip b={b} /></td>
        <td className="mono">
          <span className="amount-cell">
            <CalcTip title={m.amountTip.title} lines={m.amountTip.lines} note={m.amountTip.note}>
              {fmtQty(b.qty, b.coin)}
            </CalcTip>
            {(m.open || m.pending) && <EditButton b={b} editing={p.editing} onToggleEdit={p.onToggleEdit} />}
          </span>
        </td>
        <td className="num mono mid-num">{m.marginTip ? <CalcTip title={m.marginTip.title} lines={m.marginTip.lines} note={m.marginTip.note}>{fmtBalance(b.margin ?? 0)}</CalcTip> : <span className="muted" title="Placed before leverage">—</span>}</td>
        <td className="mono lev-cell">{m.leverageTip ? <CalcTip title={m.leverageTip.title} lines={m.leverageTip.lines} note={m.leverageTip.note}>{b.leverage}×</CalcTip> : <span className="muted" title="Placed before leverage">—</span>}</td>
        <td className="mono"><CalcTip title={m.timeTip.title} lines={m.timeTip.lines}>{fmtDuration((m.end ?? Date.now()) - b.placedAt)}</CalcTip></td>
        <td className="mono"><EntryExit b={b} m={m} /></td>
        <td><StatusBadge b={b} />{m.detail && <span className="muted small"> {m.detail}</span>}</td>
        <td className="num mono" style={{ color: m.priceMove != null ? tone(m.priceMove) : undefined }}><Money tip={m.priceMoveTip} value={m.priceMove} /></td>
        <td className="num mono fee-cell">{m.r ? <Money tip={m.feesTip} value={m.fees} approx={m.estimate} /> : <span className="muted" title="Placed before fees were charged">—</span>}</td>
        <td className="num mono" style={{ color: m.result != null ? tone(m.result) : undefined }}><Money tip={m.resultTip} value={m.result} approx={m.estimate} /></td>
        <td className="actions">{m.pending ? <CancelOrderButton b={b} onCancel={p.onCancelOrder} /> : <CloseBetButton b={b} livePrice={m.canClose} onClose={p.onCloseBet} />}</td>
      </tr>
      {p.editing && (
        <tr className="edit-row">
          <td colSpan={11}><TpSlEditor b={b} price={p.price} onSave={p.onSave} onCancel={p.onToggleEdit} /></td>
        </tr>
      )}
    </>
  );
}

// ---- grid card ----

function PositionCard(p: ItemProps) {
  const { b, m } = p;
  return (
    <article className={`pos-card${m.open || m.pending ? '' : ' settled'}`} aria-label={`${b.coin} ${b.side === 'high' ? 'Buy' : 'Sell'} position`}>
      <header className="pos-head">
        <span className="pos-coin"><CoinName b={b} onSelectCoin={p.onSelectCoin} /> <SideChip b={b} label /></span>
        {b.leverage && <span className="pos-lev mono">{b.leverage}×</span>}
        <span className="pos-status"><StatusBadge b={b} />{m.detail && <span className="muted small"> {m.detail}</span>}</span>
      </header>

      <div className="pos-result mono" style={{ color: m.result != null ? tone(m.result) : undefined }}>
        <Money tip={m.resultTip} value={m.result} approx={m.estimate} />
        <span className="pos-result-label muted">{m.pending ? <EntryExit b={b} m={m} /> : m.open ? 'total if closed now' : b.status === 'cancelled' ? 'no position' : 'total'}</span>
      </div>

      <dl className="pos-kv">
        <div><dt>{b.type === 'limit' ? 'Entry · limit' : 'Entry'}</dt><dd className="mono">{fmtPrice(b.entry)}</dd></div>
        <div><dt>{m.open || m.pending ? 'Price now' : 'Exit'}</dt><dd className="mono">{m.open || m.pending ? (m.livePrice != null ? fmtPrice(m.livePrice) : '—') : b.exitPrice != null ? fmtPrice(b.exitPrice) : '—'}</dd></div>
        <div className="pos-kv-wide"><dt>TP / SL</dt><dd><Levels b={b} m={m} editing={p.editing} onToggleEdit={p.onToggleEdit} /></dd></div>
        <div><dt>Amount</dt><dd className="mono">{fmtQty(b.qty, b.coin)}</dd></div>
        <div><dt>{b.leverage ? 'Liq. price' : 'Value'}</dt><dd className="mono">{b.leverage ? (b.liqPrice ? fmtPrice(b.liqPrice) : 'none') : fmtBalance(b.amount)}</dd></div>
        {b.leverage && <div><dt>Margin</dt><dd className="mono">{m.marginTip ? <CalcTip title={m.marginTip.title} lines={m.marginTip.lines} note={m.marginTip.note}>{fmtBalance(b.margin ?? 0)}</CalcTip> : fmtBalance(b.margin ?? 0)}</dd></div>}
        {b.leverage && <div><dt>Value</dt><dd className="mono">{fmtBalance(b.amount)}</dd></div>}
        <div><dt>Price move</dt><dd className="mono" style={{ color: m.priceMove != null ? tone(m.priceMove) : undefined }}><Money tip={m.priceMoveTip} value={m.priceMove} /></dd></div>
        <div><dt>Fees</dt><dd className="mono">{m.r ? <Money tip={m.feesTip} value={m.fees} approx={m.estimate} /> : '—'}</dd></div>
      </dl>

      {p.editing && <TpSlEditor b={b} price={p.price} onSave={p.onSave} onCancel={p.onToggleEdit} />}

      <footer className="pos-foot">
        <span className="muted small">{timeText(b, m)}</span>
        {m.pending ? <CancelOrderButton b={b} onCancel={p.onCancelOrder} /> : <CloseBetButton b={b} livePrice={m.canClose} onClose={p.onCloseBet} />}
      </footer>
    </article>
  );
}

// ---- TP/SL editor ----

function TpSlEditor({ b, price, onSave, onCancel }: { b: Bet; price: LivePrice | null; onSave: ItemProps['onSave']; onCancel: () => void }) {
  const id = useId();
  // TP / SL in dollars after fees, like the order ticket: start from what the current levels net.
  const hin = hitInputOf(b);
  const [tp, setTp] = useState(b.target ? String(Math.round(hitPreview(hin, 'tp', b.target).net * 100) / 100) : '');
  const [sl, setSl] = useState(b.sl ? String(Math.round(-hitPreview(hin, 'sl', b.sl).net * 100) / 100) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [tp, sl]);

  const live = price && price.candle.openTime === b.dayOpen && price.fresh ? price.candle.close : null;
  const tUsd = tp.trim() === '' ? undefined : Number(tp);
  const sUsd = sl.trim() === '' ? undefined : Number(sl);
  // $ → price distance from this position's entry (with its own amount and fees).
  const t = tUsd !== undefined ? distanceForNet(hin, 'tp', tUsd) ?? undefined : undefined;
  const s = sUsd !== undefined ? distanceForNet(hin, 'sl', sUsd) ?? undefined : undefined;
  const badUsd = tUsd !== undefined && !(tUsd > 0) ? 'Enter a TP profit above $0, or leave it empty for none.'
    : sUsd !== undefined && !(sUsd > 0) ? 'Enter an SL loss above $0, or leave it empty for none.'
    : sUsd !== undefined && s === undefined ? `An SL loss must be more than the fees alone (${fmtMoneyDiff(roundTripFees(hin, 'sl'), 100).slice(1)}).`
    : null;
  // A waiting limit order's levels only have to be on the right side of its limit price.
  const check = badUsd ?? (live == null ? 'Waiting for the live price…'
    : b.status === 'pending' ? checkTpSl(b.side, b.entry, t, s, b.entry, b.liqPrice, 'the limit price')
    : checkTpSl(b.side, b.entry, t, s, live, b.liqPrice));
  const tpHit = t ? hitPreview(hin, 'tp', t) : null;
  const slHit = s ? hitPreview(hin, 'sl', s) : null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (check) return;
    setBusy(true);
    const err = await onSave(t, s);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <form className="tpsl-editor" onSubmit={save} aria-label={`Edit TP/SL of ${b.coin}`}>
      <label className="predict-field" htmlFor={`${id}-tp`}>
        <span className="muted small">TP profit $</span>
        <input id={`${id}-tp`} className="predict-input mono" type="number" inputMode="decimal" min="0" step="any" value={tp} placeholder="none" onChange={(e) => setTp(e.target.value)} />
      </label>
      <label className="predict-field" htmlFor={`${id}-sl`}>
        <span className="muted small">SL loss $</span>
        <input id={`${id}-sl`} className="predict-input mono" type="number" inputMode="decimal" min="0" step="any" value={sl} placeholder="none" onChange={(e) => setSl(e.target.value)} />
      </label>
      <div className="tpsl-info small">
        <span className="muted">
          Entry {fmtPrice(b.entry)} · now {live != null ? fmtPrice(live) : '—'}
          {tpHit ? <> · TP at <span style={{ color: GREEN }}>{fmtPrice(tpHit.price)} ({fmtMoneyDiff(tpHit.net, 100)})</span></> : <> · no TP</>}
          {slHit ? <> · SL at <span style={{ color: RED }}>{fmtPrice(slHit.price)} ({fmtMoneyDiff(slHit.net, 100)})</span></> : <> · no SL</>}
          {b.liqPrice ? <> · liq {fmtPrice(b.liqPrice)}</> : null}
        </span>
        {(error ?? check) && <span className="warn-text" role="alert">{error ?? check}</span>}
        <span className="muted">{b.status === 'pending' ? 'The levels apply once the order fills.' : 'Only prices from now on count for the new levels.'}</span>
      </div>
      <div className="tpsl-actions">
        <button type="submit" className="close-bet" disabled={!!check || busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="close-bet" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
