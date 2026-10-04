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
export function CalcTip({ title, lines, note, children }: { title: string; lines: CalcLine[]; note?: string; children: ReactNode }) {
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
          <div className="calc-title">{title}</div>
          <div className="calc-grid">
            {lines.map((l, i) => (
              <div key={i} className={`calc-row${l.result ? ' result' : ''}${l.space ? ' space' : ''}`}>
                <span className="calc-op">{l.op ?? ''}</span>
                <span className="calc-label">{l.label}</span>
                <span className="calc-value mono">{l.value}</span>
              </div>
            ))}
          </div>
          {note && <div className="calc-note">{note}</div>}
        </div>,
        document.body,
      )}
    </>
  );
}
