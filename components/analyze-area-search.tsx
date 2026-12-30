'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { loadAreaLists, searchZips, searchTracts, type AreaOption } from '@/lib/analyze-areas';

/**
 * Type-ahead for ZIP code areas (611) and census tracts (711) in the /analyze banner (R-2 a9), the same control as the place search
 * (components/analyze-place-search.tsx) for the other two geography levels. The list comes from geo_crosswalk.json and is fetched when the
 * box is first used. At most 8 matches show. `selectedName` is the label of the area the banner holds ("" otherwise), so the box never keeps
 * an old pick after the reader chooses a county or a place.
 */
const RETRY_COOLDOWN_MS = 5000;
const COPY = {
  zip: { label: 'Find a ZIP code:', placeholder: 'Type digits, e.g. 68104', list: 'Matching ZIP codes', noun: 'ZIP codes' },
  tract: { label: 'Find a census tract:', placeholder: 'County name or tract, e.g. Hall', list: 'Matching census tracts', noun: 'census tracts' },
} as const;

export default function AreaSearch({ kind, onPick, selectedName = '' }: { kind: 'zip' | 'tract'; onPick: (area: AreaOption) => void; selectedName?: string }) {
  const copy = COPY[kind];
  const inputId = useId();
  const listId = `${inputId}-list`;
  const [query, setQuery] = useState(selectedName);
  useEffect(() => { setQuery(selectedName); }, [selectedName]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [options, setOptions] = useState<AreaOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const lastTry = useRef(0);

  const ensureLoaded = (trigger: 'focus' | 'use' = 'use') => {
    if (options || loading) return;
    if (failed && trigger === 'use' && Date.now() - lastTry.current < RETRY_COOLDOWN_MS) return;
    lastTry.current = Date.now();
    setLoading(true);
    setFailed(false);
    loadAreaLists().then(
      (l) => { setOptions(kind === 'zip' ? l.zips : l.tracts); setLoading(false); },
      () => { setLoading(false); setFailed(true); },
    );
  };

  const matches = options ? (kind === 'zip' ? searchZips(options, query) : searchTracts(options, query)) : [];
  const pick = (a: AreaOption) => { setQuery(a.name); setOpen(false); onPick(a); };

  return (
    <div className="az-area-search" data-kind={kind} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2, 8px)', flexWrap: 'wrap' }}>
      <label htmlFor={inputId} style={{ fontWeight: 700, fontSize: '0.875rem' }}>{copy.label}</label>
      <input
        id={inputId}
        type="text"
        role="combobox"
        inputMode={kind === 'zip' ? 'numeric' : undefined}
        aria-expanded={open && query.trim() !== ''}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${inputId}-opt-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={copy.placeholder}
        value={query}
        onFocus={() => { ensureLoaded('focus'); setOpen(true); }}
        onClick={() => ensureLoaded()}
        onChange={(e) => { ensureLoaded(); setQuery(e.target.value); setActive(0); setOpen(true); }}
        onBlur={() => { setTimeout(() => setOpen(false), 120); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, Math.max(matches.length - 1, 0))); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter') { if (open && matches[active]) { e.preventDefault(); pick(matches[active]); } }
          else if (e.key === 'Escape') { setOpen(false); }
        }}
        style={{ fontSize: '0.875rem', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--g-border)', minWidth: kind === 'zip' ? '10rem' : '14rem' }}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={copy.list}
        hidden={!(open && matches.length > 0)}
        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, margin: 0, padding: 0, listStyle: 'none', background: '#fff', border: '1px solid var(--g-border)', borderRadius: '6px', boxShadow: '0 4px 12px rgba(0,0,0,.15)', maxHeight: '18rem', overflowY: 'auto' }}
      >
        {matches.map((a, i) => (
          <li
            key={a.id}
            id={`${inputId}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            className="az-area-option"
            onMouseDown={(e) => { e.preventDefault(); pick(a); }}
            onMouseEnter={() => setActive(i)}
            style={{ padding: '8px 10px', cursor: 'pointer', fontSize: '0.875rem', background: i === active ? '#e6f0fa' : '#fff' }}
          >
            {a.name}
          </li>
        ))}
      </ul>
      <span role="status" aria-live="polite" style={{ fontSize: '0.8rem', color: 'var(--g-ink-light)' }}>
        {failed ? `Could not load the list of ${copy.noun}. Click in the box, or type again in a few seconds, to try again.`
          : !options && loading ? `Loading ${copy.noun}…`
          : options && open && query.trim() !== '' && matches.length === 0 ? `No ${kind === 'zip' ? 'ZIP code' : 'census tract'} matches “${query.trim()}”.`
          : ''}
      </span>
    </div>
  );
}
