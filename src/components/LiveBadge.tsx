import { useEffect, useState } from 'react';
import type { LiveState } from '../hooks/useLiveKline';

/** Connection status for the live stream. Says plainly when prices are NOT live. */
export function LiveBadge({ live, paused, onToggle, available, waiting }: {
  live: LiveState;
  paused: boolean;
  onToggle: () => void;
  /** False when viewing a past month (nothing to stream). */
  available: boolean;
  /** True while the month's data is still loading (the stream starts after it). */
  waiting: boolean;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  if (!available) {
    return <div className="live-badge is-off" title="Past months are final, so there is nothing to stream.">Past month · not live</div>;
  }

  const ago = live.lastUpdate ? Math.max(0, Math.round((Date.now() - live.lastUpdate) / 1000)) : null;
  let cls = 'is-off';
  let text = 'Live paused';
  if (!paused) {
    switch (live.status) {
      case 'live':
        cls = 'is-live';
        text = ago == null ? 'Live' : `Live · updated ${ago}s ago`;
        break;
      case 'connecting':
        cls = 'is-wait';
        text = 'Connecting…';
        break;
      case 'reconnecting':
        cls = 'is-wait';
        text = `Reconnecting… (try ${live.attempt})`;
        break;
      case 'offline':
        cls = 'is-down';
        text = 'Offline · showing last data';
        break;
      default:
        if (waiting) {
          cls = 'is-wait';
          text = 'Connecting…';
        } else {
          text = 'Not live';
        }
    }
  }

  return (
    <div className="live-wrap">
      <div className={`live-badge ${cls}`} role="status" aria-live="polite">
        <span className="live-dot" aria-hidden="true" />
        {text}
      </div>
      <button type="button" className="live-toggle" onClick={onToggle} aria-pressed={!paused}>
        {paused ? 'Resume live' : 'Pause'}
      </button>
    </div>
  );
}
