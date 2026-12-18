'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { fetchData } from '@/lib/fetch-data';
import { GlossaryTerm, GlossaryIcon } from '@/components/glossary-term';

interface ReiEntry {
  geo_id: string;
  geo_type: string;
  rei: number;
  n_domains: number;
  domain_scores: Record<string, number>;
  race_disparity: Record<string, number>;
  domains: Record<string, { iod: number; n_indicators: number }>;
}

interface Props {
  geo: string;
}

const DOMAIN_LABELS: Record<string, string> = {
  health: 'Health',
  economics: 'Economics',
  education: 'Education',
  housing: 'Housing',
  social_justice: 'Social Justice',
  criminal_justice: 'Criminal Justice',
  civic: 'Civic',
  demographics: 'Demographics',
};

const RACE_LABELS: Record<string, string> = {
  black: 'Black',
  white: 'White',
  hispanic: 'Hispanic/Latino',
  asian: 'Asian',
  aian: 'AIAN',
  nhpi: 'NHPI',
  multiracial: 'Multiracial',
};

const RACE_COLORS: Record<string, string> = {
  black: '#1B4F8A',
  white: '#71767a',
  hispanic: '#00687D',
  asian: '#6B4FA2',
  aian: '#B45309',
  nhpi: '#1E7A4E',
  multiracial: '#9B2335',
};

