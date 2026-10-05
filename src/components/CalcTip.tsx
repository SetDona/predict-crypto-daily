import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface CalcLine {
  /** '×', '+', '=' or nothing for the first line. */
  op?: string;
  label: string;
  value: string;
  /** Result lines are bold and get a rule above them. */
  result?: boolean;
  /** Extra space above: starts a new block. */
  space?: boolean;
}

const GAP = 6;
const MARGIN = 8;

/**
 * Shows how a number was calculated, line by line, on hover, keyboard focus or tap. The box is placed with
 * `position: fixed` in a portal, so the table's horizontal scroll container can't clip it.
 */
type Live<T> = T | (() => T);

/**
 * Pass functions for `title`, `lines` or `note` to make them live: while the box is open they're re-read every
 * second (used for countdowns).
 */
export function CalcTip({ title, lines, note, children }: { title: Live<string>; lines: Live<CalcLine[]>; note?: Live<string | undefined>; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Below the cell, right-aligned to it; above it when there's no room below; always inside the window.
  // Re-measured after every render while open (live prices change the contents), before the browser paints.
  useLayoutEffect(() => {
    if (!open || !trigger.current || !box.current) return;
    const r = trigger.current.getBoundingClientRect();
    const { width, height } = box.current.getBoundingClientRect();
    const left = Math.round(Math.min(Math.max(MARGIN, r.right - width), window.innerWidth - width - MARGIN));
    const below = r.bottom + GAP;
    const top = Math.round(below + height > window.innerHeight - MARGIN ? Math.max(MARGIN, r.top - GAP - height) : below);
    if (!pos || pos.left !== left || pos.top !== top) setPos({ left, top });
  });

  useEffect(() => {
    if (!open) return;
    const hide = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Tick once a second while open, for live contents.
  const live = typeof title === 'function' || typeof lines === 'function' || typeof note === 'function';
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!open || !live) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [open, live]);
  const titleNow = typeof title === 'function' ? title() : title;
  const linesNow = typeof lines === 'function' ? lines() : lines;
  const noteNow = typeof note === 'function' ? note() : note;

  const show = () => setOpen(true);
  return (
    <>
      <span ref={trigger} className="calc-trigger" tabIndex={0} aria-describedby={open ? id : undefined}
        onMouseEnter={show} onMouseLeave={() => setOpen(false)} onFocus={show} onBlur={() => setOpen(false)}
        onClick={() => (open ? setOpen(false) : show())}>
        {children}
      </span>
      {open && createPortal(
        <div ref={box} id={id} role="tooltip" className="calc-tip"
          style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0, visibility: 'hidden' }}>
          <div className="calc-title">{titleNow}</div>
          <div className="calc-grid">
            {linesNow.map((l, i) => (
              <div key={i} className={`calc-row${l.result ? ' result' : ''}${l.space ? ' space' : ''}`}>
                <span className="calc-op">{l.op ?? ''}</span>
                <span className="calc-label">{l.label}</span>
                <span className="calc-value mono">{l.value}</span>
              </div>
            ))}
          </div>
          {noteNow && <div className="calc-note">{noteNow}</div>}
        </div>,
        document.body,
      )}
    </>
  );
}
