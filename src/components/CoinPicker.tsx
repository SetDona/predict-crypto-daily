import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { PRESET_COINS, QUOTE, type CoinId } from '../lib/types';
import { normalizeCoin } from '../lib/recentCoins';
import { fetchFuturesSymbols, type FuturesSymbol } from '../api/binance';

interface Props {
  value: CoinId;
  recent: CoinId[];
  onSelect: (coin: CoinId) => void;
  onClearRecent: () => void;
  /** No visible "Coin" label and a borderless trigger, for use inside the market bar. */
  compact?: boolean;
}

type Option = { coin: CoinId; group: 'custom' | 'recent' | 'popular' | 'futures' };

/** How many "All futures" matches to list while typing (there are 700+ pairs). */
const MAX_FUTURES_MATCHES = 40;

/**
 * Searchable coin dropdown (ARIA combobox). Type to filter Recent, Popular and every Binance USDⓈ-M perpetual
 * (loaded from exchangeInfo the first time the list opens). If that list can't load, any typed symbol can still be
 * loaded with Enter; it is saved to "Recent" only after Binance confirms the pair exists.
 */
export function CoinPicker({ value, recent, onSelect, onClearRecent, compact }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  // Every tradable futures pair; null until loaded (or when loading failed, which falls back to "type and Enter").
  const [futures, setFutures] = useState<FuturesSymbol[] | null>(null);
  useEffect(() => {
    if (!open || futures) return;
    let alive = true;
    fetchFuturesSymbols().then((list) => alive && setFutures(list), () => {});
    return () => { alive = false; };
  }, [open, futures]);
  const kindOf = useMemo(() => new Map((futures ?? []).map((f) => [f.coin, f.kind])), [futures]);
  // The list is position: fixed under the trigger (so the market bar's overflow: hidden can't clip it). It's measured
  // when opening, before the first paint, and follows the trigger on scroll / resize (a phone keyboard opening
  // scrolls and resizes the page, so closing on those would shut the list the moment you tap it).
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  function measure() {
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) setPos({ top: Math.round(r.bottom + 6), left: Math.round(Math.max(8, Math.min(r.left, window.innerWidth - 308))) });
  }
  function openList() {
    measure();
    setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    const follow = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', follow, true); window.removeEventListener('resize', follow); };
  }, [open]);

  const typed = normalizeCoin(query);
  const needle = (typed ?? query.trim().toUpperCase()).replace(/[^A-Z0-9]/g, '');

  const options = useMemo<Option[]>(() => {
    const match = (c: CoinId) => !needle || c.includes(needle);
    const rec = recent.filter(match).map((coin): Option => ({ coin, group: 'recent' }));
    const pop = PRESET_COINS.filter(match).map((coin): Option => ({ coin, group: 'popular' }));
    const shown = new Set([...recent, ...PRESET_COINS]);
    const all: Option[] = needle && futures
      ? futures
          .filter((f) => !shown.has(f.coin) && f.coin.includes(needle))
          // Exact and prefix matches first: "XA" → XAU, XAG before PAXG.
          .sort((a, b) => rank(a.coin, needle) - rank(b.coin, needle) || a.coin.localeCompare(b.coin))
          .slice(0, MAX_FUTURES_MATCHES)
          .map((f): Option => ({ coin: f.coin, group: 'futures' }))
      : [];
    // Without the futures list, offer whatever was typed; with it, only symbols that exist are offered.
    const known = typed && (shown.has(typed) || (futures?.some((f) => f.coin === typed) ?? false));
    const custom: Option[] = typed && !known && !futures ? [{ coin: typed, group: 'custom' }] : [];
    return [...custom, ...rec, ...pop, ...all];
  }, [needle, typed, recent, futures]);

  // Start on the current coin when opening, on the first match while typing.
  useEffect(() => {
    if (!open) return;
    const i = query ? 0 : options.findIndex((o) => o.coin === value);
    setActive(Math.max(0, i));
  }, [open, query, options, value]);

  // Keep the keyboard-active option scrolled into view.
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  // Close when clicking anywhere outside.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function close(returnFocus = true) {
    setOpen(false);
    setQuery('');
    if (returnFocus) triggerRef.current?.focus();
  }

  function choose(coin: CoinId) {
    onSelect(coin);
    close();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const opt = options[active];
      if (opt) choose(opt.coin);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    }
  }

  const listId = `${id}-list`;
  const optId = (i: number) => `${id}-opt-${i}`;
  let lastGroup: Option['group'] | null = null;

  return (
    <div className={compact ? 'coin-picker compact' : 'field coin-picker'} ref={rootRef}>
      <span className={compact ? 'sr-only' : 'field-label'} id={`${id}-label`}>Coin</span>
      <button
        ref={triggerRef}
        type="button"
        className="picker-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-value`}
        onClick={() => (open ? close() : openList())}
      >
        <span id={`${id}-value`}><span className="mono strong">{value}</span> <span className="muted">/ {QUOTE}</span></span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="picker-pop" style={pos ? { position: 'fixed', top: pos.top, left: pos.left } : undefined}>
          <input
            className="picker-input"
            role="combobox"
            aria-label="Search coins or type a symbol"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={options[active] ? optId(active) : undefined}
            placeholder="Search futures, e.g. XAU or WIF"
            value={query}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <ul className="picker-list" id={listId} role="listbox" ref={listRef} aria-label="Coins">
            {options.map((o, i) => {
              const header =
                o.group !== lastGroup
                  ? { custom: 'Load from Binance', recent: 'Recent', popular: 'Popular', futures: 'All futures' }[o.group]
                  : null;
              lastGroup = o.group;
              return (
                <li key={`${o.group}-${o.coin}`} role="presentation">
                  {header && <div className="picker-group" role="presentation">{header}</div>}
                  <div
                    id={optId(i)}
                    role="option"
                    aria-selected={o.coin === value}
                    data-active={i === active}
                    className="picker-option"
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(o.coin)}
                  >
                    <span className="mono">{o.coin}<span className="muted"> / {QUOTE}</span></span>
                    {kindOf.get(o.coin) === 'tradfi' && <span className="picker-tag">TradFi</span>}
                    {o.group === 'custom' && <span className="muted small">Press Enter</span>}
                    {o.coin === value && o.group !== 'custom' && (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M5 12l5 5L20 7" />
                      </svg>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {options.length === 0 && (
            <div className="picker-hint">
              {futures && needle
                ? `No Binance USDⓈ-M perpetual matches “${needle}”.`
                : 'Symbols are 2–12 letters or digits, e.g. WIF or 1000SATS.'}
            </div>
          )}
          <div className="picker-foot">
            <span className="muted small">Coins you load are kept in Recent on this browser.</span>
            {recent.length > 0 && (
              <button type="button" className="picker-clear" onClick={() => { onClearRecent(); }}>
                Clear recent
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 0 = exact, 1 = starts with, 2 = contains (also covers "SHIB" → 1000SHIB). */
function rank(coin: string, needle: string): number {
  if (coin === needle) return 0;
  if (coin.startsWith(needle)) return 1;
  return 2;
}
