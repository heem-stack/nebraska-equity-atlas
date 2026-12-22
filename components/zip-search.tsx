'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Mail, Landmark, Building2, type LucideIcon } from 'lucide-react';
import { fetchData } from '@/lib/fetch-data';
import { Icon } from '@/components/icon';

interface GeoEntry {
  geography_id: string;
  geography_type: string;
  name: string;
  city_name?: string;
  parent_county?: string;
}

function getDisplayLabel(entry: GeoEntry): string {
  switch (entry.geography_type) {
    case 'zcta':
      return `ZIP ${entry.geography_id}`;
    case 'county':
      return entry.name;
    case 'city':
    case 'place': {
      const cityName = entry.city_name ?? entry.name.replace(/,.*$/, '');
      return `${cityName}, NE`;
    }
    default:
      return entry.name;
  }
}

/** Official lucide icon for a suggestion row (decorative: the label already names the geography). */
function getDisplayIcon(entry: GeoEntry): LucideIcon | null {
  switch (entry.geography_type) {
    case 'zcta':
      return Mail;
    case 'county':
      return Landmark;
    case 'city':
    case 'place':
      return Building2;
    default:
      return null;
  }
}

function getNavigationId(entry: GeoEntry): string {
  // For cities use geography_id, for zcta use the ZIP, for county use geography_id
  return entry.geography_id;
}

function getSuggestions(query: string, crosswalk: GeoEntry[]): GeoEntry[] {
  const q = query.toLowerCase().trim();
  if (q.length < 2) return [];
  return crosswalk
    .filter(e => {
      if (e.geography_type === 'tract' || e.geography_type === 'qct') return false;
      const idMatch = e.geography_id.toLowerCase().includes(q);
      const nameMatch = e.name.toLowerCase().includes(q);
      const cityMatch = e.city_name != null && e.city_name.toLowerCase().includes(q);
      return idMatch || nameMatch || cityMatch;
    })
    .slice(0, 8);
}

const QUICK_PILLS = ['68104', '68107', '68502', '68801', '69361'];

