'use client';

import { useRouter, useSearchParams } from 'next/navigation';

const RACES = ['Black', 'Hispanic', 'White', 'Asian', 'Native American'];
const CATEGORIES = ['Economics', 'Education', 'Health', 'Housing', 'Social Justice', 'Civic'];
const GEO_TYPES = ['ZIP Code (ZCTA)', 'Census Tract', 'County', 'State'];

const DOMAIN_SLUG: Record<string, string> = {
  Economics: 'economics',
  Education: 'education',
  Health: 'health',
  Housing: 'housing',
  'Social Justice': 'social_justice',
  Civic: 'civic',
};

export default function SearchSidebar() {
  const router = useRouter();
  const params = useSearchParams();

  const races = params.get('races')?.split(',').filter(Boolean) ?? [];
  const domains = params.get('domains')?.split(',').filter(Boolean) ?? [];
  const geoType = params.get('geoType') ?? '';

  const push = (next: URLSearchParams) => {
    router.replace(`/search?${next.toString()}`);
  };

  const toggleRace = (val: string) => {
    const next = new URLSearchParams(params.toString());
    const updated = races.includes(val) ? races.filter((x) => x !== val) : [...races, val];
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
    const next = new URLSearchParams(params.toString());
    if (val) next.set('geoType', val);
    else next.delete('geoType');
    push(next);
  };

  return (
    <aside className="search-sidebar">
      <div className="sidebar-group">
        <div className="sidebar-group__title">Geography Type</div>
        {GEO_TYPES.map((g) => (
          <label key={g} className="sidebar-option">
            <input
              type="radio"
              name="geo"
              value={g}
              checked={geoType === g}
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
              checked={races.includes(r)}
              onChange={() => toggleRace(r)}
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
              onChange={() => toggleDomain(c)}
            />
            {c}
          </label>
        ))}
      </div>
    </aside>
  );
}
