/**
 * Loading placeholders shaped like the real panels, so nothing jumps when data arrives.
 * They fade in after a short delay (CSS) so fast loads (cached months) don't flash.
 */
function Bar({ w, h = 14, className = '' }: { w: number | string; h?: number; className?: string }) {
  return <span className={`skel ${className}`} style={{ width: typeof w === 'number' ? `${w}px` : w, height: h }} />;
}

export function SummarySkeleton() {
  return (
    <section className="summary skel-fade" aria-hidden="true">
      <div className="card hero">
        <Bar w={170} h={14} />
        <Bar w={210} h={34} />
        <Bar w={190} h={12} />
      </div>
      <div className="tiles">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="card tile">
            <Bar w={90} h={11} />
            <Bar w={110} h={20} />
          </div>
        ))}
      </div>
    </section>
  );
}

export function ForecastSkeleton() {
  return (
    <section className="card forecast skel-fade" aria-hidden="true">
      <div className="forecast-main">
        <div className="forecast-head">
          <Bar w={170} h={11} />
          <Bar w={260} h={20} />
          <Bar w={320} h={12} />
        </div>
        <Bar w="100%" h={22} className="skel-range" />
        <div className="skel-rows">
          {Array.from({ length: 5 }, (_, i) => <Bar key={i} w="100%" h={14} />)}
        </div>
        <Bar w="100%" h={40} />
      </div>
      <div className="forecast-side">
        <Bar w={150} h={11} />
        {[0, 1].map((i) => (
          <div key={i} className="skel-col">
            <Bar w="80%" h={13} />
            <div className="cells">{Array.from({ length: 30 }, (_, j) => <span key={j} className="skel cell" />)}</div>
          </div>
        ))}
        <Bar w={220} h={26} />
        <Bar w="100%" h={60} />
      </div>
    </section>
  );
}

export function ChartSkeleton({ label }: { label: string }) {
  // Deterministic "candle" heights so the placeholder looks like a chart without suggesting real data.
  const bars = Array.from({ length: 30 }, (_, i) => 30 + ((i * 37) % 45));
  return (
    <section className="card chart skel-fade" aria-busy="true" aria-label={label}>
      <div className="chart-head">
        <div className="inspector"><Bar w={520} h={14} /></div>
        <Bar w={260} h={12} />
      </div>
      <div className="skel-plot">
        {bars.map((h, i) => (
          <span key={i} className="skel-candle" style={{ height: `${h}%`, marginTop: `${(i * 13) % 25}%` }} />
        ))}
      </div>
      <div className="skel-vol">
        {bars.map((h, i) => <span key={i} className="skel" style={{ height: `${h}%` }} />)}
      </div>
      <span className="sr-only" role="status">{label}</span>
    </section>
  );
}
