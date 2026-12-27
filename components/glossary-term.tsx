'use client';

import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { getGlossaryEntry } from '@/lib/glossary';
import { Icon } from '@/components/icon';

const POPOVER_STYLE: CSSProperties = {
  position: 'absolute',
  zIndex: 50,
  top: '100%',
  left: 0,
  marginTop: '0.25rem',
  width: '19rem',
  maxWidth: 'calc(100vw - 1rem)',
  background: '#fff',
  border: '1px solid #c9c9c9',
  borderRadius: '6px',
  boxShadow: '0 4px 14px rgba(0,0,0,0.15)',
  padding: '0.75rem',
  fontSize: '0.8rem',
  lineHeight: 1.45,
  color: '#1b1b1b',
  textAlign: 'left',
  fontWeight: 400,
};

/** gap kept between an open popover and the edge of the viewport (or of the scrolling wrapper that clips it) */
const EDGE_MARGIN = 8;

/**
 * The popover is `position:absolute; left:0` of its trigger's wrapper, so its right edge is the trigger's left + its width: a trigger that sits
 * far to the right (the REI badge at the end of a page title, a right-aligned table header) pushed it past the viewport and the page scrolled
 * sideways. After it opens (and whenever its content changes) measure it and move it back inside the viewport and inside the nearest
 * scrolling wrapper. A trigger that already fits is left exactly where it was (left 0).
 */
function keepInside(pop: HTMLElement) {
  pop.style.left = '0px';
  const box = pop.getBoundingClientRect();
  let min = EDGE_MARGIN;
  let max = document.documentElement.clientWidth - EDGE_MARGIN;
  for (let el: HTMLElement | null = pop.parentElement; el && el !== document.body; el = el.parentElement) {
    const ox = getComputedStyle(el).overflowX;
    if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') {
      const r = el.getBoundingClientRect();
      min = Math.max(min, r.left + EDGE_MARGIN);
      max = Math.min(max, r.right - EDGE_MARGIN);
      break;
    }
  }
  let shift = 0;
  if (box.right > max) shift = max - box.right;
  if (box.left + shift < min) shift = min - box.left; // too wide for the room: the left edge wins so the start of the text is readable
  if (shift !== 0) pop.style.left = `${shift}px`;
}

function PopoverBody({ activeKey, onSelect }: { activeKey: string; onSelect: (key: string) => void }) {
  const entry = getGlossaryEntry(activeKey);
  const popRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (popRef.current) keepInside(popRef.current);
  }, [activeKey]);
  if (!entry) return null;
  return (
    <div ref={popRef} style={POPOVER_STYLE} role="dialog" aria-label={`Definition: ${entry.term}`}>
      <div style={{ fontWeight: 700, marginBottom: '0.35rem' }}>{entry.term}</div>
      <div>{entry.definition}</div>
      {entry.related && entry.related.length > 0 && (
        <div style={{ marginTop: '0.5rem', display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
          {entry.related.map((relKey) => {
            const rel = getGlossaryEntry(relKey);
            if (!rel) return null;
            return (
              <button
                key={relKey}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(relKey);
                }}
                style={{
                  font: 'inherit',
                  fontSize: '0.72rem',
                  border: '1px solid #c9c9c9',
                  borderRadius: '999px',
                  padding: '0.1rem 0.55rem',
                  background: '#f4f4f4',
                  cursor: 'pointer',
                }}
              >
                {rel.term}
              </button>
            );
          })}
        </div>
      )}
      <a
        href="/help#glossary"
        style={{ display: 'inline-flex', alignItems: 'center', minHeight: '44px', padding: '0 0.5rem', marginLeft: '-0.5rem', marginTop: '0.25rem', fontSize: '0.75rem' }}
      >
        Full glossary →
      </a>
    </div>
  );
}

/** Wraps inline text (an abbreviation, a column header, a label) in a click/keyboard-
 *  accessible popover showing its definition. Not hover-only: works on touch devices. */
export function GlossaryTerm({
  glossaryKey,
  children,
  style,
}: {
  glossaryKey: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState(glossaryKey);
  const entry = getGlossaryEntry(glossaryKey);
  if (!entry) return <>{children}</>;

  return (
    <span style={{ position: 'relative', display: 'inline-block', ...style }}>
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setActiveKey(glossaryKey);
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') setOpen(false);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
        style={{
          font: 'inherit',
          color: 'inherit',
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          textDecoration: 'underline',
          textDecorationStyle: 'dotted',
          textUnderlineOffset: '3px',
        }}
      >
        {children}
      </button>
      {open && (
        <span id={id} style={{ display: 'block' }}>
          <PopoverBody activeKey={activeKey} onSelect={setActiveKey} />
        </span>
      )}
    </span>
  );
}

/** Standalone info-icon button for places with no existing label to attach a GlossaryTerm to. */
export function GlossaryIcon({ glossaryKey, style }: { glossaryKey: string; style?: CSSProperties }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState(glossaryKey);
  const entry = getGlossaryEntry(glossaryKey);
  if (!entry) return null;

  return (
    <span style={{ position: 'relative', display: 'inline-block', ...style }}>
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        aria-label={`Definition of ${entry.term}`}
        onClick={(e) => {
          e.stopPropagation();
          setActiveKey(glossaryKey);
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') setOpen(false);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
        style={{
          font: 'inherit',
          width: '1.1rem',
          height: '1.1rem',
          lineHeight: '1.1rem',
          textAlign: 'center',
          borderRadius: '50%',
          border: 'none',
          color: '#71767a',
          background: 'none',
          padding: 0,
          fontSize: '0.7rem',
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon icon={Info} size="1.1rem" strokeWidth={1.75} />
      </button>
      {open && (
        <span id={id} style={{ display: 'block' }}>
          <PopoverBody activeKey={activeKey} onSelect={setActiveKey} />
        </span>
      )}
    </span>
  );
}

