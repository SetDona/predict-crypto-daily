import type { Candle, GraphMode, LabelMode } from '../lib/types';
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
  days: number;
  mode: GraphMode;
  labels: LabelMode;
  showVol: boolean;
  selIdx: number;
  onSelect: (i: number) => void;
  monthShort: string;
}

/** Same-day label rule: High − open (always ≥ 0) and Low − open (always ≤ 0). */
const hiDiff = (c: Candle) => fmtDiff(c.high - c.open, c.open);
const loDiff = (c: Candle) => fmtDiff(c.low - c.open, c.open);

export function PriceChart(props: Props) {
  const { candles, days, mode, labels, showVol, selIdx, onSelect, monthShort } = props;
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const sel = candles[selIdx];

  return (
    <section className="card chart" aria-label="Daily price chart">
      <div className="chart-head">
        <div className="inspector mono" aria-live="polite">
          <span className="inspector-date">{formatDayUTC(sel.year, sel.month, sel.day)}</span>
          <span><i>O</i> {fmtPrice(sel.open)}</span>
          <span><i>H</i> {fmtPrice(sel.high)} ({hiDiff(sel)} · {fmtPct((sel.high - sel.open) / sel.open)})</span>
          <span><i>L</i> {fmtPrice(sel.low)} ({loDiff(sel)} · {fmtPct((sel.low - sel.open) / sel.open)})</span>
          <span><i>C</i> {fmtPrice(sel.close)}</span>
          <span><i>V</i> {fmtVol(sel.volume)}</span>
          <span style={{ color: sel.close >= sel.open ? UP : DOWN }}>{fmtPct((sel.close - sel.open) / sel.open)}</span>
          {sel.live && <span className="live-pill">Live · still forming</span>}
        </div>
        <Legend mode={mode} />
      </div>
      <div ref={ref} className="chart-body">
        {width > 0 && renderChart(width)}
      </div>
      <span className="sr-only">Selected {monthShort} day {sel.day}</span>
    </section>
  );

  // A plain render function (not a nested component) so React doesn't remount the SVG on every hover.
  function renderChart(width: number) {
    const plotW = Math.max(0, width - AXIS_W - GAP);
    const slot = plotW / days;
    const pad = labels === 'all' ? 58 : 12;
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

    // Biggest moves: the day that rose most above its own open, and the day that fell most below it.
    let upI = 0;
    let downI = 0;
    candles.forEach((c, i) => {
      if (c.high - c.open > candles[upI].high - candles[upI].open) upI = i;
      if (c.low - c.open < candles[downI].low - candles[downI].open) downI = i;
    });

    const ticks = [0, 1, 2, 3, 4].map((k) => hi - ((hi - lo) * k) / 4);
    const maxVol = Math.max(...candles.map((c) => c.volume));

    return (
      <>
        <div className="plot-wrap" style={{ height: totalH }}>
          <svg width={width} height={totalH} className="chart-svg" role="img" aria-label={`${monthShort} daily ${mode} chart`}>
            {ticks.map((v, k) => (
              <g key={k}>
                <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} className="grid" />
                <text x={plotW + GAP} y={y(v) + 4} className="axis-text">{fmtPrice(v)}</text>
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

            {labels === 'all' &&
              candles.map((c, i) =>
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

            {labels === 'moves' && (
              <>
                {upI !== selIdx && <Pill x={x(upI)} y={y(candles[upI].high)} text={`Max up ${hiDiff(candles[upI])}`} plotW={plotW} />}
                {downI !== selIdx && <Pill x={x(downI)} y={y(candles[downI].low)} text={`Max drop ${loDiff(candles[downI])}`} plotW={plotW} />}
              </>
            )}
            {labels === 'hover' && sel && (
              <>
                <Pill x={x(selIdx)} y={y(sel.high)} text={`High ${hiDiff(sel)}`} plotW={plotW} fill={UP} />
                <Pill x={x(selIdx)} y={y(sel.low)} text={`Low ${loDiff(sel)}`} plotW={plotW} fill={DOWN} />
              </>
            )}
          </svg>

          <div className="hit-layer" style={{ top: pad, width: plotW, height: PLOT_H }}>
            {Array.from({ length: days }, (_, i) => {
              const c = candles[i];
              return c ? (
                <button
                  key={i}
                  type="button"
                  className="slot"
                  aria-label={`${monthShort} ${c.day}: open ${fmtPrice(c.open)}, high ${fmtPrice(c.high)} (${hiDiff(c)}), low ${fmtPrice(c.low)} (${loDiff(c)}), close ${fmtPrice(c.close)}`}
                  onMouseEnter={() => onSelect(i)}
                  onFocus={() => onSelect(i)}
                  onClick={() => onSelect(i)}
                />
              ) : (
                <span key={i} className="slot empty" />
              );
            })}
          </div>
        </div>

        {showVol && (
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
        )}

        <svg width={width} height={XAXIS_H} className="chart-svg" aria-hidden="true">
          <line x1={0} x2={plotW} y1={0.5} y2={0.5} className="axis-line" />
          {Array.from({ length: days }, (_, i) => i + 1)
            .filter((d) => d === 1 || d === days || (d % 5 === 0 && days - d >= 3))
            .map((d) => (
              <text key={d} x={x(d - 1)} y={17} textAnchor="middle" className="axis-text">{d}</text>
            ))}
          <text x={plotW + GAP} y={17} className="axis-text">{monthShort}</text>
        </svg>
      </>
    );
  }
}

function Pill({ x, y, text, plotW, fill }: { x: number; y: number; text: string; plotW: number; fill?: string }) {
  const w = text.length * 7 + 14;
  const left = x > plotW * 0.78;
  // Prefer the side away from the edge, then clamp so the pill never leaves the plot.
  const px = Math.min(Math.max(left ? x - 10 - w : x + 10, 0), Math.max(0, plotW - w));
  return (
    <g className="pill">
      <rect x={px} y={y - 11} width={w} height={22} rx={6} fill={fill ?? '#0D1117'} stroke={fill ? 'none' : '#30363D'} />
      <text x={px + w / 2} y={y + 4} textAnchor="middle" fill={fill ? '#0D1117' : '#C9D1D9'} fontWeight={fill ? 600 : 400}>{text}</text>
    </g>
  );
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
      <span className="mono legend-rule">Labels = High − open · Low − open (same day)</span>
    </div>
  );
}
