import { useEffect, useRef, useState } from 'react';
import type { Candle, CoinId } from '../lib/types';
import { QUOTE } from '../lib/types';
import { fmtLocalDateTime, fmtMoneyDiff, fmtPct, fmtPrice, fmtVol } from '../lib/format';
import { formatDayUTC } from '../lib/dates';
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
}

/**
 * Figures for the ACTIVE day (the day selected on the chart): today by default in the current month,
 * day 1 when you open another month. High / Low are measured from that day's open: high − open and low − open.
 */
export function Summary({ coin, day }: { coin: CoinId; day: Candle | null }) {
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
        { label: 'Open Price', value: fmtPrice(day.open) },
        {
          label: 'High Price',
          value: fmtPrice(day.high),
          diff: { text: fmtMoneyDiff(day.high - day.open, day.open), color: GREEN, label: 'above the open price' },
          when: highWhen,
        },
        {
          label: 'Low Price',
          value: fmtPrice(day.low),
          diff: { text: fmtMoneyDiff(day.low - day.open, day.open), color: RED, label: 'below the open price' },
          when: lowWhen,
        },
        { label: `Volume (${coin})`, value: fmtVol(day.volume) },
      ]
    : ['Open Price', 'High Price', 'Low Price', `Volume (${coin})`].map((label) => ({ label, value: '—', color: '#6E7681' }));

  return (
    <section className="summary" aria-label="Selected day summary">
      <div className="card hero">
        <div className="muted hero-label ellipsis">
          <strong className="strong">{coin}</strong> / USDT{day ? ` · ${formatDayUTC(day.year, day.month, day.day)}` : ''}
        </div>
        {day ? (
          <>
            <div className="hero-row">
              <div key={flash?.n ?? 0} className={`hero-price mono ${flash ? `flash-${flash.dir}` : ''}`}>{fmtPrice(day.close)}</div>
              <div className="chip mono" style={{ color: up ? UP : DOWN, background: alpha(up ? UP : DOWN, 0.14) }}>{fmtPct(change)}</div>
            </div>
            <div className="muted small hero-caption">
              {day.live ? 'Latest price · today’s candle still forming' : 'Close price · change vs. the day’s open'}
            </div>
          </>
        ) : (
          <div className="hero-price mono dim">—</div>
        )}
      </div>
      <div className="tiles">
        {tiles.map((t) => (
          <div key={t.label} className="card tile">
            <div className="field-label">{t.label}</div>
            {t.diff ? (
              // The difference from the open is the headline; the price itself is secondary.
              <>
                <div className="tile-diff-main mono" style={{ color: t.diff.color, background: alpha(t.diff.color, 0.14) }}>
                  {t.diff.text}<span className="sr-only"> {t.diff.label}, at</span>
                </div>
                <div className="tile-sub mono">{t.value}</div>
                {t.when && (
                  <div className="tile-when" title={t.when.time ? `First reached ${new Date(t.when.time).toString()}` : undefined}>
                    {t.when.time
                      ? <><span className="sr-only">reached </span>{fmtLocalDateTime(t.when.time)}</>
                      : t.when.loading
                        ? <span className="skel tile-when-skel" aria-label="Finding the time" />
                        : 'time unavailable'}
                  </div>
                )}
              </>
            ) : (
              <div className="tile-value mono" style={t.color ? { color: t.color } : undefined}>{t.value}</div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
