import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Candle, GraphMode } from '../lib/types';
import { costsAt, type Bet } from '../lib/bets';
import { fmtDiff, fmtMoneyDiff, fmtPct, fmtPrice, fmtQty, fmtVol } from '../lib/format';
import { DAY_MS, MONTH_NAMES, formatDayUTC } from '../lib/dates';
import { UP, DOWN, GREEN, RED, alpha } from '../lib/colors';
import { useElementWidth } from '../hooks/useElementWidth';
import { stackTags } from '../lib/chartTags';
import { intervalMs, isIntraday, type Interval } from '../lib/intervals';

const AXIS_W = 84;
const GAP = 12;
const PLOT_H = 360;
const VOL_H = 84;
const XAXIS_H = 24;
/** Widest a day may get when only a few days exist (a new listing); the rest stays empty on the left. */
const MAX_SLOT = 48;
/** Pointer movement (px) before a press counts as a drag rather than a click on a day. */
const DRAG_PX = 6;
/** Zoom limits, also enforced by the caller. */
const MIN_VIEW_DAYS = 10;
const MAX_VIEW_DAYS = 1000;

/**
 * What the chart shows, Binance-style: `days` days ending `offset` days before today. The wheel (or a pinch) zooms,
 * dragging (or a sideways swipe) moves through time; older days load as you get near the oldest one on hand.
 */
export interface ChartView {
  /** Days in view (zoom). */
  days: number;
  /** Days scrolled back from today (0 = today at the right edge). */
  offset: number;
  /** Ask for a new zoom / position; the caller clamps both. */
  onChange: (days: number, offset: number) => void;
  loadingOlder: boolean;
  /** The pair's very first day is in view: there is nothing older to scroll to. */
  atStart: boolean;
  olderError: string | null;
  onRetryOlder: () => void;
  /** Back to today: scroll to the newest day and make it the active day. */
  onToday: () => void;
}

interface Props {
  /** The days in view, oldest first. */
  candles: Candle[];
  mode: GraphMode;
  /** The newest candle (today): the price line, the header when nothing is hovered, and the anchor for day labels. */
  latest: Candle;
  /** The day under the pointer (its open time), or null: the market bar above follows it. */
  onHover: (openTime: number | null) => void;
  /** Open positions and waiting limit orders on this coin, drawn as entry lines when "Positions" is on. */
  positions: Bet[];
  view: ChartView;
  /** The chart style switch, shown at the right of the header. */
  modeSwitch?: ReactNode;
  /** Candle period: '1d' (days) or an intraday one (the chart then shows time, not dates only). */
  interval: Interval;
  /** The period switch, shown in the header. */
  intervalSwitch?: ReactNode;
}

