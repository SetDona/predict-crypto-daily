import type { Forecast } from '../lib/forecast';
import { formatDayUTC, DAY_MS } from '../lib/dates';
import { fmtDiff, fmtPct, fmtPrice } from '../lib/format';
import { UP, DOWN, alpha } from '../lib/colors';

const SIDE = { high: 'Highs', low: 'Lows', both: 'Highs and lows' } as const;

function verdictOf(bt: NonNullable<Extract<Forecast, { ok: true }>['backtest']>): { text: string; cls: string } {
  if (bt.verdict === 'calibrated') return { text: 'Calibrated: both sides near the 80% target', cls: 'verdict-ok' };
  const who = SIDE[bt.side ?? 'both'];
  return bt.verdict === 'too-narrow'
    ? { text: `Too narrow: ${who.toLowerCase()} go beyond stretch too often`, cls: 'verdict-warn' }
    : { text: `Too wide: ${who.toLowerCase()} range is overly cautious`, cls: 'verdict-wide' };
}

function nextDayLabel(openTime: number): string {
  const d = new Date(openTime + DAY_MS);
  return formatDayUTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function ForecastPanel({ forecast }: { forecast: Forecast | null }) {
  const after = forecast?.after ?? null;
  const title = after ? `${after.live ? 'Tomorrow' : 'Next day'} · ${nextDayLabel(after.openTime)}` : 'Next-day range';

  return (
    <section className="card forecast" aria-label="Next-day range estimate">
      <div className="forecast-main">
        <div className="forecast-head">
          <div className="field-label">Next-day range estimate</div>
          <h2 className="forecast-title ellipsis">{title}</h2>
          <div className="muted small ellipsis">
            {forecast?.ok
              ? forecast.after.live
                ? `Estimated open ${fmtPrice(forecast.estOpen)} (latest price; today’s candle is still forming)`
                : `As estimated after the ${formatDayUTC(forecast.after.year, forecast.after.month, forecast.after.day, false)} close · open ${fmtPrice(forecast.estOpen)} · from ${forecast.daysUsed} days`
              : ' '}
          </div>
        </div>
        {forecast?.ok ? <ForecastBody f={forecast} /> : <div className="forecast-empty">{forecast ? forecast.reason : 'Loading…'}</div>}
      </div>
      <Reliability f={forecast} />
    </section>
  );
}

function ForecastBody({ f }: { f: Extract<Forecast, { ok: true }> }) {
  const { estOpen, bands: b, actual } = f;
  const scale = Math.max(b.up80, b.down80, actual?.up ?? 0, actual?.down ?? 0) * 1.15 || 1;
  const pos = (p: number) => 50 + (p / scale) * 50;
  const d = (frac: number) => fmtDiff(estOpen * frac, estOpen);

  const segs = [
    { left: pos(-b.down80), right: pos(-b.down50), bg: alpha(DOWN, 0.2) },
    { left: pos(-b.down50), right: 50, bg: alpha(DOWN, 0.5) },
    { left: 50, right: pos(b.up50), bg: alpha(UP, 0.5) },
    { left: pos(b.up50), right: pos(b.up80), bg: alpha(UP, 0.2) },
  ];
  const ticks = [
    { at: pos(-b.down80), text: d(-b.down80), color: DOWN },
    { at: pos(-b.down50), text: d(-b.down50), color: DOWN },
    { at: pos(b.up50), text: d(b.up50), color: UP },
    { at: pos(b.up80), text: d(b.up80), color: UP },
  ];
  const rows = [
    { name: 'Stretch high (P80)', frac: b.up80, color: UP },
    { name: 'Typical high (P50)', frac: b.up50, color: UP },
    { name: 'Estimated open', frac: 0, color: '#E6EDF3', strong: true },
    { name: 'Typical low (P50)', frac: -b.down50, color: DOWN },
    { name: 'Stretch low (P80)', frac: -b.down80, color: DOWN },
  ];

  return (
    <>
      <div className="range-bar" aria-hidden="true">
        <div className="range-track" />
        {segs.map((s, i) => (
          <div key={i} className="range-seg" style={{ left: `${s.left}%`, width: `${s.right - s.left}%`, background: s.bg }} />
        ))}
        <div className="range-open" />
        <div className="range-open-label">Open</div>
        {ticks.map((t, i) => (
          <div key={i}>
            <div className="range-tick" style={{ left: `${t.at}%`, background: t.color }} />
            <div className="range-tick-label mono" style={{ left: `${t.at}%`, color: t.color }}>{t.text}</div>
          </div>
        ))}
        {actual && (
          <>
            {[{ at: pos(actual.up), text: 'Actual H' }, { at: pos(-actual.down), text: 'Actual L' }].map((m) => (
              <div key={m.text}>
                <div className="range-actual" style={{ left: `${m.at}%` }} />
                <div className="range-actual-label mono" style={{ left: `${m.at}%`, transform: m.at > 82 ? 'translateX(calc(-100% - 4px))' : 'translateX(4px)' }}>{m.text}</div>
              </div>
            ))}
          </>
        )}
      </div>

      <table className="range-table">
        <caption className="sr-only">Estimated next-day range</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className={r.strong ? 'strong' : undefined}>
              <th scope="row">{r.name}</th>
              <td className="mono">{fmtPrice(estOpen * (1 + r.frac))}</td>
              <td className="mono diff" style={{ color: r.color }}>{r.frac === 0 ? '0' : d(r.frac)}</td>
              <td className="mono muted">{fmtPct(r.frac)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="actual-row">
        {actual ? (
          <>
            <span className="muted">
              Actual{actual.candle.live ? ' so far' : ''} ({formatDayUTC(actual.candle.year, actual.candle.month, actual.candle.day, false)}):
            </span>
            <ActualChip label="High" text={d(actual.up)} inside={actual.up <= b.up80} />
            <ActualChip label="Low" text={d(-actual.down)} inside={actual.down <= b.down80} />
          </>
        ) : (
          <span className="muted">Actual: not known yet. This day hasn’t happened.</span>
        )}
      </div>
    </>
  );
}

function ActualChip({ label, text, inside }: { label: string; text: string; inside: boolean }) {
  return <span className={`actual-chip mono ${inside ? 'inside' : 'beyond'}`}>{label} {text} · {inside ? 'inside' : 'beyond stretch'}</span>;
}

function Reliability({ f }: { f: Forecast | null }) {
  const bt = f?.ok ? f.backtest : null;
  return (
    <div className="forecast-side">
      <div className="field-label">How reliable is this?</div>
      {bt ? (
        <>
          <HitRow label="Highs stayed under stretch high" hits={bt.highHits} />
          <HitRow label="Lows stayed above stretch low" hits={bt.lowHits} />
          <div className="hit-legend muted">
            <span><i className="cell hit" /> Stayed inside stretch</span>
            <span><i className="cell miss" /> Went beyond</span>
          </div>
          <div className={`verdict ${verdictOf(bt).cls}`}>{verdictOf(bt).text}</div>
        </>
      ) : (
        <div className="muted small">Not enough history to backtest yet.</div>
      )}
      <p className="method muted">
        Method: median (typical) and 80th percentile (stretch) of High − open and open − Low over the last 30 completed days,
        applied to the next open. Target: about 80% of days inside stretch. Shows how far the price may move, not which way.
        Not financial advice.
      </p>
      <p className="muted small">Hover a day on the chart to see the forecast for the day after it, next to what actually happened.</p>
    </div>
  );
}

function HitRow({ label, hits }: { label: string; hits: boolean[] }) {
  const k = hits.filter(Boolean).length;
  return (
    <div className="hit-row">
      <div className="hit-head">
        <span>{label}</span>
        <span className="mono strong">{k} / {hits.length} · {Math.round((k / hits.length) * 100)}%</span>
      </div>
      <div className="cells" role="img" aria-label={`${k} of ${hits.length} days inside the stretch band`}>
        {hits.map((h, i) => <i key={i} className={`cell ${h ? 'hit' : 'miss'}`} />)}
      </div>
    </div>
  );
}
