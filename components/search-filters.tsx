'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RACE_COLORS } from '@/lib/types';

const RACE_GROUPS = Object.keys(RACE_COLORS);

const RACE_LABELS: Record<string, string> = {
  black: 'Black',
  white: 'White',
  hispanic: 'Hispanic',
  asian: 'Asian',
  aian: 'Amer. Indian / Alaska Native',
  nhpi: 'Native Hawaiian / Pacific Islander',
  multiracial: 'Multiracial',
};

const DOMAINS: { value: string; label: string }[] = [
  { value: 'economics', label: 'Economics' },
  { value: 'education', label: 'Education' },
  { value: 'health', label: 'Health' },
  { value: 'housing', label: 'Housing' },
  { value: 'social_justice', label: 'Social Justice' },
  { value: 'criminal_justice', label: 'Criminal Justice' },
  { value: 'civic', label: 'Civic Engagement' },
  { value: 'demographics', label: 'Demographics' },
  { value: 'zcta', label: 'ZIP Code Data' },
  { value: 'other', label: 'Other' },
];

interface SearchFiltersProps {
  initialGeo?: string;
  initialTopic?: string;
}

export default function SearchFilters({ initialGeo = '', initialTopic }: SearchFiltersProps) {
  const router = useRouter();
  const [geo, setGeo] = useState(initialGeo);
  const [selectedRaces, setSelectedRaces] = useState<string[]>([]);
  const [selectedDomains, setSelectedDomains] = useState<string[]>(() => {
    if (initialTopic) {
      const matched = DOMAINS.find(d => d.value === initialTopic);
      if (matched) return [matched.value];
    }
    return DOMAINS.map(d => d.value);
  });

  const toggleRace = (race: string) => {
    setSelectedRaces((prev) =>
      prev.includes(race) ? prev.filter((r) => r !== race) : [...prev, race],
    );
  };

  const toggleDomain = (domain: string) => {
    setSelectedDomains((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain],
    );
  };

  const handleSearch = () => {
    const q = geo.trim();
    if (!q) return;
    const params = new URLSearchParams({ geo: q });
    if (selectedRaces.length > 0) params.set('races', selectedRaces.join(','));
    if (selectedDomains.length > 0) params.set('domains', selectedDomains.join(','));
    router.push(`/results?${params.toString()}`);
  };

  return (
    <div className="search-filters">
      <div className="sidebar-group">
        <div className="sidebar-group__title">Geography</div>
        <div className="zip-search__row">
          <input
            className="zip-search__input"
            type="text"
            value={geo}
            onChange={(e) => setGeo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            placeholder="ZIP code, city, or county"
          />
        </div>
      </div>

      <div className="sidebar-group">
        <div className="sidebar-group__title">Race / Ethnicity</div>
        {RACE_GROUPS.map((race) => (
          <label key={race} className="sidebar-option">
            <input
              type="checkbox"
              checked={selectedRaces.includes(race)}
              onChange={() => toggleRace(race)}
            />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
              <span
                style={{
                  display: 'inline-block',
                  width: '10px',
                  height: '10px',
                  borderRadius: '2px',
                  background: RACE_COLORS[race],
                  flexShrink: 0,
                }}
              />
              {RACE_LABELS[race]}
            </span>
          </label>
        ))}
      </div>

      <div className="sidebar-group">
        <div className="sidebar-group__title">Domains</div>
        {DOMAINS.map((d) => (
          <label key={d.value} className="sidebar-option">
            <input
              type="checkbox"
              checked={selectedDomains.includes(d.value)}
              onChange={() => toggleDomain(d.value)}
            />
            {d.label}
          </label>
        ))}
      </div>

      <button
        className="zip-search__btn"
        onClick={handleSearch}
        disabled={!geo.trim()}
        style={{ marginTop: '1rem', width: '100%' }}
      >
        Search with Filters
      </button>
    </div>
  );
}