/** Same-day label rule: High − open (always ≥ 0) and Low − open (always ≤ 0). */
const hiDiff = (c: Candle) => fmtDiff(c.high - c.open, c.open);
const loDiff = (c: Candle) => fmtDiff(c.low - c.open, c.open);
const dayNo = (c: Candle) => Math.round(c.openTime / DAY_MS);
const pad2 = (n: number) => String(n).padStart(2, '0');
/** "14:30" (UTC) for an intraday candle's open. */
const timeOf = (c: Candle) => { const d = new Date(c.openTime); return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`; };
/** "Oct 20, 14:30" (UTC), the label of one intraday candle. */
const stampOf = (c: Candle) => `${formatDayUTC(c.year, c.month, c.day, false)}, ${timeOf(c)}`;

/**
 * X-axis labels for intraday candles: on clock boundaries (every 15 min, 1 h, 4 h … whichever keeps labels ~64 px apart),
 * so they sit at the same times as you scroll. Midnight shows the date ("Oct 20"), the rest the time ("14:30").
 */
function intradayLabels(candles: Candle[], slot: number, interval: Interval): { i: number; text: string }[] {
  const per = intervalMs(interval) / 60_000; // minutes per candle
  const steps = [1, 5, 15, 30, 60, 120, 240, 360, 720, 1440, 2880, 10080].filter((m) => m % per === 0);
  const stepMin = steps.find((m) => (m / per) * slot >= 64) ?? steps[steps.length - 1];
  const out: { i: number; text: string }[] = [];
  candles.forEach((c, i) => {
    if (Math.round(c.openTime / 60_000) % stepMin !== 0) return;
    out.push({ i, text: timeOf(c) === '00:00' ? formatDayUTC(c.year, c.month, c.day, false) : timeOf(c) });
  });
  return out;
}

/**
 * X-axis labels for whatever zoom: every 5th or 10th day (counted back from today, so they move with the days)
 * while days are wide enough, otherwise month starts ("Oct", or the year on January), every 1, 2, 3, 6 or 12 months.
 */
function axisLabels(candles: Candle[], slot: number, latest: Candle): { i: number; text: string }[] {
  const out: { i: number; text: string }[] = [];
  const dayStep = slot * 5 >= 48 ? 5 : slot * 10 >= 48 ? 10 : 0;
  if (dayStep) {
    let prevMonth: number | null = null;
    candles.forEach((c, i) => {
      if ((dayNo(latest) - dayNo(c)) % dayStep !== 0) return;
      out.push({ i, text: prevMonth !== c.month ? formatDayUTC(c.year, c.month, c.day, false) : String(c.day) });
      prevMonth = c.month;
    });
    return out;
  }
  const every = [1, 2, 3, 6, 12].find((m) => slot * 30.4 * m >= 56) ?? 12;
  candles.forEach((c, i) => {
    if (c.day !== 1 || (c.month - 1) % every !== 0) return;
    out.push({ i, text: c.month === 1 ? String(c.year) : MONTH_NAMES[c.month - 1].slice(0, 3) });
  });
  return out;
}

export function PriceChart(props: Props) {
  const { candles, mode, latest, onHover, positions, view, modeSwitch, interval, intervalSwitch } = props;
  const intra = isIntraday(interval);
  const unit = intra ? 'candles' : 'days';
  const [ref, width] = useElementWidth<HTMLDivElement>();
  // Inspect a day by hovering it (tap on touch screens); with nothing hovered, the header shows today.
  const [hover, setHover] = useState<number | null>(null);
  // The hovered day is an index into the days in view: drop it when the view moves, or it would point at another day.
  useEffect(() => setHover(null), [view.days, view.offset, candles[0]?.openTime]);
  const hov = hover != null && hover < candles.length ? candles[hover] : undefined;
  const hovTime = hov?.openTime ?? null;
  useEffect(() => onHover(hovTime), [hovTime, onHover]);
  const sel = hov ?? latest;
  const [showPos, setShowPos] = useState(loadShowPositions);
  const togglePos = (on: boolean) => { setShowPos(on); saveShowPositions(on); };

  // Geometry shared by the drawing and the pointer handlers (set while drawing).
  const geo = useRef({ slot: 0, left: 0, plotW: 0, rectLeft: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;

  // Performance: a trackpad sends 60–120 wheel events a second (and keeps going after you lift your fingers), and
  // each view change re-renders the chart. So handlers only record the view they want, building on the one already
  // requested, and it's applied once per animation frame: at most one render per screen refresh.
  const pending = useRef<{ days: number; offset: number } | null>(null);
  const viewFrame = useRef(0);
  const current = () => pending.current ?? { days: viewRef.current.days, offset: viewRef.current.offset };
  const requestView = (days: number, offset: number) => {
    pending.current = { days: Math.min(MAX_VIEW_DAYS, Math.max(MIN_VIEW_DAYS, days)), offset: Math.max(0, offset) };
    if (viewFrame.current) return;
    viewFrame.current = requestAnimationFrame(() => {
      viewFrame.current = 0;
      const p = pending.current;
      pending.current = null;
      if (p) viewRef.current.onChange(p.days, p.offset);
    });
  };
  useEffect(() => () => cancelAnimationFrame(viewFrame.current), []);

  /**
   * Zoom to `days`, keeping the day under `frac` (0 = left edge, 1 = right edge of the plot) where it is.
   * While today is at the right edge it stays there (like Binance): zooming never scrolls you away from now.
   */
  const zoomTo = (days: number, at: number) => {
    const v = current();
    const frac = v.offset === 0 ? 1 : at;
    const d0 = v.days;
    const d1 = Math.max(1, Math.round(days === d0 ? d0 : days));
    // Position measured in days from today's right edge: the point under the cursor is offset + (1 - frac) * days back.
    const back = v.offset + (1 - frac) * d0;
    requestView(d1, Math.round(back - (1 - frac) * d1));
  };

  const bodyRect = useRef<DOMRect | null>(null);
  // Wheel: vertical wheel / two-finger scroll / pinch (ctrl + wheel) zooms around the cursor; a sideways swipe moves.
  // Non-passive, so the page doesn't scroll (and a sideways swipe doesn't trigger browser back) while over the chart.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let panAcc = 0;
    const onWheel = (e: WheelEvent) => {
      const g = geo.current;
      if (!g.slot) return;
      e.preventDefault();
      const v = current();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        panAcc += e.deltaX;
        const d = Math.trunc(panAcc / g.slot);
        if (d) { panAcc -= d * g.slot; requestView(v.days, v.offset - d); }
        return;
      }
      // Measured once and reused until the page scrolls or resizes (see plotRect below).
      const box = (bodyRect.current ??= el.getBoundingClientRect());
      const frac = Math.min(1, Math.max(0, (e.clientX - box.left - g.left) / g.plotW));
      const unit = e.deltaMode === 1 ? 16 : 1; // lines → px
      const factor = Math.exp(e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015));
      let next = Math.round(v.days * factor);
      if (next === v.days) next += Math.sign(e.deltaY);
      zoomTo(next, frac);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref]);

  // Pointers: one pointer drags (right = older days), two pointers pinch-zoom; a short press is a click on a day.
  const pointers = useRef(new Map<number, number>()); // id → clientX
  const gesture = useRef<{ kind: 'drag'; x: number; offset: number; moved: boolean } | { kind: 'pinch'; dist: number; days: number; frac: number } | null>(null);
  const swallowClick = useRef(false);
  const fracAt = (clientX: number) => Math.min(1, Math.max(0, (clientX - geo.current.rectLeft - geo.current.left) / geo.current.plotW));
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swallowClick.current = false; // a new press: forget a drag whose click the browser never sent
    geo.current.rectLeft = e.currentTarget.getBoundingClientRect().left;
    pointers.current.set(e.pointerId, e.clientX);
    const xs = [...pointers.current.values()];
    if (xs.length === 2) {
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current = { kind: 'pinch', dist: Math.max(20, Math.abs(xs[0] - xs[1])), days: current().days, frac: fracAt((xs[0] + xs[1]) / 2) };
    } else if (xs.length === 1) {
      gesture.current = { kind: 'drag', x: e.clientX, offset: current().offset, moved: false };
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const slot = geo.current.slot;
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, e.clientX);
    // A press that ended outside the chart without us seeing the release (no button down any more): the drag is
    // over. Without this the chart would keep following the mouse as if still dragged.
    if (g?.kind === 'drag' && e.pointerType === 'mouse' && e.buttons === 0) gesture.current = null;
    if (!gesture.current) {
      // Hover: highlight the day under the pointer (applied once per frame). The plot's position is measured once and
      // reused (measuring on every move forces the browser to lay the page out again).
      const rect = (plotRect.current ??= e.currentTarget.getBoundingClientRect());
      const i = Math.floor((e.clientX - rect.left - geo.current.left) / slot);
      requestHover(i >= 0 && i < candles.length ? i : null);
      return;
    }
    if (g!.kind === 'pinch') {
      const xs = [...pointers.current.values()];
      if (xs.length < 2) return;
      const dist = Math.max(20, Math.abs(xs[0] - xs[1]));
      zoomTo(g!.days * (g!.dist / dist), g!.frac);
      swallowClick.current = true;
      return;
    }
    const d = g as { kind: 'drag'; x: number; offset: number; moved: boolean };
    const dx = e.clientX - d.x;
    if (!d.moved) {
      if (Math.abs(dx) < DRAG_PX) return;
      d.moved = true;
      requestHover(null);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    requestView(current().days, d.offset + Math.round(dx / slot));
  };
  const plotRect = useRef<DOMRect | null>(null);
  useEffect(() => {
    const forget = () => { plotRect.current = null; bodyRect.current = null; };
    window.addEventListener('scroll', forget, { passive: true, capture: true });
    window.addEventListener('resize', forget);
    return () => { window.removeEventListener('scroll', forget, { capture: true }); window.removeEventListener('resize', forget); };
  }, []);
  // Hover, like the view, is applied at most once per frame.
  const hoverNext = useRef<number | null | undefined>(undefined);
  const hoverFrame = useRef(0);
  const requestHover = (i: number | null) => {
    hoverNext.current = i;
    if (hoverFrame.current) return;
    hoverFrame.current = requestAnimationFrame(() => {
      hoverFrame.current = 0;
      if (hoverNext.current !== undefined) setHover(hoverNext.current);
      hoverNext.current = undefined;
    });
  };
  useEffect(() => () => cancelAnimationFrame(hoverFrame.current), []);
  const endPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === 'drag' && g.moved) swallowClick.current = true;
    // Lifting one finger of a pinch ends the gesture (no jump into a drag).
    gesture.current = null;
  };
  // A click no longer selects a day (hover shows it). On touch screens, where there's no hover, a tap shows the day
  // under the finger until the next tap.
  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (swallowClick.current) { swallowClick.current = false; return; }
    if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') return;
    const { slot, left } = geo.current;
    const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - left) / slot);
    setHover(i >= 0 && i < candles.length ? i : null);
  };
  // Keyboard: ← → step the inspected day, Esc back to today, Shift + ← → move through time, + − zoom.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const k = e.key;
    if ((k === 'ArrowLeft' || k === 'ArrowRight') && e.shiftKey) {
      requestView(current().days, current().offset + (k === 'ArrowLeft' ? 5 : -5));
    } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      const cur = hover ?? candles.length;
      setHover(Math.min(candles.length - 1, Math.max(0, cur + (k === 'ArrowLeft' ? -1 : 1))));
    } else if (k === 'Escape') {
      setHover(null);
    } else if (k === '+' || k === '=') {
      zoomTo(current().days / 1.25, 1);
    } else if (k === '-' || k === '_') {
      zoomTo(current().days * 1.25, 1);
    } else return;
    e.preventDefault();
  };

  const first = candles[0];
  const lastInView = candles[candles.length - 1];
  const fmtD = (c: Candle) => formatDayUTC(c.year, c.month, c.day, false);
  const stampOrDay = (c: Candle) => (intra ? `${stampOf(c)} UTC` : formatDayUTC(c.year, c.month, c.day));

  return (
    <section className="card chart" aria-label={intra ? `Price chart, ${interval} candles` : 'Daily price chart'}>
      {/* One row: the hovered day (or today) and its close on the left; the Positions switch and chart style on the
          right. Open, high, low and volume are in the market bar right above (same day), so they aren't repeated here. */}
      <div className="chart-head">
        <div className="inspector" aria-live="polite">
          <span className="inspector-date">{stampOrDay(sel)}</span>
          {sel.live && <span className="live-pill" title={intra ? 'This candle is still forming' : 'Today’s candle is still forming'}>Live</span>}
          <span className="mono"><i>C</i> {fmtPrice(sel.close)}</span>
          <span className="chip mono inspector-chg" style={{ color: sel.close >= sel.open ? UP : DOWN, background: alpha(sel.close >= sel.open ? UP : DOWN, 0.14) }}>
            {fmtPct((sel.close - sel.open) / sel.open)}
          </span>
        </div>
        <div className="chart-head-right">
          {/* Entry lines of your open positions and waiting limit orders on this coin. */}
          <label className="chart-check" title="Show the entry price of your open positions and waiting limit orders on this coin">
            <input type="checkbox" checked={showPos} onChange={(e) => togglePos(e.target.checked)} />
            Positions{positions.length > 0 && <span className="dim"> {positions.length}</span>}
          </label>
          {intervalSwitch}
          {modeSwitch}
        </div>
      </div>
      {/* What's in view, a way back to today, and what the chart is doing. */}
      <div className="chart-nav">
        <span className="chart-range mono" aria-live="polite">
          {/* Years only when needed: "Dec 9, 2025 – Jan 7, 2026" across a new year, "Mar 1 – Mar 30, 2025" in a past year. */}
          {intra
            ? `${stampOf(first)} – ${stampOf(lastInView)} UTC${lastInView.year !== latest.year ? `, ${lastInView.year}` : ''}`
            : first.year !== lastInView.year
              ? `${fmtD(first)}, ${first.year} – ${fmtD(lastInView)}, ${lastInView.year}`
              : `${fmtD(first)} – ${fmtD(lastInView)}${lastInView.year !== latest.year ? `, ${lastInView.year}` : ''}`}
          <span className="muted"> · {candles.length} {unit}</span>
        </span>
        {view.offset > 0 && (
          <button type="button" className="link-btn nav-today" onClick={view.onToday} title="Back to the latest">
            {intra ? 'Latest' : 'Today'}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 17l5-5-5-5M6 17l5-5-5-5" /></svg>
          </button>
        )}
        <span className="chart-nav-note small">
          {view.loadingOlder ? `Loading older ${unit}…`
            : view.olderError ? <>{view.olderError} <button type="button" className="link-btn" onClick={view.onRetryOlder}>Retry</button></>
            : view.atStart ? (intra ? 'First candle on Binance' : 'First day on Binance')
            : <span className="muted">Scroll to zoom · drag to move</span>}
        </span>
      </div>
      <div ref={ref} className="chart-body">
        {width > 0 && renderChart(width)}
      </div>
      <span className="sr-only">{hov ? `Showing ${stampOrDay(sel)}` : 'Showing the latest candle'}</span>
    </section>
  );

  // A plain render function (not a nested component) so React doesn't remount the SVG on every update.
  function renderChart(width: number) {
    const plotW = Math.max(0, width - AXIS_W - GAP);
    const n = candles.length;
    const slot = Math.min(MAX_SLOT, plotW / Math.max(1, n));
    const left = plotW - slot * n; // > 0 only when a few days don't fill the plot: they sit on the right, next to today
    geo.current = { ...geo.current, slot, left, plotW };
    const pad = 58; // headroom for the vertical High / Low labels
    const totalH = PLOT_H + pad * 2;

    const mn = Math.min(...candles.map((c) => c.low));
    const mx = Math.max(...candles.map((c) => c.high));
    const span = mx - mn || mx * 0.02;
    const lo = mn - span * 0.06;
    const hi = mx + span * 0.06;
    const x = (i: number) => left + (i + 0.5) * slot;
    const y = (v: number) => pad + ((hi - v) / (hi - lo)) * PLOT_H;
    const pts = (key: 'high' | 'low' | 'open') => candles.map((c, i) => `${x(i).toFixed(1)},${y(c[key]).toFixed(1)}`);
    const hp = pts('high');
    const op = pts('open');
    const lp = pts('low');
    const lineish = mode !== 'candle';
    // High / Low labels on every day, every other day, or (zoomed far out) only on the active day.
    const every = slot >= 14 ? 1 : slot >= 9 ? 2 : 0;
    const body = Math.max(1, slot * 0.6);
    const markW = Math.max(3, slot); // highlight stays visible when a day is 1-2 px wide

    const ticks = [0, 1, 2, 3, 4].map((k) => hi - ((hi - lo) * k) / 4);
    const maxVol = Math.max(...candles.map((c) => c.volume));
    // Price line: the latest price across the plot, with a tag on the price axis. When the days in view have a
    // different price range, the tag waits at the top or bottom edge with ↑ / ↓ and the line hides.
    const TAG_H = 18;
    const rawY = y(latest.close);
    const lastY = Math.min(pad + PLOT_H, Math.max(pad, rawY));
    const priceInRange = rawY === lastY;
    const lastColor = latest.close >= latest.open ? UP : DOWN;
    const labels = intra ? intradayLabels(candles, slot, interval) : axisLabels(candles, slot, latest);
    // Position lines: entry price of each open position (solid) and waiting limit order (dashed), Buy green / Sell red.
    // Off-range entries wait at the top / bottom edge with ↑ / ↓, like the price tag.
    const posLines = showPos ? positions.map((b) => {
      const raw = y(b.entry);
      const py = Math.min(pad + PLOT_H, Math.max(pad, raw));
      const color = b.side === 'high' ? GREEN : RED;
      const net = b.status === 'open' ? costsAt(b, latest.close, Date.now()).net : null;
      const gap = b.status === 'pending' ? (b.entry - latest.close) / latest.close : null;
      const label = `${b.side === 'high' ? 'Buy' : 'Sell'}${b.status === 'pending' ? ' limit' : ''} ${fmtQty(b.qty, b.coin)}${b.leverage ? ` · ${b.leverage}×` : ''}`
        + (net != null ? ` · ≈ ${fmtMoneyDiff(net, 100)}` : gap != null ? ` · ${gap >= 0 ? '↑' : '↓'} ${Math.abs(gap * 100).toFixed(2)}% to fill` : '');
      return { b, py, ty: py, inRange: raw === py, edge: raw < pad ? '↑ ' : raw > pad + PLOT_H ? '↓ ' : '', color, label, net };
    }) : [];
    // Tags never overlap: the price tag stays on the price; position tags move down just enough (see stackTags).
    // The line itself always stays on the exact entry price.
    stackTags(lastY, posLines.map((l) => l.py), TAG_H + 2).forEach((ty, i) => { posLines[i].ty = ty; });
    const tagYs = [lastY, ...posLines.map((l) => l.ty)];

    return (
      <>
        <div className="plot-wrap" style={{ height: totalH }} tabIndex={0}
          role="group" aria-roledescription="chart" aria-label={`Price chart. Arrow keys pick a ${intra ? 'candle' : 'day'}, Shift + arrows move through time, plus and minus zoom.`}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endPointer} onPointerCancel={endPointer}
          onPointerEnter={() => { plotRect.current = null; }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') requestHover(null); }} onClick={onClick} onKeyDown={onKeyDown}>
          <svg width={width} height={totalH} className="chart-svg" aria-hidden="true">
            {ticks.map((v, k) => (
              <g key={k}>
                <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} className="grid" />
                {/* Hidden where the price tag sits, so the two don't overlap. */}
                {tagYs.every((ty) => Math.abs(y(v) - ty) > TAG_H) && <text x={plotW + GAP} y={y(v) + 4} className="axis-text">{fmtPrice(v)}</text>}
              </g>
            ))}
            {/* P/L zone: between an open position's entry line and the live price line, green in profit, red in loss
                (same net as the tag, fees included). Behind the candles; waiting limit orders have no zone. */}
            {posLines.map(({ b, py, net }) => {
              if (b.status !== 'open' || net == null || Math.abs(py - lastY) < 0.5) return null;
              return <rect key={`zone-${b.id}`} x={0} y={Math.min(py, lastY)} width={plotW} height={Math.abs(py - lastY)} fill={net >= 0 ? GREEN : RED} opacity={0.14} />;
            })}
            {hov && <rect x={x(hover!) - markW / 2} y={pad} width={markW} height={PLOT_H} fill="rgba(139,148,158,0.13)" />}

            {/* Candles as a few merged paths (wicks and bodies per colour) instead of two elements per day: at 1,000
                days that's 6 elements instead of 2,000, which keeps zooming and hovering smooth. */}
            {mode === 'candle' && (() => {
              const d = { up: { w: '', b: '' }, down: { w: '', b: '' }, liveUp: { w: '', b: '' }, liveDown: { w: '', b: '' } };
              candles.forEach((c, i) => {
                const k = (c.live ? 'live' : '') + (c.close >= c.open ? 'Up' : 'Down');
                const part = d[(k === 'Up' ? 'up' : k === 'Down' ? 'down' : k) as keyof typeof d];
                const xi = x(i);
                const top = y(Math.max(c.open, c.close));
                const h = Math.max(1, Math.abs(y(c.open) - y(c.close)));
                part.w += `M${xi.toFixed(1)} ${y(c.high).toFixed(1)}V${y(c.low).toFixed(1)}`;
                part.b += `M${(xi - body / 2).toFixed(1)} ${top.toFixed(1)}h${body.toFixed(2)}v${h.toFixed(1)}h${(-body).toFixed(2)}Z`;
              });
              return (
                <g>
                  <path d={d.up.w} stroke={UP} strokeWidth={1} fill="none" />
                  <path d={d.down.w} stroke={DOWN} strokeWidth={1} fill="none" />
                  <path d={d.up.b} fill={UP} />
                  <path d={d.down.b} fill={DOWN} />
                  <g opacity={0.55}>
                    <path d={d.liveUp.w + d.liveDown.w} stroke={d.liveUp.w ? UP : DOWN} strokeWidth={1} fill="none" />
                    <path d={d.liveUp.b + d.liveDown.b} fill={d.liveUp.b ? UP : DOWN} />
                  </g>
                </g>
              );
            })()}

            {lineish && (
              <g>
                {mode === 'area' && (
                  <>
                    <polygon points={[...hp, ...[...op].reverse()].join(' ')} fill={alpha(UP, 0.14)} />
                    <polygon points={[...op, ...[...lp].reverse()].join(' ')} fill={alpha(DOWN, 0.14)} />
                  </>
                )}
                <polyline points={hp.join(' ')} className="series" stroke={UP} strokeWidth={slot < 4 ? 1.25 : undefined} />
                <polyline points={lp.join(' ')} className="series" stroke={DOWN} strokeWidth={slot < 4 ? 1.25 : undefined} />
                <polyline points={op.join(' ')} className="series open-line" />
                {hov && (
                  <>
                    <circle cx={x(hover!)} cy={y(hov.high)} r={5} fill={UP} stroke="#0D1117" strokeWidth={2} />
                    <circle cx={x(hover!)} cy={y(hov.low)} r={5} fill={DOWN} stroke="#0D1117" strokeWidth={2} />
                    <circle cx={x(hover!)} cy={y(hov.open)} r={4} fill="#E6EDF3" />
                  </>
                )}
              </g>
            )}

            {candles.map((c, i) =>
              i !== hover && (!every || i % every !== 0) ? null : (
                <g key={c.openTime} className="day-label" fontWeight={i === hover ? 700 : 400} opacity={i === hover ? 1 : 0.8}>
                  <text transform={`translate(${x(i) + 4},${y(c.high) - 7}) rotate(-90)`} fill={UP}>{hiDiff(c)}</text>
                  <text transform={`translate(${x(i) + 4},${y(c.low) + 7}) rotate(-90)`} textAnchor="end" fill={DOWN}>{loDiff(c)}</text>
                  {lineish && slot >= 6 && (
                    <>
                      <circle cx={x(i)} cy={y(c.high)} r={2} fill={UP} />
                      <circle cx={x(i)} cy={y(c.low)} r={2} fill={DOWN} />
                    </>
                  )}
                </g>
              ),
            )}

            {posLines.map(({ b, py, ty, inRange, edge, color, label }) => (
              <g key={b.id} className="pos-line">
                <title>{`${label} · entry ${fmtPrice(b.entry)}`}</title>
                {inRange && <line x1={0} x2={plotW + GAP - 2} y1={py} y2={py} stroke={color} strokeWidth={1} strokeDasharray={b.status === 'pending' ? '6 4' : undefined} opacity={0.9} />}
                {/* Moved tag: a short connector shows which line it belongs to. */}
                {Math.abs(ty - py) > 1 && inRange && <line x1={10} x2={10} y1={py} y2={ty} stroke={color} strokeWidth={1} opacity={0.7} />}
                <rect x={4} y={ty - TAG_H / 2} width={label.length * 6.4 + 14} height={TAG_H} rx={4} fill="#0d1117" stroke={color} strokeWidth={1} />
                <text x={11} y={ty + 4} className="pos-tag" fill={color}>{edge}{label}</text>
                <rect x={plotW + GAP - 6} y={ty - TAG_H / 2} width={AXIS_W + 4} height={TAG_H} rx={4} fill="#0d1117" stroke={color} strokeWidth={1} />
                <text x={plotW + GAP} y={ty + 4} className="pos-price" fill={color}>{fmtPrice(b.entry)}</text>
              </g>
            ))}

            <g className="price-line">
              {priceInRange && <line x1={0} x2={plotW + GAP - 2} y1={lastY} y2={lastY} stroke={lastColor} strokeWidth={1} strokeDasharray="4 3" opacity={0.85} />}
              <rect x={plotW + GAP - 6} y={lastY - TAG_H / 2} width={AXIS_W + 4} height={TAG_H} rx={4} fill={lastColor} opacity={priceInRange ? 1 : 0.75} />
              <text x={plotW + GAP} y={lastY + 4} className="price-tag">{rawY < pad ? '↑ ' : rawY > pad + PLOT_H ? '↓ ' : ''}{fmtPrice(latest.close)}</text>
            </g>
          </svg>
        </div>

        {/* Volume is always shown. */}
        <svg width={width} height={VOL_H} className="chart-svg" aria-hidden="true">
          <line x1={0} x2={plotW} y1={0.5} y2={0.5} className="grid" />
          {(() => {
            // Volume bars as merged paths too (up / down / today's, which is fainter while it's forming).
            const v = { up: '', down: '', live: '' };
            let liveUp = true;
            candles.forEach((c, i) => {
              const h = Math.max(0, (c.volume / maxVol) * (VOL_H - 8));
              const bar = `M${(x(i) - body / 2).toFixed(1)} ${(VOL_H - h).toFixed(1)}h${body.toFixed(2)}v${h.toFixed(1)}h${(-body).toFixed(2)}Z`;
              if (c.live) { v.live += bar; liveUp = c.close >= c.open; } else v[c.close >= c.open ? 'up' : 'down'] += bar;
            });
            return (
              <>
                <path d={v.up} fill={UP} opacity={0.55} />
                <path d={v.down} fill={DOWN} opacity={0.55} />
                <path d={v.live} fill={liveUp ? UP : DOWN} opacity={0.3} />
              </>
            );
          })()}
          <text x={plotW + GAP} y={14} className="axis-text">{fmtVol(maxVol)}</text>
          <text x={plotW + GAP} y={VOL_H - 2} className="axis-text">Vol</text>
        </svg>

        <svg width={width} height={XAXIS_H} className="chart-svg" aria-hidden="true">
          <line x1={0} x2={plotW} y1={0.5} y2={0.5} className="axis-line" />
          {labels.map(({ i, text }) => {
            // A label in the last slot ends at the plot edge, so it never runs into the "UTC" note.
            const edge = i === n - 1;
            return <text key={candles[i].openTime} x={edge ? plotW : x(i)} y={17} textAnchor={edge ? 'end' : 'middle'} className="axis-text">{text}</text>;
          })}
          <text x={plotW + GAP} y={17} className="axis-text">UTC</text>
        </svg>
      </>
    );
  }
}

// ---- "Positions" checkbox (remembered per browser; on by default) ----
const SHOW_POS_KEY = 'pcd.chartPositions.v1';
function loadShowPositions(): boolean {
  try {
    return localStorage.getItem(SHOW_POS_KEY) !== 'off';
  } catch {
    return true;
  }
}
function saveShowPositions(on: boolean) {
  try {
    localStorage.setItem(SHOW_POS_KEY, on ? 'on' : 'off');
  } catch {
    // not saved; the choice still works for this session
  }
}