export default function ZipSearch() {
  const [val, setVal] = useState('');
  const [crosswalk, setCrosswalk] = useState<GeoEntry[]>([]);
  const [suggestions, setSuggestions] = useState<GeoEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [open, setOpen] = useState(false);
  const [noMatchMsg, setNoMatchMsg] = useState('');
  const router = useRouter();
  const params = useSearchParams();
  const inputRef = useRef<HTMLInputElement>(null);

  // Load geo_crosswalk.json once at mount
  useEffect(() => {
    fetchData('/data/geo_crosswalk.json')
      .then(r => r.json())
      .then((data: GeoEntry[]) => setCrosswalk(data))
      .catch(() => {
        // silent — search still works without suggestions
      });
  }, []);

  const go = useCallback(
    (geo: string) => {
      const q = geo.trim();
      if (!q) return;
      setSuggestions([]);
      setOpen(false);
      const next = new URLSearchParams();
      next.set('geo', q);
      const races = params.get('races');
      const domains = params.get('domains');
      if (races) next.set('races', races);
      if (domains) next.set('domains', domains);
      router.push(`/results?${next.toString()}`);
    },
    [params, router],
  );

  /**
   * Resolve a raw user-typed string to a geography_id before navigation.
   * ZIP codes (5 digits) pass through unchanged. City/county names are
   * looked up in the crosswalk so we navigate with the actual geography_id
   * (e.g. "Omaha" → "City:Omaha", "Douglas" → "31055") instead of raw text.
   */
  const resolveGeoId = useCallback(
    (query: string): string => {
      const q = query.trim();
      if (!q) return q;
      if (/^\d{5}$/.test(q)) return q; // 5-digit ZIP passes through
      if (crosswalk.length === 0) return q;
      if (crosswalk.some(e => e.geography_id === q)) return q; // already a known ID
      const lc = q.toLowerCase();
      const exact = crosswalk.find(e => {
        if (e.geography_type === 'tract' || e.geography_type === 'qct') return false;
        return (
          e.name.toLowerCase() === lc ||
          (e.city_name != null && e.city_name.toLowerCase() === lc)
        );
      });
      if (exact) return exact.geography_id;
      const startMatch = (e: GeoEntry) =>
        e.name.toLowerCase().startsWith(lc) ||
        (e.city_name != null && e.city_name.toLowerCase().startsWith(lc));
      const partial =
        crosswalk.find(e => e.geography_type === 'place' && startMatch(e)) ||
        crosswalk.find(e => {
          if (e.geography_type === 'tract' || e.geography_type === 'qct' || e.geography_type === 'place') return false;
          return startMatch(e);
        });
      if (partial) return partial.geography_id;
      const containsMatch = (e: GeoEntry) =>
        e.name.toLowerCase().includes(lc) ||
        (e.city_name != null && e.city_name.toLowerCase().includes(lc));
      const contains =
        crosswalk.find(e => e.geography_type === 'place' && containsMatch(e)) ||
        crosswalk.find(e => {
          if (e.geography_type === 'tract' || e.geography_type === 'qct' || e.geography_type === 'place') return false;
          return containsMatch(e);
        });
      if (contains) return contains.geography_id;
      return q;
    },
    [crosswalk],
  );

  const handleSubmit = useCallback(
    (rawInput: string) => {
      const q = rawInput.trim();
      if (!q) return;
      setNoMatchMsg('');
      go(resolveGeoId(q));
    },
    [resolveGeoId, go],
  );

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setVal(v);
    setSelectedIndex(-1);
    setNoMatchMsg('');
    if (crosswalk.length > 0) {
      const s = getSuggestions(v, crosswalk);
      setSuggestions(s);
      setOpen(s.length > 0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) {
      if (e.key === 'Enter') handleSubmit(val);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(i => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(i => Math.max(i - 1, -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIndex >= 0) {
        const entry = suggestions[selectedIndex];
        setVal(getNavigationId(entry));
        go(getNavigationId(entry));
      } else {
        handleSubmit(val);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
      setSelectedIndex(-1);
    }
  };

  const handleSelect = (entry: GeoEntry) => {
    setVal(getNavigationId(entry));
    setOpen(false);
    setSuggestions([]);
    go(getNavigationId(entry));
  };

  return (
    <div className="zip-search">
      <label className="zip-search__label" htmlFor="geo-input">
        Enter ZIP, county, or city
      </label>
      <div className="zip-search__row" style={{ position: 'relative' }}>
        <input
          id="geo-input"
          ref={inputRef}
          className="zip-search__input"
          type="text"
          value={val}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Enter ZIP, county, or city…"
          autoComplete="off"
          aria-autocomplete="list"
          aria-controls={open ? 'geo-suggestions' : undefined}
          aria-activedescendant={selectedIndex >= 0 ? `geo-opt-${selectedIndex}` : undefined}
          aria-expanded={open}
          role="combobox"
        />
        <button className="zip-search__btn" onClick={() => handleSubmit(val)}>
          Explore Data
        </button>

        {open && suggestions.length > 0 && (
          <ul
            id="geo-suggestions"
            role="listbox"
            aria-label="Location suggestions"
            style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 68, // align with right edge of input, not button
              zIndex: 200,
              listStyle: 'none',
              margin: 0,
              padding: 0,
              background: '#fff',
              border: '1px solid #c9c9c9',
              borderTop: 'none',
              borderRadius: '0 0 4px 4px',
              boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            }}
          >
            {suggestions.map((entry, i) => (
              <li
                key={entry.geography_id}
                id={`geo-opt-${i}`}
                role="option"
                aria-selected={i === selectedIndex}
                onMouseDown={() => handleSelect(entry)}
                onMouseEnter={() => setSelectedIndex(i)}
                onMouseLeave={() => setSelectedIndex(-1)}
                style={{
                  padding: '0.55rem 0.9rem',
                  cursor: 'pointer',
                  background: i === selectedIndex ? '#e1f3f8' : '#fff',
                  borderBottom: i < suggestions.length - 1 ? '1px solid #f0f0f0' : 'none',
                  fontSize: '0.9rem',
                  color: '#1b1b1b',
                  userSelect: 'none',
                }}
              >
                {(() => {
                  const RowIcon = getDisplayIcon(entry);
                  return RowIcon ? <><Icon icon={RowIcon} />{' '}</> : null;
                })()}
                {getDisplayLabel(entry)}
              </li>
            ))}
          </ul>
        )}
      </div>

      {noMatchMsg && (
        <p role="alert" style={{ color: '#b50909', fontSize: '0.85rem', margin: '0.4rem 0 0' }}>
          {noMatchMsg}
        </p>
      )}

      <div className="zip-search__pills">
        {QUICK_PILLS.map((z) => (
          <button key={z} className="zip-search__pill" onClick={() => go(z)}>
            {z}
          </button>
        ))}
      </div>
    </div>
  );
}
