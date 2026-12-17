'use client';

import { useEffect, useState } from 'react';
import { fetchData } from '@/lib/fetch-data';
import { GlossaryTerm } from '@/components/glossary-term';

interface ReiEntry {
  geo_id: string;
  geo_type: string;
  rei: number;
}

interface Props {
  geo: string;
  /** Optional: suppress render if no match */
  hideIfNoMatch?: boolean;
}

function normalizeGeo(id: string): string {
  if (id.length > 10) return id.slice(-5);
  return id.replace(/^0+/, '').trim();
}

function reiColor(rei: number): string {
  if (rei >= 70) return '#00A91C';
  if (rei >= 50) return '#FDB81E';
  if (rei >= 30) return '#C05600';
  return '#D54309';
}

function reiTier(rei: number): string {
  if (rei >= 70) return 'Strong equity';
  if (rei >= 50) return 'Moderate equity';
  if (rei >= 30) return 'Significant disparity';
  return 'Severe disparity';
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
        const normGeo = normalizeGeo(geo);
        const match =
          data.find((e: ReiEntry) => e.geo_id === geo) ??
          data.find((e: ReiEntry) => normalizeGeo(e.geo_id) === normGeo) ??
          data.find((e: ReiEntry) => geo.endsWith(e.geo_id) || e.geo_id.endsWith(normGeo)) ??
          null;
        setEntry(match);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, [geo]);

  if (!loaded || (!entry && hideIfNoMatch)) return null;

  if (!entry) return null;

  const { rei } = entry;
  const color = reiColor(rei);
  const tier = reiTier(rei);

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
        title={`REI-NE: ${Math.round(rei)} / 100 — ${tier}. Higher score = less racial disparity. 100 = perfect parity.`}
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
