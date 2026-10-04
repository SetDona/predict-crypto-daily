import type { Forecast } from '../lib/forecast';
import { DAY_MS, formatDayUTC } from '../lib/dates';
import { fmtDiff } from '../lib/format';
import { GREEN, RED } from '../lib/colors';

/**
 * Tomorrow's estimate as one line: "High +36 ~ +63 · Low −30 ~ −68".
 * Each range is typical (median) ~ stretch (80th percentile) of the last 30 completed days, from tomorrow's
 * estimated open (today's live price). A short reliability note stays visible, because a number without a
 * track record invites more trust than it has earned.
 */
export function EstimateLine({ forecast }: { forecast: Forecast | null }) {
  if (!forecast) {
    return (
      <div className="estimate skel-fade" aria-hidden="true">
        <span className="skel" style={{ width: 120, height: 12 }} />
        <span className="skel" style={{ width: 160, height: 14 }} />
        <span className="skel" style={{ width: 160, height: 14 }} />
      </div>
    );
  }
  if (!forecast.ok) {
    return (
      <div className="estimate" role="status">
        <span className="estimate-label">Tomorrow estimate</span>
        <span className="muted">Unavailable: {forecast.reason}</span>
      </div>
    );
  }

  const { estOpen, bands: b, after, backtest: bt } = forecast;
  const next = new Date(after.openTime + DAY_MS);
  const day = formatDayUTC(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), false);
  const d = (frac: number) => fmtDiff(estOpen * frac, estOpen);
  const from = forecast.windowFrom;
  const to = forecast.windowTo;
  const how =
    `Typical ~ stretch: median and 80th percentile of high − open and open − low over the last ${forecast.daysUsed} ` +
    `completed days (${formatDayUTC(from.year, from.month, from.day, false)} – ${formatDayUTC(to.year, to.month, to.day, false)}), ` +
    `applied to tomorrow's estimated open (today's live price). A range estimate, not a direction call. Not financial advice.`;

  let reliability: { text: string; warn: boolean } | null = null;
  if (bt) {
    const pct = (r: number) => `${Math.round(r * 100)}%`;
    const held = `held ${pct(bt.highRate)} highs · ${pct(bt.lowRate)} lows (last ${bt.highHits.length} days)`;
    const side = bt.side === 'both' ? 'both sides' : bt.side === 'high' ? 'highs' : 'lows';
    reliability =
      bt.verdict === 'calibrated'
        ? { text: held, warn: false }
        : { text: `${held} · ${bt.verdict === 'too-narrow' ? `too narrow on ${side}` : `too wide on ${side}`}`, warn: true };
  }

  return (
    <div className="estimate" title={how}>
      <span className="estimate-label">Tomorrow · {day} estimate</span>
      <span className="estimate-range">
        <span className="muted">High</span>{' '}
        <strong className="mono" style={{ color: GREEN }}>{d(b.up50)} ~ {d(b.up80)}</strong>
      </span>
      <span className="estimate-range">
        <span className="muted">Low</span>{' '}
        <strong className="mono" style={{ color: RED }}>{d(-b.down50)} ~ {d(-b.down80)}</strong>
      </span>
      {reliability && <span className={`estimate-note ${reliability.warn ? 'warn' : ''}`}>{reliability.text}</span>}
      <span className="sr-only">{how}</span>
    </div>
  );
}
