'use client';

import { useState, useEffect } from 'react';
import { GlossaryTerm } from '@/components/glossary-term';
import { RACE_LABELS } from '@/lib/canonical/race';
import { getIndicatorDirection } from '@/lib/indicator-directions';

interface RaceEntry {
  label: string;
  rate: number | null;
  rr: number | null;
}

interface HeadlineIndicator {
  indicator_id: string;
  domain: string;
  label: string;
  unit: string;
  black: number | null;
  white: number | null;
  rate_ratio: number | null;
  vintage?: string;
  rates_by_race?: Record<string, RaceEntry>;
  /** higher_better | lower_better, when the generator carries it */
  direction?: 'higher_better' | 'lower_better' | 'neutral';
}

interface TopEquityGap {
  indicator_id: string;
  indicator_label: string;
  domain: string;
  black_rate: number;
  white_rate: number;
  rate_ratio: number;
  unit: string;
}

interface HomeStats {
  totalIndicators: number;
  totalDomains: number;
  totalRaceGroups: number;
  totalGeoUnits: number;
  headline_indicators?: HeadlineIndicator[];
  topEquityGaps?: TopEquityGap[];
}

function formatValue(value: number | null, unit: string): string {
  if (value == null) return '—';
  if (unit === 'usd' || unit === 'usd_per_year') return `$${Math.round(value).toLocaleString()}`;
  if (unit === 'percent_0_100') return `${value.toFixed(1)}%`;
  if (unit === 'percent_of_AMI') return `${value.toFixed(1)}%`;
  if (unit === 'rate_per_100k') return value.toFixed(1);
  return Math.round(value).toLocaleString();
}

// Indicators where a LOWER rate is the disparity (homeownership, income) — the opposite
// of poverty/unemployment/uninsured, which also use unit 'percent_0_100' but where a
// HIGHER rate is the disparity. Direction must key off indicator_id, not unit: unit alone
// can't distinguish acs_homeownership_rate (percent_0_100, inverted) from acs_poverty_rate
// (percent_0_100, not inverted).
const INVERTED_INDICATORS = ['acs_homeownership_rate', 'acs_median_household_income'];

/** Color a bar by rate ratio vs state avg. */
function rrColor(rr: number | null, unit: string, indicatorId?: string): string {
  if (rr == null) return '#ccc';
  const isInverted = indicatorId != null && INVERTED_INDICATORS.includes(indicatorId);
  if (isInverted) {
    // income / homeownership — lower is worse
    if (rr <= 0.5) return '#b50909';
    if (rr <= 0.75) return '#d54309';
    if (rr <= 0.9) return '#e5a000';
    if (rr >= 1.1) return '#00a91c';
    return '#6b7280';
  }
  // higher rate = higher disparity for poverty/unemployment/uninsured
  if (rr >= 2.0) return '#b50909';
  if (rr >= 1.5) return '#d54309';
  if (rr >= 1.1) return '#e5a000';
  if (rr <= 0.5) return '#1b4f72';
  return '#6b7280';
}

const RACE_DISPLAY_ORDER = [
  'ne_state_avg',
  'white',
  'black',
  'hispanic',
  'asian',
  'aian',
  'nhpi',
  'multiracial',
  'people_of_color',
  'other',
] as const;

