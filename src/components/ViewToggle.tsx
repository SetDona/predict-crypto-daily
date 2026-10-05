import type { PositionsView } from './Positions';

/** List / Grid switch for positions. */
export function ViewToggle({ view, onChange }: { view: PositionsView; onChange: (v: PositionsView) => void }) {
  return (
    <div className="segmented view-toggle" role="group" aria-label="View">
      {(['list', 'grid'] as const).map((v) => (
        <button key={v} type="button" className="seg-btn" aria-pressed={view === v} onClick={() => onChange(v)}>
          {v === 'list'
            ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>}
          <span>{v === 'list' ? 'List' : 'Grid'}</span>
        </button>
      ))}
    </div>
  );
}
