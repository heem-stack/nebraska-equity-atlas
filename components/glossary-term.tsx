'use client';

import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getGlossaryEntry } from '@/lib/glossary';

const popoverSt: CSSProperties = {
  position: 'absolute',
  zIndex: 20,
  top: '100%',
  left: 0,
  marginTop: '0.25rem',
  width: '280px',
  maxWidth: '80vw',
  backgroundColor: '#FFFFFF',
  border: '1px solid #A9AEB1',
  borderRadius: '4px',
  boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
  padding: '0.75rem',
  fontSize: '0.8125rem',
  lineHeight: 1.45,
  color: '#1B1B1B',
  fontWeight: 400,
  textTransform: 'none',
  letterSpacing: 'normal',
  whiteSpace: 'normal',
};

/** Shared popover body: definition + "related terms" cross-reference chips. */
function PopoverBody({
  entryKey,
  onJump,
}: {
  entryKey: string;
  onJump?: (key: string) => void;
}) {
  const entry = getGlossaryEntry(entryKey);
  if (!entry) return null;
  return (
    <div style={popoverSt} role="tooltip">
      <div style={{ fontWeight: 700, marginBottom: '0.3rem', color: '#162E51' }}>{entry.term}</div>
      <div>{entry.definition}</div>
      {entry.related && entry.related.length > 0 && (
        <div style={{ marginTop: '0.5rem', paddingTop: '0.4rem', borderTop: '1px solid #DFE1E2' }}>
          <span style={{ fontSize: '0.6875rem', color: '#71767A', marginRight: '0.3rem' }}>Related:</span>
          {entry.related.map((relKey) => {
            const rel = getGlossaryEntry(relKey);
            if (!rel) return null;
            return (
              <button
                key={relKey}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onJump?.(relKey);
                }}
                style={{
                  display: 'inline-block',
                  margin: '0.15rem 0.3rem 0 0',
                  padding: '0.1rem 0.45rem',
                  fontSize: '0.6875rem',
                  borderRadius: '99px',
                  border: '1px solid #005EA2',
                  backgroundColor: '#E1F3F8',
                  color: '#005EA2',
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
        style={{ display: 'inline-block', marginTop: '0.5rem', fontSize: '0.75rem', color: '#005EA2' }}
      >
        Full glossary →
      </a>
    </div>
  );
}

/**
 * Wraps inline text (e.g. a table header abbreviation) with a click/keyboard-accessible
 * definition popover. Unlike a bare `title=` attribute, this works on touch devices and is
 * reachable by keyboard (Enter/Space to open, Escape to close) — the gap the audit found in
 * every `title=`-only tooltip across the results and disparity tables.
 */
export function GlossaryTerm({
  glossaryKey,
  children,
  style,
}: {
  glossaryKey: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState(glossaryKey);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const id = useId();

  return (
    <span
      ref={wrapRef}
      style={{ position: 'relative', display: 'inline-block', ...style }}
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setActiveKey(glossaryKey);
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') setOpen(false);
        }}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          font: 'inherit',
          color: 'inherit',
          cursor: 'help',
          textDecoration: 'underline dotted',
          textUnderlineOffset: '2px',
        }}
      >
        {children}
      </button>
      {open && (
        <div id={id}>
          <PopoverBody entryKey={activeKey} onJump={(k) => setActiveKey(k)} />
        </div>
      )}
    </span>
  );
}

/**
 * Standalone "ⓘ" icon version for places with no existing label text to attach the popover
 * to (e.g. next to a raw technical identifier, or a filter checkbox label).
 */
export function GlossaryIcon({
  glossaryKey,
  label,
  style,
}: {
  glossaryKey: string;
  /** Accessible name; defaults to "Definition: <term>". */
  label?: string;
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState(glossaryKey);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const entry = getGlossaryEntry(glossaryKey);
  const id = useId();

  return (
    <span
      ref={wrapRef}
      style={{ position: 'relative', display: 'inline-block', marginLeft: '0.3rem', ...style }}
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        aria-label={label ?? `Definition: ${entry?.term ?? glossaryKey}`}
        onClick={(e) => {
          e.stopPropagation();
          setActiveKey(glossaryKey);
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') setOpen(false);
        }}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '1rem',
          height: '1rem',
          borderRadius: '50%',
          border: '1px solid #71767A',
          background: '#FFFFFF',
          color: '#71767A',
          fontSize: '0.6875rem',
          lineHeight: 1,
          cursor: 'help',
          padding: 0,
        }}
      >
        i
      </button>
      {open && (
        <div id={id}>
          <PopoverBody entryKey={activeKey} onJump={(k) => setActiveKey(k)} />
        </div>
      )}
    </span>
  );
}
