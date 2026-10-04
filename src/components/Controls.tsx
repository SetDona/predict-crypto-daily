import type { CoinId, GraphMode, LabelMode } from '../lib/types';
import { MONTH_NAMES, isFutureMonth, todayUTC } from '../lib/dates';
import { Segmented } from './Segmented';
import { CoinPicker } from './CoinPicker';

const FIRST_YEAR = 2019;

export interface ControlsValue {
  coin: CoinId;
  year: number;
  month: number;
  mode: GraphMode;
  labels: LabelMode;
  showVol: boolean;
}

export function Controls({ value, onChange, recentCoins, onClearRecent }: {
  value: ControlsValue;
  onChange: (patch: Partial<ControlsValue>) => void;
  recentCoins: CoinId[];
  onClearRecent: () => void;
}) {
  const thisYear = todayUTC().year;
  const years = Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i);

  return (
    <section className="card controls" aria-label="Filters">
      <CoinPicker value={value.coin} recent={recentCoins} onSelect={(coin) => onChange({ coin })} onClearRecent={onClearRecent} />

      <div className="period">
        <div className="field">
          <label className="field-label" htmlFor="month-select">Month</label>
          <select id="month-select" className="select" value={value.month} onChange={(e) => onChange({ month: Number(e.target.value) })}>
            {MONTH_NAMES.map((name, i) => (
              <option key={name} value={i + 1} disabled={isFutureMonth(value.year, i + 1)}>{name}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="year-select">Year</label>
          <select
            id="year-select"
            className="select select-year"
            value={value.year}
            onChange={(e) => {
              const year = Number(e.target.value);
              const t = todayUTC();
              // Clamp to the current month if the chosen year would make the month a future one.
              onChange({ year, month: year === t.year && value.month > t.month ? t.month : value.month });
            }}
          >
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      <Segmented<GraphMode>
        label="Graph mode"
        value={value.mode}
        onChange={(mode) => onChange({ mode })}
        options={[{ id: 'candle', label: 'Candles' }, { id: 'line', label: 'Line' }, { id: 'area', label: 'Area' }]}
      />

      <Segmented<LabelMode>
        label="High / Low labels"
        value={value.labels}
        onChange={(labels) => onChange({ labels })}
        options={[{ id: 'all', label: 'All days' }, { id: 'moves', label: 'Biggest moves' }, { id: 'hover', label: 'Hover only' }]}
      />

      <label className="check" htmlFor="vol-toggle">
        <input id="vol-toggle" type="checkbox" checked={value.showVol} onChange={(e) => onChange({ showVol: e.target.checked })} />
        Show volume
      </label>
    </section>
  );
}
