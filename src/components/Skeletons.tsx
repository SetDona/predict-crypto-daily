/**
 * Loading placeholders shaped like the real panels, so nothing jumps when data arrives.
 * They fade in after a short delay (CSS) so fast loads (cached months) don't flash.
 */
function Bar({ w, h = 14, className = '' }: { w: number | string; h?: number; className?: string }) {
  return <span className={`skel ${className}`} style={{ width: typeof w === 'number' ? `${w}px` : w, height: h }} />;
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
