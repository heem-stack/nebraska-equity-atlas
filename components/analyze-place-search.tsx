'use client';

import { useEffect, useId, useState } from 'react';
import { loadPlaceOptions, searchPlaces, type PlaceOption } from '@/lib/analyze-places';

/**
 * Type-ahead search over every Nebraska place that has a place shard (Round 9, F4). The list of places is fetched when the control is first
 * used; the control shows at most 8 matches, so the page never renders hundreds of options. A combobox: the input announces the list, the
 * arrow keys move through it, Enter picks, Escape closes. Inputs and options are 44 px tall on a phone (app/globals.css).
 *
 * `selectedName` is the label of the place the geography select currently holds ("" for Nebraska or a county): the box shows it, so the box
 * never keeps an old pick after the select changes (Round 12, L1). Text the reader types without picking is left alone.
 */
export default function PlaceSearch({ onPick, selectedName = '' }: { onPick: (place: PlaceOption) => void; selectedName?: string }) {
  const inputId = useId();
  const listId = `${inputId}-list`;
  const [query, setQuery] = useState(selectedName);
  useEffect(() => { setQuery(selectedName); }, [selectedName]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [places, setPlaces] = useState<PlaceOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  // the list is loaded when the reader first uses the control
  const ensureLoaded = () => {
    if (places || loading) return;
    setLoading(true);
    setFailed(false);
    loadPlaceOptions().then(
      (p) => { setPlaces(p); setLoading(false); },
      () => { setLoading(false); setFailed(true); },
    );
  };

  const matches = places ? searchPlaces(places, query) : [];
  const pick = (p: PlaceOption) => {
    setQuery(p.name);
    setOpen(false);
    onPick(p);
  };

  return (
    <div className="az-place-search" style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2, 8px)', flexWrap: 'wrap' }}>
      <label htmlFor={inputId} style={{ fontWeight: 700, fontSize: '0.875rem' }}>Find a city, town or CDP:</label>
      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={open && query.trim() !== ''}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${inputId}-opt-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="Start typing, e.g. Archer"
        value={query}
        onFocus={() => { ensureLoaded(); setOpen(true); }}
        onChange={(e) => { ensureLoaded(); setQuery(e.target.value); setActive(0); setOpen(true); }}
        onBlur={() => { setTimeout(() => setOpen(false), 120); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, Math.max(matches.length - 1, 0))); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter') { if (open && matches[active]) { e.preventDefault(); pick(matches[active]); } }
          else if (e.key === 'Escape') { setOpen(false); }
        }}
        style={{ fontSize: '0.875rem', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--g-border)', minWidth: '14rem' }}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Matching places"
        hidden={!(open && matches.length > 0)}
        className="az-place-list"
        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, margin: 0, padding: 0, listStyle: 'none', background: '#fff', border: '1px solid var(--g-border)', borderRadius: '6px', boxShadow: '0 4px 12px rgba(0,0,0,.15)', maxHeight: '18rem', overflowY: 'auto' }}
      >
        {matches.map((p, i) => (
          <li
            key={p.id}
            id={`${inputId}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            className="az-place-option"
            onMouseDown={(e) => { e.preventDefault(); pick(p); }}
            onMouseEnter={() => setActive(i)}
            style={{ padding: '8px 10px', cursor: 'pointer', fontSize: '0.875rem', background: i === active ? '#e6f0fa' : '#fff' }}
          >
            {p.name}
          </li>
        ))}
      </ul>
      <span role="status" aria-live="polite" className="az-place-status" style={{ fontSize: '0.8rem', color: 'var(--g-ink-light)' }}>
        {failed ? 'Could not load the list of places. Click in the box to try again.'
          : !places && loading ? 'Loading places…'
          : places && query.trim() === '' ? `${places.length} places, including census-designated places (CDPs).`
          : places && open && matches.length === 0 ? `No place matches “${query.trim()}”.`
          : ''}
      </span>
    </div>
  );
}
