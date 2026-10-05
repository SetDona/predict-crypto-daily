import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { QUOTE } from '../lib/types';
import { fmtDiff, fmtLocalDateTime, fmtMoneyDiff, fmtPct, fmtPrice, fmtVol } from '../lib/format';
import { DAY_MS, formatDayUTC } from '../lib/dates';
import type { Forecast } from '../lib/forecast';
import { useExtremeTime } from '../hooks/useExtremeTime';
import { UP, DOWN, GREEN, RED, alpha } from '../lib/colors';

interface Tile {
  label: string;
  value: string;
  color?: string;
  /** Highlighted difference shown as the headline, e.g. +$91.32. */
  diff?: { text: string; color: string; label: string };
  /** When the value was first reached. */
  when?: { time: number | null; loading: boolean };
  /** Tomorrow's estimated range for this side. */
  est?: 'high' | 'low';
}

/**
 * Figures for the ACTIVE day (the day selected on the chart): today by default in the current month,
 * day 1 when you open another month. High / Low are measured from that day's open: high − open and low − open.
 */
export function Summary({ coin, day, forecast, picker }: {
  coin: CoinId;
  day: Candle | null;
  forecast: Forecast | null;
  /** The coin picker, shown where the coin name was. */
  picker: ReactNode;
}) {
  const symbol = `${coin}${QUOTE}`;
  const change = day ? (day.close - day.open) / day.open : 0;
  const up = change >= 0;

  // Flash the price briefly when a live tick changes it (same day, same coin only).
  const prev = useRef<{ key: string; price: number } | null>(null);
  const [flash, setFlash] = useState<{ dir: 'up' | 'down'; n: number } | null>(null);
  const key = day ? `${coin}-${day.openTime}` : '';
  const price = day ? day.close : NaN;
  useEffect(() => {
    const p = prev.current;
    if (p && p.key === key && day?.live && price !== p.price) {
      setFlash((f) => ({ dir: price > p.price ? 'up' : 'down', n: (f?.n ?? 0) + 1 }));
    }
    prev.current = { key, price };
  }, [key, price, day?.live]);

  const highWhen = useExtremeTime(symbol, day?.openTime ?? null, 'high', day?.high ?? null, !!day?.live);
  const lowWhen = useExtremeTime(symbol, day?.openTime ?? null, 'low', day?.low ?? null, !!day?.live);

  const tiles: Tile[] = day
    ? [
        { label: 'Open', value: fmtPrice(day.open) },
        {
          label: 'High',
          value: fmtPrice(day.high),
          diff: { text: fmtMoneyDiff(day.high - day.open, day.open), color: GREEN, label: 'above the open price' },
          when: highWhen,
          est: 'high',
        },
        {
          label: 'Low',
          value: fmtPrice(day.low),
          diff: { text: fmtMoneyDiff(day.low - day.open, day.open), color: RED, label: 'below the open price' },
          when: lowWhen,
          est: 'low',
        },
        { label: `Volume (${coin})`, value: fmtVol(day.volume) },
      ]
    : ['Open', 'High', 'Low', `Volume (${coin})`].map((label) => ({
        label, value: '—', color: '#6E7681', est: label === 'High' ? 'high' as const : label === 'Low' ? 'low' as const : undefined,
      }));

  // One market bar (like an exchange ticker): coin picker + price | open | high | low | volume. Each cell has a fixed
  // number of lines, so its height never changes while you hover the chart below.
  return (
    <section className="card summary-bar" aria-label="Market: coin and selected day">
      <div className="sb-cell sb-hero">
        <div className="sb-label">
          {picker}
          {day && <span className="sb-day ellipsis" title={formatDayUTC(day.year, day.month, day.day)}>{formatDayUTC(day.year, day.month, day.day, false)}</span>}
          {day?.live && (
            <span className="sb-live" title="Latest price · today’s candle still forming">
              <span className="live-dot" aria-hidden="true" />live
            </span>
          )}
        </div>
        {day ? (
          <div className="hero-row">
            <div key={flash?.n ?? 0} className={`hero-price mono ${flash ? `flash-${flash.dir}` : ''}`}>{fmtPrice(day.close)}</div>
            <div className="chip mono" style={{ color: up ? UP : DOWN, background: alpha(up ? UP : DOWN, 0.14) }}>{fmtPct(change)}</div>
            <span className="sr-only">{day.live ? 'Latest price, today’s candle still forming' : 'Close price, change vs. the day’s open'}</span>
          </div>
        ) : (
          <div className="hero-price mono dim">—</div>
        )}
      </div>
      {tiles.map((t) => (
        <div key={t.label} className={`sb-cell${t.est ? ' sb-wide' : ''}`}>
          <div className="sb-label">
            <span>{t.label}</span>
            {t.when && (
              <span className="sb-when" title={t.when.time ? `First reached ${new Date(t.when.time).toString()}` : undefined}>
                {t.when.time
                  ? <><span className="sr-only">reached </span>{fmtLocalDateTime(t.when.time)}</>
                  : t.when.loading
                    ? <span className="skel" style={{ width: 80, height: 10 }} aria-label="Finding the time" />
                    : 'time n/a'}
              </span>
            )}
          </div>
          {t.diff ? (
            // The difference from the open is the headline; the price itself is secondary.
            <div className="sb-row">
              <span className="sb-diff mono" style={{ color: t.diff.color, background: alpha(t.diff.color, 0.14) }}>
                {t.diff.text}<span className="sr-only"> {t.diff.label}, at</span>
              </span>
              <span className="sb-sub mono">{t.value}</span>
            </div>
          ) : (
            <div className="sb-value mono" style={t.color ? { color: t.color } : undefined}>{t.value}</div>
          )}
          {t.est && <TomorrowEstimate forecast={forecast} side={t.est} />}
        </div>
      ))}
    </section>
  );
}