function normalizeGeo(id: string): string {
  // Strip IPUMS 16-char prefix to 5-char FIPS/ZIP, matching normalizeGeoCode in results-client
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

function domainColor(iod: number): string {
  if (iod <= 10) return '#00A91C';
  if (iod <= 25) return '#C05600';
  return '#D54309';
}

/** SVG arc gauge for 0–100 scale */
function Gauge({ value, color }: { value: number; color: string }) {
  const r = 48;
  const cx = 60;
  const cy = 60;
  const startAngle = 210;
  const sweepAngle = 300;
  const pct = Math.min(100, Math.max(0, value)) / 100;

  function polar(angle: number, radius: number) {
    const rad = ((angle - 90) * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
  }

  function arcPath(start: number, end: number, rad: number, inner: number) {
    const s = polar(start, rad);
    const e = polar(end, rad);
    const si = polar(start, inner);
    const ei = polar(end, inner);
    const large = end - start > 180 ? 1 : 0;
    return `M ${s.x} ${s.y} A ${rad} ${rad} 0 ${large} 1 ${e.x} ${e.y}
            L ${ei.x} ${ei.y} A ${inner} ${inner} 0 ${large} 0 ${si.x} ${si.y} Z`;
  }

  const endAngle = startAngle + sweepAngle * pct;
  const trackEnd = startAngle + sweepAngle;

  return (
    <svg viewBox="0 0 120 90" width={120} height={90} aria-hidden>
      {/* Track */}
      <path d={arcPath(startAngle, trackEnd, r, r - 12)} fill="#DFE1E2" />
      {/* Fill */}
      {pct > 0 && (
        <path d={arcPath(startAngle, endAngle, r, r - 12)} fill={color} />
      )}
      {/* Value text */}
      <text x={cx} y={cy + 10} textAnchor="middle" fontSize={22} fontWeight={700} fill={color}>
        {Math.round(value)}
      </text>
      <text x={cx} y={cy + 24} textAnchor="middle" fontSize={9} fill="#71767a">
        / 100
      </text>
      {/* Scale labels */}
      <text x={polar(startAngle, r + 6).x} y={polar(startAngle, r + 6).y} textAnchor="middle" fontSize={7} fill="#71767a">0</text>
      <text x={polar(trackEnd, r + 6).x} y={polar(trackEnd, r + 6).y} textAnchor="middle" fontSize={7} fill="#71767a">100</text>
    </svg>
  );
}

export default function ReiScoreCard({ geo }: Props) {
  const [entry, setEntry] = useState<ReiEntry | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetchData('/data/rei_scores.json')
      .then(r => r.json())
      .then((data: ReiEntry[]) => {
        const normGeo = normalizeGeo(geo);
        const match =
          data.find(e => e.geo_id === geo) ??
          data.find(e => normalizeGeo(e.geo_id) === normGeo) ??
          // Handle IPUMS long codes: "4000000006900100" vs stored "69001"
          data.find(e => geo.endsWith(e.geo_id) || e.geo_id.endsWith(normGeo)) ??
          null; // No statewide fallback — if no specific match, show nothing
        setEntry(match ?? null);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, [geo]);

  if (!loaded || !entry) return null;

  const rei = entry.rei;
  const color = reiColor(rei);
  const tier = reiTier(rei);

  const domainEntries = Object.entries(entry.domain_scores)
    .map(([d, iod]) => ({ domain: d, iod, equity: Math.round(100 - iod) }))
    .sort((a, b) => a.iod - b.iod);

  // race_disparity values are parity scores (0–100; 100 = full parity).
  // Convert to disparity (100 - parity) so bars reflect the gap, not the parity.
  const raceEntries = Object.entries(entry.race_disparity)
    .map(([race, parity]) => [race, Math.round(100 - parity)] as [string, number])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7);
  const maxRaceDisp = raceEntries[0]?.[1] ?? 1;

  const panelSt: CSSProperties = {
    border: '1px solid #DFE1E2',
    borderRadius: '4px',
    backgroundColor: '#FFFFFF',
    padding: '1rem',
    marginBottom: '1.5rem',
  };

  const headerSt: CSSProperties = {
    fontSize: '0.8125rem',
    fontWeight: 700,
    color: '#162E51',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    marginBottom: '0.75rem',
  };

  return (
    <div style={panelSt}>
      {/* 2026-12-18: confirmed on a real phone -- the 3-column grid below (gauge | domain bars |
          group disparity) squeezed the "Group disparity" column so narrow on mobile that longer
          race labels collided with their percentage ("Hispanic/Latino71%", no space) while
          shorter ones ("White 72%") still had room. Same fixed-grid-no-breakpoint pattern found
          repeatedly elsewhere this session (CNA, Budget) -- same fix: collapse to 1 column below
          640px via a component-scoped <style> tag (inline styles need !important to be overridden). */}
      <style>{`@media (max-width: 640px) {
        .rei-score-grid { grid-template-columns: 1fr !important; }
      }`}</style>
      <div style={headerSt}>
        <GlossaryTerm glossaryKey="rei">REI-NE — Race Equity Index for Nebraska</GlossaryTerm>
      </div>

      <div className="rei-score-grid" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 1fr', gap: '1.5rem', alignItems: 'start' }}>

        {/* ── Gauge ── */}
        <div style={{ textAlign: 'center', minWidth: 120 }}>
          <Gauge value={rei} color={color} />
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color, marginTop: '-0.25rem' }}>
            {tier}
          </div>
          <div style={{ fontSize: '0.625rem', color: '#71767a', marginTop: '0.25rem' }}>
            100 = perfect equity · {entry.n_domains} domain{entry.n_domains !== 1 ? 's' : ''}
          </div>
          <div style={{ fontSize: '0.5625rem', color: '#71767a', marginTop: '0.1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.2rem' }}>
            {/* 2026-12-17: was a hardcoded "(Economics, Education, Housing, Social Justice where
                available)" regardless of which domains this entry actually has -- confirmed wrong
                live (the statewide entry's real domains are civic/economics/education/health/
                social_justice, not that list at all). Now names the actual domains from this
                entry's own domain_scores keys. */}
            REI from {entry.n_domains} domain{entry.n_domains !== 1 ? 's' : ''} with race data
            ({domainEntries.map(d => DOMAIN_LABELS[d.domain] ?? d.domain).join(', ')})
            <GlossaryIcon glossaryKey="rei" />
          </div>
          {/* This score is a periodically-regenerated snapshot (public/data/rei_scores.json),
              computed from a narrower set of source files than the catalog now covers -- it can
              legitimately cover fewer domains than the live "Disparity by Domain" section below,
              which always reflects the current full catalog. Not a bug in either number; flagging
              so the difference doesn't read as inconsistency. */}
          <div style={{ fontSize: '0.5rem', color: '#A9AEB1', marginTop: '0.25rem', fontStyle: 'italic' }}>
            Periodic snapshot — may cover fewer domains than the live breakdown below
          </div>
        </div>

        {/* ── Domain bars ── */}
        <div>
          <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#565C65', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.5rem' }}>
            Domain breakdown
          </div>
          {domainEntries.map(({ domain, iod, equity }) => (
            <div key={domain} style={{ marginBottom: '0.4rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.6875rem', marginBottom: '0.1rem' }}>
                <span style={{ color: '#1B1B1B' }}>{DOMAIN_LABELS[domain] ?? domain}</span>
                <span style={{ color: domainColor(iod), fontWeight: 600, flexShrink: 0 }}>{equity}</span>
              </div>
              <div style={{ height: 6, backgroundColor: '#DFE1E2', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${equity}%`, backgroundColor: domainColor(iod), borderRadius: 3 }} />
              </div>
            </div>
          ))}
          <div style={{ fontSize: '0.5625rem', color: '#71767a', marginTop: '0.375rem' }}>
            Equity score per domain (100 = no disparity)
          </div>
        </div>

        {/* ── Race disparity ranking ── */}
        <div>
          <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#565C65', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.5rem' }}>
            Group disparity
          </div>
          {raceEntries.map(([race, disp]) => (
            <div key={race} style={{ marginBottom: '0.4rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.6875rem', marginBottom: '0.1rem' }}>
                <span style={{ color: RACE_COLORS[race] ?? '#1B1B1B', fontWeight: 600 }}>
                  {race === 'aian' || race === 'nhpi' ? (
                    <GlossaryTerm glossaryKey={race} style={{ color: 'inherit' }}>
                      {RACE_LABELS[race]}
                    </GlossaryTerm>
                  ) : (
                    RACE_LABELS[race] ?? race
                  )}
                </span>
                <span style={{ color: disp > 0 ? domainColor(disp) : '#00A91C', flexShrink: 0 }}>{disp}%</span>
              </div>
              <div style={{ height: 6, backgroundColor: '#DFE1E2', borderRadius: 3, overflow: 'hidden' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${maxRaceDisp > 0 ? (disp / maxRaceDisp) * 100 : 0}%`,
                    backgroundColor: RACE_COLORS[race] ?? '#71767a',
                    borderRadius: 3,
                  }}
                />
              </div>
            </div>
          ))}
          <div style={{ fontSize: '0.5625rem', color: '#71767a', marginTop: '0.375rem' }}>
            Avg disparity from NE mean (higher = greater gap)
          </div>
        </div>

      </div>
    </div>
  );
}
