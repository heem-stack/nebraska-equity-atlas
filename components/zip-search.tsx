'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const QUICK_PILLS = ['68104', '68107', '68502', '69101', '68901'];

export default function ZipSearch() {
  const [val, setVal] = useState('');
  const router = useRouter();

  const go = (geo: string) => {
    const q = geo.trim();
    if (q) router.push(`/results?geo=${encodeURIComponent(q)}`);
  };

  return (
    <div className="zip-search">
      <label className="zip-search__label" htmlFor="geo-input">
        Enter a ZIP code, city, or county
      </label>
      <div className="zip-search__row">
        <input
          id="geo-input"
          className="zip-search__input"
          type="text"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && go(val)}
          placeholder="e.g. 68104 or Lincoln"
        />
        <button className="zip-search__btn" onClick={() => go(val)}>
          Search
        </button>
      </div>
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
