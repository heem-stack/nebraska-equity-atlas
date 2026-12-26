'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { fetchData } from '@/lib/fetch-data';
import { TWO_OR_MORE_RACES_LABEL } from '@/lib/race-label-constants';
import { GlossaryTerm, GlossaryIcon } from '@/components/glossary-term';
import { reiColor, reiTier, worstDomain, parityColor, isRated, notRatedSentence, findReiRow } from '@/lib/rei-tier';

export interface ReiGap { indicator_id: string; label: string; unit?: string; year: string; white: number; black: number; rr: number; n_black?: number | null; n_white?: number | null }

/** value text for a gap row; the unit comes from the indicator registry */
export function gapValue(v: number, unit?: string): string {
  if (unit === 'percent_0_100') return `${Math.round(v * 10) / 10}%`;
  if (unit === 'proportion') return `${Math.round(v * 1000) / 10}%`;
  if (unit === 'usd') return `$${Math.round(v).toLocaleString('en-US')}`;
  if (unit && /per_100k/.test(unit)) return `${Math.round(v * 10) / 10} per 100,000`;
  return `${Math.round(v * 100) / 100}`;
}

/** one row of rei_trend.json: the ACS-indicator REI for one vintage (end year) */
export interface ReiTrendPoint { year: number; rei: number; n_domains: number; comparable: boolean }

interface ReiEntry {
  geo_id: string;
  geo_type: string;
  name?: string;
  /** 'not_rated' rows have rei null and a reason: no score, no tier, no rank */
  status?: 'rated' | 'not_rated';
  rei: number | null;
  reason?: string | null;
  n_domains: number;
  /** parity per domain, 0-100, higher = more equitable (100 = at parity with, or better than, White) */
  domain_scores: Record<string, number>;
  /** parity per comparison group, 0-100 (same numbers as race_disparity, a deprecated alias that was a misnomer) */
  group_parity?: Record<string, number>;
  race_disparity?: Record<string, number>;
  domains: Record<string, { n_indicators: number }>;
  rei_range?: [number, number] | null;
  rank?: number | null;
  rank_of?: number | null;
  rank_peer?: string | null;
  confidence?: 'ok' | 'low' | null;
  /** not-rated rows: plain-language cause of the missing composite, and the individual Black vs White gaps that pass the reliability rules */
  cause?: 'no_denominator' | 'small_or_suppressed' | 'few_groups' | null;
  gaps?: ReiGap[];
  gaps_unreliable?: number;
  confidence_reasons?: string[];
}

interface Props {
  geo: string;
  /** Domains available for this place in the live data; shown as "N of M" so the snapshot's coverage is explicit. */
  liveDomainCount?: number;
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
  multiracial: TWO_OR_MORE_RACES_LABEL,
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
      <text x={polar(startAngle, r + 6).x} y={polar(startAngle, r + 6).y} textAnchor="middle" fontSize={8} fill="#71767a">0</text>
      <text x={polar(trackEnd, r + 6).x} y={polar(trackEnd, r + 6).y} textAnchor="middle" fontSize={8} fill="#71767a">100</text>
    </svg>
  );
}

