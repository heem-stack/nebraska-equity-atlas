'use client';

import { useState } from 'react';

const RACES = ['Black', 'Hispanic', 'White', 'Asian', 'Native American'];
const CATEGORIES = ['Economics', 'Education', 'Health', 'Housing', 'Social Justice', 'Civic'];
const GEO_TYPES = ['ZIP Code (ZCTA)', 'Census Tract', 'County', 'State'];

export default function SearchSidebar() {
  const [races, setRaces] = useState<string[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [geoType, setGeoType] = useState('');

  const toggle = (arr: string[], val: string, set: (a: string[]) => void) => {
    set(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);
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
              onChange={() => toggle(races, r, setRaces)}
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
              checked={cats.includes(c)}
              onChange={() => toggle(cats, c, setCats)}
            />
            {c}
          </label>
        ))}
      </div>
    </aside>
  );
}
