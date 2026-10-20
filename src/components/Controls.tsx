import type { ReactNode } from 'react';
import type { CoinId, GraphMode } from '../lib/types';
import { INTERVALS, type Interval } from '../lib/intervals';

export interface ControlsValue {
  coin: CoinId;
  mode: GraphMode;
}

const icon = (body: ReactNode) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>
);

const MODES: { id: GraphMode; label: string; icon: ReactNode }[] = [
  { id: 'candle', label: 'Candles', icon: icon(<><path d="M7 3v18M17 3v18" /><rect x="4.5" y="7" width="5" height="9" rx="1" /><rect x="14.5" y="5" width="5" height="8" rx="1" /></>) },
  { id: 'line', label: 'Line', icon: icon(<path d="M3 17l5-6 4 4 9-10" />) },
  { id: 'area', label: 'Area', icon: icon(<><path d="M3 17l5-6 4 4 9-10v16H3z" fill="currentColor" fillOpacity="0.25" stroke="none" /><path d="M3 17l5-6 4 4 9-10" /></>) },
];

/** Chart style as a compact icon switch; the name shows on hover and is read by screen readers. */
export function ModeSwitch({ value, onChange }: { value: GraphMode; onChange: (mode: GraphMode) => void }) {
  return (
    <div className="segmented mode-switch" role="group" aria-label="Chart style">
      {MODES.map((m) => (
        <button key={m.id} type="button" className="seg-btn" aria-pressed={value === m.id} aria-label={m.label} title={m.label} onClick={() => onChange(m.id)}>
          {m.icon}
        </button>
      ))}
    </div>
  );
}

/** Candle period (1m … 1D). Intraday periods change the chart only; positions, forecast and the market bar stay daily. */
export function IntervalSwitch({ value, onChange }: { value: Interval; onChange: (i: Interval) => void }) {
  return (
    <div className="segmented interval-switch" role="group" aria-label="Candle period">
      {INTERVALS.map((i) => (
        <button key={i.id} type="button" className="seg-btn" aria-pressed={value === i.id} title={i.id === '1d' ? 'Daily candles' : `${i.label} candles`} onClick={() => onChange(i.id)}>
          {i.label}
        </button>
      ))}
    </div>
  );
}