export default function ReiScoreCard({ geo, liveDomainCount }: Props) {
  const [entry, setEntry] = useState<ReiEntry | null>(null);
  const [loaded, setLoaded] = useState(false);
  /** how many places of this type the index could rate (computed from the same file, never typed) */
  const [counts, setCounts] = useState<{ rated: number; total: number } | null>(null);
  const [trend, setTrend] = useState<ReiTrendPoint[] | null>(null);

  useEffect(() => {
    fetchData('/data/rei_scores.json')
      .then(r => r.json())
      .then((data: ReiEntry[]) => {
        // exact id only (state, county FIPS, city name); no statewide fallback and no suffix matching
        const row = findReiRow(data, geo);
        setEntry(row);
        if (row) { const same = data.filter((e) => e.geo_type === row.geo_type); setCounts({ rated: same.filter((e) => isRated(e)).length, total: same.length }); }
        setLoaded(true);
        if (row && row.status !== 'not_rated') {
          // REI by year (ACS indicators only); optional: the card is complete without it
          fetchData('/data/rei_trend.json').then((r) => r.json()).then((t: { geos?: Record<string, { series: ReiTrendPoint[] }> }) => setTrend(t.geos?.[row.geo_id]?.series ?? null)).catch(() => setTrend(null));
        }
      })
      .catch(() => setLoaded(true));
  }, [geo]);

  if (!loaded || !entry) return null;

  const panelSt0 = { border: '1px solid #DFE1E2', borderRadius: '4px', backgroundColor: '#FFFFFF', padding: '1rem', marginBottom: '1.5rem' } as CSSProperties;
  if (!isRated(entry)) {
    // Not rated: say so and why. Never a number, a tier or a rank.
    return (
      <div style={panelSt0} role="note" aria-label="Racial Equity Index not rated">
        <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#162E51', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>
          <GlossaryTerm glossaryKey="rei">REI-NE — Race Equity Index for Nebraska</GlossaryTerm>
        </div>
        <div style={{ fontSize: '1rem', fontWeight: 700, color: '#3D4551' }}>Not rated: insufficient data</div>
        <p style={{ fontSize: '0.8125rem', color: '#3D4551', margin: '0.25rem 0 0' }}>
          {notRatedSentence(entry)} A score is shown only when at least two domains each have at least two indicators with
          race-specific values that are not suppressed and rest on at least 100 people.
          {counts && entry.geo_type !== 'state' ? ` Under this rule ${counts.rated} of ${counts.total} Nebraska ${entry.geo_type === 'county' ? 'counties' : 'places'} in the index can be rated.` : ''}
        </p>
        {entry.gaps && entry.gaps.length > 0 && (
          <div style={{ marginTop: '0.5rem' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#565C65', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.25rem' }}>Verified Black–White gaps in this place</div>
            <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.8125rem', color: '#1B1B1B' }}>
              {entry.gaps.map((g) => (
                <li key={g.indicator_id}>
                  {g.label} ({g.year}): Black {gapValue(g.black, g.unit)} vs White {gapValue(g.white, g.unit)}
                  {' — '}{g.rr > 1.0001 ? `Black residents are ${g.rr.toFixed(2)}× worse off than White residents` : 'Black residents are at or better than White residents'}
                  {g.n_black != null ? `; ${g.n_black.toLocaleString('en-US')} Black residents in the estimate` : ''}
                </li>
              ))}
            </ul>
            <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
              Each gap is shown only when both values are published, not suppressed, and based on at least 100 people{entry.gaps_unreliable ? `; ${entry.gaps_unreliable} other Black–White comparison${entry.gaps_unreliable === 1 ? '' : 's'} here could not be verified and ${entry.gaps_unreliable === 1 ? 'is' : 'are'} not shown` : ''}.
            </div>
          </div>
        )}
        {(!entry.gaps || entry.gaps.length === 0) && <p style={{ fontSize: '0.75rem', color: '#565C65', margin: '0.375rem 0 0' }}>The Results tables below still list every published value, with suppressed cells marked.</p>}
      </div>
    );
  }

  const rei = entry.rei;
  const color = reiColor(rei, entry.domain_scores);
  const tier = reiTier(rei, entry.domain_scores);
  const worst = worstDomain(entry.domain_scores);

  const domainEntries = Object.entries(entry.domain_scores)
    .map(([d, parity]) => ({ domain: d, equity: Math.round(parity) }))
    .sort((a, b) => a.equity - b.equity);

  // group parity: 100 = at or better than White; lower = larger shortfall. Sorted worst first.
  const raceEntries = Object.entries(entry.group_parity ?? entry.race_disparity ?? {})
    .map(([race, parity]) => [race, Math.round(parity)] as [string, number])
    .sort((a, b) => a[1] - b[1])
    .slice(0, 7);
  const range = entry.rei_range;
  const rangeText = range && Math.round(range[0]) !== Math.round(range[1]) ? `${Math.round(range[0])}–${Math.round(range[1])}` : null;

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
          <div style={{ fontSize: '0.75rem', color: '#71767a', marginTop: '0.25rem' }}>
            100 = parity with White · {entry.n_domains} domain{entry.n_domains !== 1 ? 's' : ''}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.2rem', flexWrap: 'wrap' }}>
            {/* Names the real domains in this entry and, when the live data has more, says so
                ("2 of 12") so a partial index never reads as a whole-place verdict. */}
            Based on {entry.n_domains}{liveDomainCount && liveDomainCount > entry.n_domains ? ` of ${liveDomainCount}` : ''} domain{(liveDomainCount ?? entry.n_domains) !== 1 ? 's' : ''} with
            race-by-race data ({domainEntries.map(d => DOMAIN_LABELS[d.domain] ?? d.domain).join(', ')})
            <GlossaryIcon glossaryKey="rei" />
          </div>
          {rangeText && (
            <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
              Range {rangeText} depending on which indicators are available{entry.confidence === 'low' ? ' (low confidence)' : ''}
            </div>
          )}
          {entry.rank != null && entry.rank_of != null && (
            <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
              Rank {entry.rank} of {entry.rank_of} rated {entry.geo_type === 'county' ? 'counties' : 'places'} scored on the same domains (1 = most equitable)
            </div>
          )}
          {tier === 'Mixed equity' && worst && (
            <div role="note" style={{ fontSize: '0.75rem', color: '#3D4551', marginTop: '0.375rem', borderLeft: '3px solid #FDB81E', paddingLeft: '0.5rem', textAlign: 'left' }}>
              The average looks strong, but {DOMAIN_LABELS[worst.domain] ?? worst.domain} scores only {worst.equity}/100.
            </div>
          )}
        </div>

        {/* ── Domain bars ── */}
        <div>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#565C65', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.5rem' }}>
            Domain breakdown
          </div>
          {domainEntries.map(({ domain, equity }) => (
            <div key={domain} style={{ marginBottom: '0.4rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.75rem', marginBottom: '0.1rem' }}>
                <span style={{ color: '#1B1B1B' }}>{DOMAIN_LABELS[domain] ?? domain}</span>
                <span style={{ color: parityColor(equity), fontWeight: 600, flexShrink: 0 }}>{equity}</span>
              </div>
              <div style={{ height: 6, backgroundColor: '#DFE1E2', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${equity}%`, backgroundColor: parityColor(equity), borderRadius: 3 }} />
              </div>
            </div>
          ))}
          <div style={{ fontSize: '0.75rem', color: '#71767a', marginTop: '0.375rem' }}>
            Parity per domain (100 = at parity with White)
          </div>
        </div>

        {/* ── Race disparity ranking ── */}
        <div>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#565C65', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.5rem' }}>
            Group parity vs White
          </div>
          {raceEntries.map(([race, parity]) => (
            <div key={race} style={{ marginBottom: '0.4rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.75rem', marginBottom: '0.1rem' }}>
                <span style={{ color: RACE_COLORS[race] ?? '#1B1B1B', fontWeight: 600 }}>
                  {race === 'aian' || race === 'nhpi' ? (
                    <GlossaryTerm glossaryKey={race} style={{ color: 'inherit' }}>
                      {RACE_LABELS[race]}
                    </GlossaryTerm>
                  ) : (
                    RACE_LABELS[race] ?? race
                  )}
                </span>
                <span style={{ color: parityColor(parity), flexShrink: 0 }}>{parity}</span>
              </div>
              <div style={{ height: 6, backgroundColor: '#DFE1E2', borderRadius: 3, overflow: 'hidden' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${parity}%`,
                    backgroundColor: RACE_COLORS[race] ?? '#71767a',
                    borderRadius: 3,
                  }}
                />
              </div>
            </div>
          ))}
          <div style={{ fontSize: '0.75rem', color: '#71767a', marginTop: '0.375rem' }}>
            Average across indicators (100 = at or better than White; 50 = about twice the White rate of a bad outcome)
          </div>
        </div>

      </div>
      <ReiTrend trend={trend} />
    </div>
  );
}

/** REI by year from the ACS indicators: only the years scored on the same domains as the latest year are drawn and compared; the rest are listed in the table. */
function ReiTrend({ trend }: { trend: ReiTrendPoint[] | null }) {
  if (!trend || trend.length < 2) return null;
  const comp = trend.filter((p) => p.comparable);
  if (comp.length < 2) return null;
  const first = comp[0]; const last = comp[comp.length - 1];
  const W = 220, H = 44, pad = 4;
  const xs = (y: number) => pad + ((y - first.year) / Math.max(1, last.year - first.year)) * (W - 2 * pad);
  const lo = Math.min(...comp.map((p) => p.rei)), hi = Math.max(...comp.map((p) => p.rei));
  const ys = (v: number) => H - pad - ((v - lo) / Math.max(1, hi - lo)) * (H - 2 * pad);
  const d = comp.map((p, i) => `${i ? 'L' : 'M'}${xs(p.year).toFixed(1)} ${ys(p.rei).toFixed(1)}`).join(' ');
  return (
    <div style={{ marginTop: '0.75rem', borderTop: '1px solid #DFE1E2', paddingTop: '0.5rem' }}>
      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#565C65', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.25rem' }}>REI by year (ACS indicators only)</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`REI from ${Math.round(first.rei)} in ${first.year} to ${Math.round(last.rei)} in ${last.year}`}><path d={d} fill="none" stroke="#1B4F8A" strokeWidth={2} /></svg>
        <div style={{ fontSize: '0.8125rem', color: '#1B1B1B' }}>{first.year}: {Math.round(first.rei)} → {last.year}: {Math.round(last.rei)}</div>
      </div>
      <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
        Built only from the ACS 5-year indicators that have a history, on the same {last.n_domains} domains in every year shown; it is not the headline score above, and neighbouring years overlap (each vintage covers five survey years).
      </div>
      <details style={{ marginTop: '0.25rem' }}>
        <summary style={{ fontSize: '0.75rem', color: '#005ea2', cursor: 'pointer' }}>View the years</summary>
        <table style={{ fontSize: '0.75rem', borderCollapse: 'collapse', marginTop: 4 }}>
          <thead><tr><th style={{ textAlign: 'left', padding: '2px 8px' }}>Vintage</th><th style={{ textAlign: 'left', padding: '2px 8px' }}>REI</th><th style={{ textAlign: 'left', padding: '2px 8px' }}>Domains</th><th style={{ textAlign: 'left', padding: '2px 8px' }}>Comparable</th></tr></thead>
          <tbody>{trend.map((p) => (<tr key={p.year}><td style={{ padding: '2px 8px' }}>{p.year - 4}–{p.year}</td><td style={{ padding: '2px 8px' }}>{Math.round(p.rei)}</td><td style={{ padding: '2px 8px' }}>{p.n_domains}</td><td style={{ padding: '2px 8px' }}>{p.comparable ? 'yes' : 'different domains'}</td></tr>))}</tbody>
        </table>
      </details>
    </div>
  );
}