function RaceBarChart({ indicator }: { indicator: HeadlineIndicator }) {
  const { rates_by_race, unit } = indicator;
  if (!rates_by_race) return null;

  const CORE_GROUPS = new Set(['ne_state_avg', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);

  const entries = RACE_DISPLAY_ORDER.map(k => ({
    key: k,
    ...(rates_by_race[k] ?? { label: k, rate: null, rr: null }),
  })).filter(e => e.rate != null || (CORE_GROUPS.has(e.key) && e.key in rates_by_race));

  const isInverted = unit === 'usd';
  const values = entries.map(e => e.rate).filter((v): v is number => v != null);
  const maxVal = values.length ? Math.max(...values) : 1;

  const refRate = rates_by_race['ne_state_avg']?.rate ?? null;

  return (
    <div style={{ marginTop: '0.5rem' }}>
      {entries.map(e => {
        const pct = maxVal > 0 ? Math.min(100, ((e.rate ?? 0) / maxVal) * 100) : 0;
        const isRef = e.key === 'ne_state_avg';
        const barColor = isRef ? '#5c616b' : rrColor(e.rr, unit, indicator.indicator_id);

        return (
          <div
            key={e.key}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.22rem', fontSize: '0.74rem' }}
          >
            <span style={{ width: '5.5rem', flexShrink: 0, color: isRef ? '#3d4551' : '#1b1b1b', fontWeight: isRef ? 600 : 400 }}>
              {e.label}
            </span>
            <div style={{ flex: 1, background: '#eef0f3', borderRadius: '2px', height: '10px', position: 'relative' }}>
              <div
                style={{
                  width: `${pct}%`,
                  background: barColor,
                  height: '100%',
                  borderRadius: '2px',
                  opacity: isRef ? 0.6 : 0.85,
                }}
              />
            </div>
            <span style={{ width: '3.6rem', flexShrink: 0, textAlign: 'right', color: '#3d4551', fontVariantNumeric: 'tabular-nums' }}>
              {formatValue(e.rate, unit)}
            </span>
            {!isRef && e.rr != null && (
              <span
                style={{
                  width: '3rem',
                  flexShrink: 0,
                  textAlign: 'right',
                  color: barColor === '#e5a000' ? '#875300' : barColor === '#00a91c' ? '#0d6e1c' : barColor,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {e.rr.toFixed(2)}×
              </span>
            )}
          </div>
        );
      })}
      <div style={{ fontSize: '0.68rem', color: '#71767a', marginTop: '0.3rem' }}>
        × = <GlossaryTerm glossaryKey="rr">ratio</GlossaryTerm> vs NE State Avg{indicator.vintage ? ` · ${indicator.vintage}` : ''}
      </div>
    </div>
  );
}

export default function HomeStats() {
  const [stats, setStats] = useState<HomeStats | null>(null);

  useEffect(() => {
    // cache: 'no-store' instead of a hand-typed ?v= cache-buster -- the old static string
    // ('?v=20261212') never changed when the underlying data did, so any browser that cached
    // this URL before a content update (e.g. totalRaceGroups 7->9) kept serving the stale
    // response indefinitely, with no way for a normal page load to self-correct.
    fetch('/data/home_stats.json', { cache: 'no-store' })
      .then(r => r.json())
      .then((data: HomeStats) => setStats(data))
      .catch(() => null);
  }, []);

  if (!stats) return null;

  // Indicators and domains come from home_stats.json, which the build refreshes from the indicator registry
  // (distinct ids not superseded or hidden; the 14 canonical domains). The legacy downloads_meta catalog this
  // tile used to sum counted non-subject buckets as domains and disagreed with Search, Help and the copy.
  const totalIndicators = stats.totalIndicators ?? 0;
  const totalDomains = stats.totalDomains ?? 0;

  // 'all' excluded: it's RACE_LABELS' entry for the NE State Avg reference row (the baseline
  // every race group is compared against), not a race/ethnicity group itself. This was a
  // static stats.totalRaceGroups read from home_stats.json -- confirmed by this round's breadth
  // audit as the same class of risk the Geographic Units tile already hit once (a number that
  // happens to be correct today but has no live connection to the data, so a future change to
  // the canonical race table wouldn't be reflected here without someone remembering to hand-edit
  // the JSON again). Switched to the same canonical source lib/canonical/race.ts already is for
  // every other race-group display on the site, matching how Indicators/Domains above are
  // already computed live rather than read from a static count.
  const totalRaceGroups = Object.keys(RACE_LABELS).filter((r) => r !== 'all').length;

  const statTiles = [
    { label: 'Indicators', value: totalIndicators.toLocaleString() },
    { label: 'Domains', value: String(totalDomains) },
    { label: 'Race / Ethnicity Groups', value: String(totalRaceGroups) },
    { label: 'Geographic Units', value: (stats.totalGeoUnits ?? 0).toLocaleString() },
  ];

  const headlines = (stats.headline_indicators ?? []).slice(0, 5);

  return (
    <section style={{ marginTop: '3rem' }}>
      <h2 style={{ marginBottom: '1rem' }}>Nebraska Racial Equity at a Glance</h2>

      {/* Coverage tiles */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '1rem',
          marginBottom: '0.5rem',
        }}
      >
        {statTiles.map(t => (
          <div
            key={t.label}
            style={{
              background: '#f0f4f8',
              border: '1px solid #d9e2ec',
              borderRadius: '6px',
              padding: '1rem',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '1.75rem', fontWeight: 700, color: '#1b1b1b' }}>{t.value}</div>
            <div style={{ fontSize: '0.8rem', color: '#565c65', marginTop: '0.25rem' }}>{t.label}</div>
          </div>
        ))}
      </div>
      <p style={{ fontSize: '0.8rem', color: '#71767a', marginBottom: '2rem' }}>
        These counts match everything available in Search and Downloads. Geographic units include
        Nebraska&apos;s ZIP codes, census tracts, counties, and places.
      </p>

      {/* Headline equity gaps — all race groups */}
      {headlines.length > 0 && (
        <>
          <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.75rem', color: '#3d4551' }}>
            Key Equity Gaps — All Race &amp; Ethnicity Groups
          </h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
              gap: '1rem',
            }}
          >
            {headlines.map(h => (
              <div
                key={h.indicator_id}
                style={{
                  border: '1px solid #dfe1e2',
                  borderLeft: '4px solid #d54309',
                  borderRadius: '4px',
                  padding: '0.875rem 1rem',
                  background: '#fff',
                }}
              >
                <div style={{ fontSize: '0.78rem', color: '#565c65', marginBottom: '0.25rem', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  {h.domain}
                </div>
                <div style={{ fontSize: '0.95rem', fontWeight: 600, color: '#1b1b1b', lineHeight: 1.3, marginBottom: '0.1rem' }}>
                  {h.label}
                </div>
                {h.rates_by_race ? (
                  <RaceBarChart indicator={h} />
                ) : null}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Top Equity Gaps statewide — dynamic, all race groups */}
      {(() => {
        const worstGaps = (stats.headline_indicators ?? [])
          .filter(h => h.rates_by_race)
          .map(h => {
            const entries = Object.entries(h.rates_by_race!)
              .filter(([k]) => k !== 'ne_state_avg')
              .map(([, v]) => v)
              .filter(e => e.rr != null && e.rate != null);
            if (!entries.length) return null;
            // Symmetric-around-1.0 magnitude (max(r,1/r)), matching this panel's own caption
            // below ("how far its Ratio is from 1.0 in either direction") — abs(r-1) alone
            // is NOT symmetric under r -> 1/r and would rank a 1.8x gap above an equally-real
            // 2.5x gap in the opposite direction (0.4 = 1/2.5).
            const magnitude = (r: number) => (r >= 1 ? r : 1 / r);
            // only the ADVERSE side competes: a higher ratio is worse for poverty-type indicators, a lower one for income and homeownership. A group doing
            // far better than average (poverty ratio 0.4) is never the "highest disparity group".
            // direction: the file's own field when it carries one, else the shared direction map (lib/indicator-directions.ts); an indicator whose direction
            // is unknown has no adverse side and is left out of this table rather than guessed
            const dir = h.direction ?? getIndicatorDirection(h.indicator_id);
            if (dir === 'neutral') return null;
            const lowerIsWorse = dir === 'higher_better';
            const adverse = entries.filter((e) => (lowerIsWorse ? (e.rr ?? 1) < 1 : (e.rr ?? 1) > 1));
            if (!adverse.length) return null;
            const worst = adverse.sort((a, b) =>
              magnitude(b.rr ?? 1) - magnitude(a.rr ?? 1)
            )[0];
            return {
              label: h.label,
              domain: h.domain,
              unit: h.unit,
              worstRaceLabel: worst.label,
              worstRate: worst.rate,
              neAvgRate: h.rates_by_race!.ne_state_avg?.rate ?? null,
              rr: worst.rr!,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
          // Same symmetric-magnitude fix as the per-indicator worst-race sort above.
          .sort((a, b) => (b.rr >= 1 ? b.rr : 1 / b.rr) - (a.rr >= 1 ? a.rr : 1 / a.rr));

        if (!worstGaps.length) return null;

        return (
          <>
            <h3 style={{ fontSize: '1rem', fontWeight: 600, marginTop: '2rem', marginBottom: '0.25rem', color: '#3d4551' }}>
              Top Statewide Racial Equity Gaps
            </h3>
            <p style={{ fontSize: '0.8rem', color: '#71767a', marginBottom: '0.75rem' }}>
              For each indicator, the race/ethnicity group furthest from the Nebraska state average, ranked by
              how far its Ratio is from 1.0 in either direction.
            </p>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
                <thead>
                  <tr style={{ background: '#f0f4f8', borderBottom: '2px solid #d9e2ec' }}>
                    <th style={{ textAlign: 'left', padding: '0.5rem 0.75rem', fontWeight: 600 }}>Indicator</th>
                    <th style={{ textAlign: 'left', padding: '0.5rem 0.75rem', fontWeight: 600 }}>Highest Disparity Group</th>
                    <th style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontWeight: 600 }}>Rate</th>
                    <th style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontWeight: 600 }}>NE Avg</th>
                    <th style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontWeight: 600 }}>
                      <GlossaryTerm glossaryKey="rr">Ratio</GlossaryTerm>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {worstGaps.map((row, i) => (
                    <tr key={row.label} style={{ borderBottom: '1px solid #dfe1e2', background: i % 2 === 0 ? '#fff' : '#f9fafb' }}>
                      <td style={{ padding: '0.5rem 0.75rem' }}>
                        <div style={{ fontWeight: 500 }}>{row.label}</div>
                        <div style={{ fontSize: '0.75rem', color: '#565c65', textTransform: 'capitalize' }}>{row.domain}</div>
                      </td>
                      <td style={{ padding: '0.5rem 0.75rem', color: '#1b1b1b' }}>
                        {row.worstRaceLabel}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontVariantNumeric: 'tabular-nums' }}>
                        {formatValue(row.worstRate, row.unit)}
                      </td>
                      <td style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontVariantNumeric: 'tabular-nums', color: '#71767a' }}>
                        {formatValue(row.neAvgRate, row.unit)}
                      </td>
                      <td style={{
                        textAlign: 'right',
                        padding: '0.5rem 0.75rem',
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                        color: row.rr >= 1.5 ? '#b50909' : row.rr <= 0.7 ? '#b50909' : row.rr >= 1.1 ? '#d54309' : '#1b1b1b',
                      }}>
                        {row.rr.toFixed(2)}×
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        );
      })()}
    </section>
  );
}
