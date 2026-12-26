'use client';

import { useEffect, useState } from 'react';
import { fetchData } from '@/lib/fetch-data';
import { GlossaryTerm } from '@/components/glossary-term';
import { reiColor, reiTier, isRated, findReiRow, NOT_RATED_LABEL } from '@/lib/rei-tier';

interface ReiEntry {
  geo_id: string;
  geo_type: string;
  name?: string;
  status?: 'rated' | 'not_rated';
  rei: number | null;
  reason?: string | null;
  domain_scores?: Record<string, number>;
}

interface Props {
  geo: string;
  /** Optional: suppress render if no match */
  hideIfNoMatch?: boolean;
}

/**
 * Compact inline badge showing the REI-NE score for a geography.
 * 100 = perfect parity, higher = less disparity (capped at 100).
 * Shows nothing while loading or when no match is found.
 */
export default function ReiScoreBadge({ geo, hideIfNoMatch = true }: Props) {
  const [entry, setEntry] = useState<ReiEntry | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!geo) {
      setLoaded(true);
      return;
    }
    fetchData('/data/rei_scores.json')
      .then(r => r.json())
      .then((data: ReiEntry[]) => {
        // exact id only (state, county FIPS, city name): v1 also matched any id that merely ended with the row id, so ZIP 68131 showed the state score
        setEntry(findReiRow(data, geo));
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, [geo]);

  if (!loaded || (!entry && hideIfNoMatch)) return null;

  if (!entry) return null;

  if (!isRated(entry)) {
    // not rated: no number, no tier. The reason is in the tooltip.
    return (
      <GlossaryTerm glossaryKey="rei">
        <span
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem', fontSize: '0.8125rem', lineHeight: 1, padding: '0.3125rem 0.625rem', borderRadius: '1rem', border: '1.5px solid #71767a', backgroundColor: '#71767a18', color: '#1B1B1B', verticalAlign: 'middle', whiteSpace: 'nowrap' }}
          title={`REI-NE: ${NOT_RATED_LABEL}. ${entry.reason ?? 'Too few reliable race-specific values to score this place.'}`}
          aria-label="Racial Equity Index: not rated, insufficient data"
        >
          <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', backgroundColor: '#71767a', flexShrink: 0 }} aria-hidden />
          <span style={{ fontWeight: 700, color: '#3D4551' }}>REI {NOT_RATED_LABEL.toLowerCase()}</span>
          <span style={{ color: '#71767a', fontSize: '0.75rem' }}>· insufficient data</span>
        </span>
      </GlossaryTerm>
    );
  }

  const rei = entry.rei;
  const color = reiColor(rei, entry.domain_scores);
  const tier = reiTier(rei, entry.domain_scores);

  return (
    <GlossaryTerm glossaryKey="rei">
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.375rem',
          fontSize: '0.8125rem',
          lineHeight: 1,
          padding: '0.3125rem 0.625rem',
          borderRadius: '1rem',
          border: `1.5px solid ${color}`,
          backgroundColor: `${color}18`,
          color: '#1B1B1B',
          verticalAlign: 'middle',
          whiteSpace: 'nowrap',
        }}
        title={`REI-NE: ${Math.round(rei)} / 100 — ${tier}. Higher score = less racial disparity relative to White residents. 100 = parity.`}
        aria-label={`Racial Equity Index: ${Math.round(rei)} out of 100 — ${tier}`}
      >
        <span
          style={{
            display: 'inline-block',
            width: 8,
            height: 8,
            borderRadius: '50%',
            backgroundColor: color,
            flexShrink: 0,
          }}
          aria-hidden
        />
        <span style={{ fontWeight: 700, color }}>REI {Math.round(rei)}</span>
        <span style={{ color: '#71767a', fontSize: '0.75rem' }}>· {tier}</span>
      </span>
    </GlossaryTerm>
  );
}
