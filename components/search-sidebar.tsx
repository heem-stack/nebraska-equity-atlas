'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { resolveCityToGeographies } from '@/lib/city-search';
import { VALID_NE_ZCTAS } from '@/lib/valid-zctas';

const RACES = [
  'Black',
  'Hispanic',
  'White',
  'Asian',
  'Native American',
  'Native Hawaiian / Pacific Islander',
  'Multiracial',
];
const CATEGORIES = ['Economics', 'Education', 'Health', 'Housing', 'Social Justice', 'Criminal Justice', 'Civic', 'Demographics', 'ZIP Code Data', 'Other'];
const GEO_TYPES = ['ZIP Code (ZCTA)', 'Census Tract', 'County', 'State'];

const RACE_SLUG: Record<string, string> = {
  'Native American': 'aian',
  'Native Hawaiian / Pacific Islander': 'nhpi',
  'Multiracial': 'multiracial',
};
const GEO_TYPE_SLUG: Record<string, string> = {
  'ZIP Code (ZCTA)': 'zcta',
  'Census Tract': 'census_tract',
  County: 'county',
  State: 'state',
};

const DOMAIN_SLUG: Record<string, string> = {
  Economics: 'economics',
  Education: 'education',
  Health: 'health',
  Housing: 'housing',
  'Social Justice': 'social_justice',
  'Criminal Justice': 'criminal_justice',
  Civic: 'civic',
  Demographics: 'demographics',
  'ZIP Code Data': 'zcta',
  Other: 'other',
};

export default function SearchSidebar() {
  const router = useRouter();
  const params = useSearchParams();
  const [geo, setGeo] = useState('');
  const [zipError, setZipError] = useState<string | null>(null);

  const races = params.get('races')?.split(',').filter(Boolean) ?? [];
  const domains = params.get('domains')?.split(',').filter(Boolean) ?? [];
  const geoType = params.get('geoType') ?? '';

  const searchNow = () => {
    const q = geo.trim();
    if (!q) return;

    // BUG-M1: validate ZIP codes immediately against known Nebraska ZCTAs to
    // prevent the 20-second wait caused by fetching all data files for an
    // unknown ZIP that will match nothing.
    if (/^\d{5}$/.test(q) && !VALID_NE_ZCTAS.has(q)) {
      setZipError(
        `ZIP code ${q} has no equity data in this atlas. Try a Nebraska ZIP like 68104 (Omaha) or 68501 (Lincoln).`,
      );
      return;
    }
    setZipError(null);

    const resolved = resolveCityToGeographies(q);
    const raceParam = `races=${races.map((r) => r.toLowerCase()).join(',')}`;
    const domainParam = `domains=${domains.join(',')}`;
    const geoTypeParam = geoType ? `&geoType=${encodeURIComponent(geoType)}` : '';
    let url: string;
    if (resolved.length === 0) {
      // Unknown input — pass raw, let results page show no data
      url = `/results?geo=${encodeURIComponent(q)}&${raceParam}&${domainParam}${geoTypeParam}`;
    } else if (resolved.length === 1) {
      url = `/results?geo=${encodeURIComponent(resolved[0])}&${raceParam}&${domainParam}${geoTypeParam}`;
    } else {
      // City resolves to multiple ZCTAs — pass as geos param + city label as geo
      url = `/results?geo=${encodeURIComponent(q)}&geos=${encodeURIComponent(resolved.join(','))}&${raceParam}&${domainParam}${geoTypeParam}`;
    }
    router.push(url);
  };

  const push = (next: URLSearchParams) => {
    router.replace(`/search?${next.toString()}`, { scroll: false });
  };

  const toggleRace = (val: string) => {
    const slug = RACE_SLUG[val] ?? val.toLowerCase();
    const next = new URLSearchParams(params.toString());
    const updated = races.includes(slug) ? races.filter((x) => x !== slug) : [...races, slug];
    if (updated.length) next.set('races', updated.join(','));
    else next.delete('races');
    push(next);
  };

  const toggleDomain = (label: string) => {
    const slug = DOMAIN_SLUG[label] ?? label.toLowerCase();
    const next = new URLSearchParams(params.toString());
    const updated = domains.includes(slug) ? domains.filter((x) => x !== slug) : [...domains, slug];
    if (updated.length) next.set('domains', updated.join(','));
    else next.delete('domains');
    push(next);
  };

  const setGeoType = (val: string) => {
    const slug = GEO_TYPE_SLUG[val] ?? val.toLowerCase();
    const next = new URLSearchParams(params.toString());
    if (slug) next.set('geoType', slug);
    else next.delete('geoType');
    push(next);
  };

  return (
    <aside className="search-sidebar">
      <div className="sidebar-group">
        <label className="zip-search__label" htmlFor="sidebar-geo-input">
          Enter a ZIP code, city, or county
        </label>
        <div className="zip-search__row">
          <input
            id="sidebar-geo-input"
            className="zip-search__input"
            type="text"
            value={geo}
            onChange={(e) => { setGeo(e.target.value); setZipError(null); }}
            onKeyDown={(e) => e.key === 'Enter' && searchNow()}
            placeholder="e.g. 68104 or Lincoln"
            aria-describedby={zipError ? 'zip-error' : undefined}
          />
        </div>
        {zipError ? (
          <p
            id="zip-error"
            role="alert"
            style={{
              marginTop: '0.375rem',
              fontSize: '0.8125rem',
              color: '#D54309',
              fontWeight: 500,
            }}
          >
            {zipError}
          </p>
        ) : null}
      </div>

      <div className="sidebar-group">
        <div className="sidebar-group__title">Geography Type</div>
        {GEO_TYPES.map((g) => (
          <label key={g} className="sidebar-option">
            <input
              type="radio"
              name="geo"
              value={g}
              checked={geoType === (GEO_TYPE_SLUG[g] ?? g.toLowerCase())}
              onChange={() => setGeoType(g)}
            />
            {g}
          </label>
        ))}
      </div>

      <div className="sidebar-group">
        <div className="sidebar-group__title">Race / Ethnicity</div>
        {RACES.map((r) => (
          <label key={r} className="sidebar-option">
            <input
              type="checkbox"
              checked={races.includes(RACE_SLUG[r] ?? r.toLowerCase())}
              onChange={(e) => { e.preventDefault(); toggleRace(r); }}
            />
            {r}
          </label>
        ))}
      </div>

      <div className="sidebar-group">
        <div className="sidebar-group__title">Categories</div>
        {CATEGORIES.map((c) => (
          <label key={c} className="sidebar-option">
            <input
              type="checkbox"
              checked={domains.includes(DOMAIN_SLUG[c] ?? c.toLowerCase())}
              onChange={(e) => { e.preventDefault(); toggleDomain(c); }}
            />
            {c}
          </label>
        ))}
      </div>

      <div className="sidebar-group">
        <button
          className="zip-search__btn"
          onClick={searchNow}
          disabled={!geo.trim()}
          style={{ width: '100%' }}
        >
          Search Now
        </button>
      </div>
    </aside>
  );
}