/**
 * Tomorrow's estimated range for one side, at the bottom of the High / Low tiles: typical (median) ~ stretch (80th
 * percentile) of the last 30 completed days, from tomorrow's estimated open (today's live price). It's always about
 * tomorrow, whichever day is active on the chart, so it carries its own date. The backtest note stays visible:
 * a number without a track record invites more trust than it has earned.
 */
function TomorrowEstimate({ forecast, side }: { forecast: Forecast | null; side: 'high' | 'low' }) {
  if (!forecast) {
    return (
      <div className="sb-est" aria-hidden="true">
        <span className="skel" style={{ width: 130, height: 10 }} />
      </div>
    );
  }
  if (!forecast.ok) {
    return (
      <div className="sb-est" title={forecast.reason}>
        <span className="sb-est-label">Tomorrow est.</span>
        <span className="muted">unavailable</span>
      </div>
    );
  }
  const { estOpen, bands: b, after, backtest: bt } = forecast;
  const next = new Date(after.openTime + DAY_MS);
  const day = formatDayUTC(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), false);
  const d = (frac: number) => fmtDiff(estOpen * frac, estOpen);
  const range = side === 'high' ? `${d(b.up50)} ~ ${d(b.up80)}` : `${d(-b.down50)} ~ ${d(-b.down80)}`;
  const rate = bt ? (side === 'high' ? bt.highRate : bt.lowRate) : null;
  const off = !!bt && bt.verdict !== 'calibrated' && (bt.side === 'both' || bt.side === side);
  const from = forecast.windowFrom;
  const to = forecast.windowTo;
  const how =
    `Tomorrow (${day}): typical ~ stretch = median and 80th percentile of ${side === 'high' ? 'high − open' : 'open − low'} over the last ${forecast.daysUsed} ` +
    `completed days (${formatDayUTC(from.year, from.month, from.day, false)} – ${formatDayUTC(to.year, to.month, to.day, false)}), from tomorrow's estimated open ${estOpen.toLocaleString('en-US')} (today's live price).` +
    (bt ? ` Backtest: the stretch held on ${Math.round(rate! * 100)}% of the last ${bt.highHits.length} days (target ≈80%)${off ? `, ${bt.verdict === 'too-narrow' ? 'too narrow' : 'too wide'}` : ''}.` : '') +
    ' A range estimate, not a direction call. Not financial advice.';
  return (
    <div className="sb-est" title={how}>
      <span className="sb-est-label">{day} est.</span>
      <span className="sb-est-range mono" style={{ color: side === 'high' ? GREEN : RED }}>{range}</span>
      {rate != null && (
        // "too wide / too narrow" is in the hover (and coloured orange) to keep this to one line.
        <span className={`sb-est-note${off ? ' warn' : ''}`}>held {Math.round(rate * 100)}%</span>
      )}
      <span className="sr-only">{how}</span>
    </div>
  );
}
