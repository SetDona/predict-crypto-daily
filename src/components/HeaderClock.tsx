import { memo } from 'react';
import { useClock } from '../hooks/useClock';
import { dateFormat, localZoneLabel } from '../lib/format';

const DAY = 86_400_000;
const two = (n: number) => String(n).padStart(2, '0');

/**
 * Your local time next to Binance time (UTC, synced with Binance's server clock), and how long until the UTC day
 * closes: that's when daily candles close and open positions settle.
 */
// memo: it has its own 1-second tick, so it doesn't need to re-render with the rest of the page.
export const HeaderClock = memo(function HeaderClock() {
  const { now, offset } = useClock();
  const binance = now + (offset ?? 0);
  const local = new Date(now);
  const utc = new Date(binance);
  const left = DAY - (binance % DAY);
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  const synced = offset != null;
  return (
    <div className="clock" role="group" aria-label="Clocks">
      <div className="clock-item">
        <span className="clock-label">Local · {localZoneLabel(now)}</span>
        <span className="clock-time mono">
          {dateFormat({ hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(local)}
        </span>
      </div>
      <div className="clock-item" title={synced ? `Synced with Binance’s server clock (this device is ${Math.abs(offset!) < 1000 ? 'within a second' : `${(Math.abs(offset!) / 1000).toFixed(1)} s ${offset! > 0 ? 'behind' : 'ahead'}`})` : 'Not synced with Binance yet: showing this device’s clock in UTC'}>
        <span className="clock-label">Binance · UTC{synced ? '' : ' *'}</span>
        <span className="clock-time mono">
          {dateFormat({ hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }).format(utc)}
        </span>
      </div>
      <div className="clock-item">
        <span className="clock-label">Day closes in</span>
        <span className="clock-time mono">{h}h {two(m)}m {two(s)}s</span>
      </div>
    </div>
  );
});
