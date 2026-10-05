import type { ReactNode } from 'react';
import type { Candle, GraphMode } from '../lib/types';
import { fmtDiff, fmtPct, fmtPrice, fmtVol } from '../lib/format';
import { formatDayUTC } from '../lib/dates';
import { UP, DOWN, alpha } from '../lib/colors';
import { useElementWidth } from '../hooks/useElementWidth';

const AXIS_W = 84;
const GAP = 12;
const PLOT_H = 360;
const VOL_H = 84;
const XAXIS_H = 24;

interface Props {
  candles: Candle[];
  /** Number of day slots on the x axis (the last N days; fewer candles leave the right side empty). */
  days: number;
  mode: GraphMode;
  selIdx: number;
  onSelect: (i: number) => void;
  /** The chart style switch, shown at the right of the header. */
  modeSwitch?: ReactNode;
}

/** Same-day label rule: High − open (always ≥ 0) and Low − open (always ≤ 0). */
const hiDiff = (c: Candle) => fmtDiff(c.high - c.open, c.open);
const loDiff = (c: Candle) => fmtDiff(c.low - c.open, c.open);

export function PriceChart(props: Props) {
  const { candles, days, mode, selIdx, onSelect, modeSwitch } = props;
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const sel = candles[selIdx];

  return (
    <section className="card chart" aria-label="Daily price chart">
      {/* One row: the active day and its close on the left; legend and chart style on the right. Open, high, low
          and volume are in the market bar right above (same day), so they aren't repeated here. */}
      <div className="chart-head">
        <div className="inspector" aria-live="polite">
          <span className="inspector-date">{formatDayUTC(sel.year, sel.month, sel.day)}</span>
          {sel.live && <span className="live-pill" title="Today’s candle is still forming">Live</span>}
          <span className="mono"><i>C</i> {fmtPrice(sel.close)}</span>
          <span className="chip mono inspector-chg" style={{ color: sel.close >= sel.open ? UP : DOWN, background: alpha(sel.close >= sel.open ? UP : DOWN, 0.14) }}>
            {fmtPct((sel.close - sel.open) / sel.open)}
          </span>
        </div>
        <div className="chart-head-right">
          <Legend mode={mode} />
          {modeSwitch}
        </div>
      </div>
      <div ref={ref} className="chart-body">
        {width > 0 && renderChart(width)}
      </div>
      <span className="sr-only">Selected {formatDayUTC(sel.year, sel.month, sel.day)}</span>
    </section>
  );

  // A plain render function (not a nested component) so React doesn't remount the SVG on every update.
  function renderChart(width: number) {
    const plotW = Math.max(0, width - AXIS_W - GAP);
    const slot = plotW / days;
    const pad = 58; // headroom for the vertical High / Low labels
    const totalH = PLOT_H + pad * 2;

    const lows = candles.map((c) => c.low);
    const highs = candles.map((c) => c.high);
    const mn = Math.min(...lows);
    const mx = Math.max(...highs);
    const span = mx - mn || mx * 0.02;
    const lo = mn - span * 0.06;
    const hi = mx + span * 0.06;
    const x = (i: number) => (i + 0.5) * slot;
    const y = (v: number) => pad + ((hi - v) / (hi - lo)) * PLOT_H;
    const pts = (key: 'high' | 'low' | 'open') => candles.map((c, i) => `${x(i).toFixed(1)},${y(c[key]).toFixed(1)}`);
    const hp = pts('high');
    const op = pts('open');
    const lp = pts('low');
    const lineish = mode !== 'candle';
    const every = slot >= 14 ? 1 : 2;


    const ticks = [0, 1, 2, 3, 4].map((k) => hi - ((hi - lo) * k) / 4);
    const maxVol = Math.max(...candles.map((c) => c.volume));
    // Price line: the latest price (today's close so far) across the plot, with a tag on the price axis.
    const last = candles[candles.length - 1];
    const lastY = y(last.close);
    const lastColor = last.close >= last.open ? UP : DOWN;
    const TAG_H = 18;

    return (
      <>
        <div className="plot-wrap" style={{ height: totalH }}>
          <svg width={width} height={totalH} className="chart-svg" role="img" aria-label={`Last ${days} days, daily ${mode} chart`}>
            {ticks.map((v, k) => (
              <g key={k}>
                <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} className="grid" />
                {/* Hidden where the price tag sits, so the two don't overlap. */}
                {Math.abs(y(v) - lastY) > TAG_H && <text x={plotW + GAP} y={y(v) + 4} className="axis-text">{fmtPrice(v)}</text>}
              </g>
            ))}
            {sel && <rect x={selIdx * slot} y={pad} width={slot} height={PLOT_H} fill="rgba(139,148,158,0.13)" />}

            {mode === 'candle' &&
              candles.map((c, i) => {
                const color = c.close >= c.open ? UP : DOWN;
                const top = y(Math.max(c.open, c.close));
                const h = Math.max(1, Math.abs(y(c.open) - y(c.close)));
                return (
                  <g key={c.openTime} opacity={c.live ? 0.55 : 1}>
                    <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />
                    <rect x={x(i) - slot * 0.28} width={slot * 0.56} y={top} height={h} fill={color} rx={1} />
                  </g>
                );
              })}

            {lineish && (
              <g>
                {mode === 'area' && (
                  <>
                    <polygon points={[...hp, ...[...op].reverse()].join(' ')} fill={alpha(UP, 0.14)} />
                    <polygon points={[...op, ...[...lp].reverse()].join(' ')} fill={alpha(DOWN, 0.14)} />
                  </>
                )}
                <polyline points={hp.join(' ')} className="series" stroke={UP} />
                <polyline points={lp.join(' ')} className="series" stroke={DOWN} />
                <polyline points={op.join(' ')} className="series open-line" />
                {sel && (
                  <>
                    <circle cx={x(selIdx)} cy={y(sel.high)} r={5} fill={UP} stroke="#0D1117" strokeWidth={2} />
                    <circle cx={x(selIdx)} cy={y(sel.low)} r={5} fill={DOWN} stroke="#0D1117" strokeWidth={2} />
                    <circle cx={x(selIdx)} cy={y(sel.open)} r={4} fill="#E6EDF3" />
                  </>
                )}
              </g>
            )}

            {candles.map((c, i) =>
                i % every !== 0 && i !== selIdx ? null : (
                  <g key={c.openTime} className="day-label" fontWeight={i === selIdx ? 700 : 400} opacity={i === selIdx ? 1 : 0.8}>
                    <text transform={`translate(${x(i) + 4},${y(c.high) - 7}) rotate(-90)`} fill={UP}>{hiDiff(c)}</text>
                    <text transform={`translate(${x(i) + 4},${y(c.low) + 7}) rotate(-90)`} textAnchor="end" fill={DOWN}>{loDiff(c)}</text>
                    {lineish && (
                      <>
                        <circle cx={x(i)} cy={y(c.high)} r={2} fill={UP} />
                        <circle cx={x(i)} cy={y(c.low)} r={2} fill={DOWN} />
                      </>
                    )}
                  </g>
                ),
              )}

            <g className="price-line" aria-hidden="true">
              <line x1={0} x2={plotW + GAP - 2} y1={lastY} y2={lastY} stroke={lastColor} strokeWidth={1} strokeDasharray="4 3" opacity={0.85} />
              <rect x={plotW + GAP - 6} y={lastY - TAG_H / 2} width={AXIS_W + 4} height={TAG_H} rx={4} fill={lastColor} />
              <text x={plotW + GAP} y={lastY + 4} className="price-tag">{fmtPrice(last.close)}</text>
            </g>
          </svg>

          <div className="hit-layer" style={{ top: pad, width: plotW, height: PLOT_H }}>
            {Array.from({ length: days }, (_, i) => {
              const c = candles[i];
              return c ? (
                <button
                  key={i}
                  type="button"
                  className="slot"
                  aria-label={`Select ${formatDayUTC(c.year, c.month, c.day, false)}: open ${fmtPrice(c.open)}, high ${fmtPrice(c.high)} (${hiDiff(c)}), low ${fmtPrice(c.low)} (${loDiff(c)}), close ${fmtPrice(c.close)}`}
                  aria-pressed={i === selIdx}
                  // Click (or Enter / Space) sets the active day; hovering only highlights.
                  onClick={() => onSelect(i)}
                />
              ) : (
                <span key={i} className="slot empty" />
              );
            })}
          </div>
        </div>

        {/* Volume is always shown. */}
        <svg width={width} height={VOL_H} className="chart-svg" aria-hidden="true">
          <line x1={0} x2={plotW} y1={0.5} y2={0.5} className="grid" />
          {candles.map((c, i) => {
            const h = ((c.volume / maxVol) * (VOL_H - 8));
            return (
              <rect key={c.openTime} x={x(i) - slot * 0.28} width={slot * 0.56} y={VOL_H - h} height={h}
                fill={c.close >= c.open ? UP : DOWN} opacity={c.live ? 0.3 : 0.55} />
            );
          })}
          <text x={plotW + GAP} y={14} className="axis-text">{fmtVol(maxVol)}</text>
          <text x={plotW + GAP} y={VOL_H - 2} className="axis-text">Vol</text>
        </svg>

        <svg width={width} height={XAXIS_H} className="chart-svg" aria-hidden="true">
          <line x1={0} x2={plotW} y1={0.5} y2={0.5} className="axis-line" />
          {/* Every 5th day counted back from the newest (every 10th when days are too narrow for the labels, e.g. phones);
              the month name on the first label and when it changes. */}
          {candles.map((c, i) => {
            const step = slot * 5 < 48 ? 10 : 5;
            if ((candles.length - 1 - i) % step !== 0) return null;
            const prev = i - step >= 0 ? candles[i - step] : null;
            const text = !prev || prev.month !== c.month ? formatDayUTC(c.year, c.month, c.day, false) : String(c.day);
            // The newest label ends at the plot edge, so it never runs into the "30d · UTC" note on narrow screens.
            const newest = i === candles.length - 1;
            return <text key={c.openTime} x={newest ? plotW : x(i)} y={17} textAnchor={newest ? 'end' : 'middle'} className="axis-text">{text}</text>;
          })}
          <text x={plotW + GAP} y={17} className="axis-text">{days}d · UTC</text>
        </svg>
      </>
    );
  }
}

function Legend({ mode }: { mode: GraphMode }) {
  return (
    <div className="legend">
      {mode === 'candle' ? (
        <>
          <span><i className="swatch" style={{ background: UP }} />Close ≥ open</span>
          <span><i className="swatch" style={{ background: DOWN }} />Close &lt; open</span>
        </>
      ) : (
        <>
          <span><i className="line-swatch" style={{ background: UP }} />High</span>
          <span><i className="line-swatch dashed" />Open</span>
          <span><i className="line-swatch" style={{ background: DOWN }} />Low</span>
        </>
      )}
      <span className="legend-rule" title="The numbers above and below each day are High − open and Low − open of that same day.">labels vs open</span>
    </div>
  );
}
