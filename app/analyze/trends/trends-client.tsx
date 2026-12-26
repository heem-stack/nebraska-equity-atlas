'use client';

/**
 * TrendsClient — line chart showing values over vintage_year for all race groups.
 *
 * Form: line chart — job is CHANGE OVER TIME (connected dots per series).
 * Color: categorical, fixed order from RACE_COLORS (never cycled, never rank-based).
 * Marks: 2px lines, ≥8px circle markers, hover crosshair+tooltip.
 */

import { useState, useMemo, useId, useEffect } from 'react';
import type { IndicatorRow } from '@/lib/types';
import { RACE_COLORS } from '@/lib/types';
import { TWO_OR_MORE_RACES_LABEL } from '@/lib/race-label-constants';
import RaceBasisNote from '@/components/race-basis-note';
import PrecisionNote from '@/components/precision-note';
import RaceGroupNote from '@/components/race-group-note';
import CoverageNotes from '@/components/coverage-notes';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { fetchData } from '@/lib/fetch-data';
import { loadCellAvailability, groupsWithoutLine, type AvailabilityData } from '@/lib/cell-availability';
import { publishedValue, canonicalDomain, domainLabel as guardDomainLabel } from '@/lib/data-guards';
import HP2030_RAW from '@/public/data/hp2030_benchmarks.json';

const IND_TO_HP2030_KEY: Record<string, string> = {
  'acs5_2024.poverty_rate': 'economics.acs_ne_poverty_rate_black_vs_white_2023',
  'acs5_2024.poverty': 'economics.acs_ne_poverty_rate_black_vs_white_2023',
  'acs5_2024.uninsured': 'health.acs_ne_uninsured_black_vs_white_nh_2023',
  'acs5_2024.homeownership': 'economics.homeownership_2023',
  'acs5_2024.bachelors_or_higher': 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023',
  'acs5_2024.bachelor_s_or_higher_25': 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023',
  'acs5_2024.broadband_subscription': 'infrastructure.acs_ne_broadband_subscription_2023',
  'economics.hmda_home_purchase_denial_race_2024': 'economics.hmda_ne_2023_denial_rate_black_vs_white',
  'social_justice.vera_ne_jail_population_black_vs_white': 'social_justice.vera_ne_jail_population_black_vs_white',
  'civic.voter_registration': 'civic.voter_registration',
  'civic.voter_turnout': 'civic.voter_turnout',
  'health.usda_lila_black_share': 'health.usda_lila_black_share',
  'health.hud_pit_ne_black_homelessness_rate': 'health.hud_pit_ne_black_homelessness_rate',
};

const RACE_LABELS: Record<string, string> = {
  ne_state_avg: 'NE State Avg',
  black: 'Black', white: 'White', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: TWO_OR_MORE_RACES_LABEL,
};

const domainLabel = guardDomainLabel;

function idToLabel(id: string): string {
  const segment = id.includes('.') ? id.split('.').slice(1).join('.') : id;
  return segment
    .replace(/[_.-]/g, ' ')
    .replace(/\b(ne|acs|bls|fbi|hud|cdc|acs5|usda|hmda|vera|naep|sahie)\b/gi, s => s.toUpperCase())
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim();
}

const RACE_ORDER = ['ne_state_avg', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];

function normalizeRace(r: string): string {
  if (r === 'TOT' || r === 'total' || r === 'Total' || r === '00' || r === 'ne_state_avg') return 'ne_state_avg';
  if (r === 'B' || r === 'BLA' || r === 'black') return 'black';
  if (r === 'W' || r === 'WNH' || r === 'WHI' || r === 'white') return 'white';
  if (r === 'H' || r === 'HIS' || r === 'hispanic') return 'hispanic';
  if (r === 'A' || r === 'ASN' || r === 'asian') return 'asian';
  if (r === 'AIAN' || r === 'AI' || r === 'aian') return 'aian';
  if (r === 'NHPI' || r === 'nhpi') return 'nhpi';
  if (r === 'MR' || r === 'multiracial') return 'multiracial';
  return r.toLowerCase();
}

interface Props { data: IndicatorRow[] }

const W = 580, H = 300;
const PAD = { left: 48, right: 16, top: 36, bottom: 48 };

export default function TrendsClient({ data }: Props) {
  const [domain, setDomain] = useState('');
  const [indicatorId, setIndicatorId] = useState('');
  const [tooltip, setTooltip] = useState<{ x: number; y: number; year: number; series: Array<{ race: string; value: number }> } | null>(null);
  const clipId = useId();
  // The registry names superseded ids (their cells live under the replacement id): keep them out of the picker.
  const [registry, setRegistry] = useState<Registry | null>(null);
  // why a group has no line (suppressed by the source for small numbers, not published ...): the pipeline's availability files
  const [availability, setAvailability] = useState<AvailabilityData | null>(null);
  useEffect(() => {
    let live = true;
    loadCellAvailability((u) => fetchData(u).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })).then((a) => { if (live) setAvailability(a); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    loadIndicatorRegistry().then(r => { if (live) setRegistry(r); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  // Only list domains that have at least one indicator with 2+ vintage years — same reasoning
  // as the `indicators` filter below: a domain whose every indicator is single-year would
  // otherwise offer a seemingly normal domain filter that always empties the indicator list.
  const domainOptions = useMemo(() => {
    const yearsByIndicator = new Map<string, Set<number>>();
    const domainByIndicator = new Map<string, string>();
    for (const r of data) {
      if (!r.domain) continue;
      if (registry?.get(r.indicator_id)?.supersededBy) continue;
      if (!domainByIndicator.has(r.indicator_id)) domainByIndicator.set(r.indicator_id, canonicalDomain(r.domain));
      if (r.vintage_year == null) continue;
      if (!yearsByIndicator.has(r.indicator_id)) yearsByIndicator.set(r.indicator_id, new Set());
      yearsByIndicator.get(r.indicator_id)!.add(r.vintage_year);
    }
    const s = new Set<string>();
    for (const [id, years] of yearsByIndicator) {
      if (years.size >= 2) s.add(domainByIndicator.get(id)!);
    }
    return Array.from(s).sort((a, b) => domainLabel(a).localeCompare(domainLabel(b)));
  }, [data, registry]);

  // Only list indicators that can actually render a trend (2+ distinct vintage years) —
  // the unfiltered data this page receives also carries ~90 single-vintage-year indicators
  // (and some that share a label with a real multi-year one, e.g. three different ids all
  // labeled "Poverty Rate", only one of which has 2019-2023 coverage); listing those led a
  // user to a guaranteed "No trend to display" dead end with no way to tell, from the label
  // alone, which identically-named option would actually work.
  const indicators = useMemo(() => {
    const yearsByIndicator = new Map<string, Set<number>>();
    const labelByIndicator = new Map<string, string>();
    for (const r of data) {
      if (domain && canonicalDomain(r.domain) !== domain) continue;
      if (registry?.get(r.indicator_id)?.supersededBy) continue;
      if (!labelByIndicator.has(r.indicator_id)) labelByIndicator.set(r.indicator_id, r.label || idToLabel(r.indicator_id));
      if (r.vintage_year == null) continue;
      if (!yearsByIndicator.has(r.indicator_id)) yearsByIndicator.set(r.indicator_id, new Set());
      yearsByIndicator.get(r.indicator_id)!.add(r.vintage_year);
    }
    const result: { value: string; label: string }[] = [];
    for (const [id, years] of yearsByIndicator) {
      if (years.size >= 2) result.push({ value: id, label: labelByIndicator.get(id) ?? idToLabel(id) });
    }
    return result;
  }, [data, domain, registry]);

  const indicatorUnit = useMemo(() => {
    if (!indicatorId) return '';
    return data.find((r) => r.indicator_id === indicatorId && r.unit)?.unit ?? '';
  }, [data, indicatorId]);

  // Build series: race → { year → value }
  const series = useMemo(() => {
    if (!indicatorId) return new Map<string, Map<number, number>>();
    // a suppressed or unreliable cell keeps its raw value in the data but is never plotted
    const rows = data.filter((r) => r.indicator_id === indicatorId && r.vintage_year != null && publishedValue(r, r.unit) != null);
    const map = new Map<string, Map<number, number>>();
    for (const r of rows) {
      const race = normalizeRace((r as unknown as { race_code?: string }).race_code ?? r.race_group ?? '');
      if (!RACE_ORDER.includes(race)) continue;
      if (!map.has(race)) map.set(race, new Map());
      const yr = r.vintage_year!;
      const val = publishedValue(r, r.unit) as number;
      if (!map.get(race)!.has(yr)) map.get(race)!.set(yr, val);
    }
    return map;
  }, [data, indicatorId]);

  const years = useMemo(() => {
    const s = new Set<number>();
    for (const yr of series.values()) for (const y of yr.keys()) s.add(y);
    return Array.from(s).sort();
  }, [series]);

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const allValues = Array.from(series.values()).flatMap((m) => Array.from(m.values()));
  const maxVal = allValues.length ? Math.max(...allValues) * 1.1 : 1;
  const minVal = Math.max(0, (allValues.length ? Math.min(...allValues) * 0.9 : 0));

  function xPos(year: number): number {
    if (years.length <= 1) return PAD.left + plotW / 2;
    return PAD.left + ((year - years[0]) / (years[years.length - 1] - years[0])) * plotW;
  }

  function yPos(val: number): number {
    return PAD.top + plotH - ((val - minVal) / (maxVal - minVal || 1)) * plotH;
  }

  // Returns one path string per contiguous run of years that actually have a value for this
  // race — a gap year breaks the line instead of being bridged by a straight segment, so a
  // missing/suppressed year reads as a visible gap rather than a smooth (fabricated) transition.
  function buildPathSegments(race: string): string[] {
    const segments: string[] = [];
    let current: string[] = [];
    for (const yr of years) {
      const val = series.get(race)?.get(yr);
      if (val == null) {
        if (current.length >= 2) segments.push(current.join(' '));
        current = [];
        continue;
      }
      current.push(`${current.length === 0 ? 'M' : 'L'} ${xPos(yr).toFixed(1)} ${yPos(val).toFixed(1)}`);
    }
    if (current.length >= 2) segments.push(current.join(' '));
    return segments;
  }

  const activeSeries = RACE_ORDER.filter((r) => series.has(r));
  const noLine = useMemo(
    () => (indicatorId ? groupsWithoutLine(availability, indicatorId, 'state', RACE_ORDER.filter((r) => r !== 'ne_state_avg'), new Set(series.keys()), (r) => RACE_LABELS[r] ?? r) : []),
    [availability, indicatorId, series],
  );

  const hp2030Target = useMemo(() => {
    if (!indicatorId) return null;
    const key = IND_TO_HP2030_KEY[indicatorId];
    if (!key) return null;
    // the benchmark file's field is `target` (this read `value`, which does not exist, so the reference line never showed); a parity or U.S. comparison
    // entry is labelled as such, never as an HP2030 objective
    const entry = (HP2030_RAW as unknown as Record<string, { target: number | null; benchmark_type?: string }>)[key];
    if (!entry || entry.target == null || !Number.isFinite(Number(entry.target))) return null;
    const type = entry.benchmark_type ?? 'hp2030';
    return { value: Number(entry.target), label: type === 'parity' ? 'White non-Hispanic' : type === 'national_comparison' ? 'U.S. comparison' : 'HP2030' };
  }, [indicatorId]);

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!years.length || !activeSeries.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    // Find nearest year
    const nearestYear = years.reduce((best, yr) =>
      Math.abs(xPos(yr) - svgX) < Math.abs(xPos(best) - svgX) ? yr : best, years[0]);
    const seriesData = activeSeries
      .map((r) => ({ race: r, value: series.get(r)?.get(nearestYear) }))
      .filter((s): s is { race: string; value: number } => s.value != null);
    if (seriesData.length) {
      setTooltip({ x: e.clientX, y: e.clientY, year: nearestYear, series: seriesData });
    }
  }

  return (
    <div className="container" style={{ padding: 'var(--space-6) var(--space-4)' }}>
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1.5rem', alignItems: 'flex-end' }}>
        <div>
          <label htmlFor="trd-domain" style={{ display: 'block', fontSize: 12, color: '#71767a', marginBottom: 4 }}>Domain</label>
          <select
            id="trd-domain"
            value={domain}
            onChange={(e) => { setDomain(e.target.value); setIndicatorId(''); }}
            style={{ fontSize: 13, padding: '4px 8px', border: '1px solid #c9d2dc', borderRadius: 4 }}
          >
            <option value="">All domains</option>
            {domainOptions.map((d) => <option key={d} value={d}>{domainLabel(d)}</option>)}
          </select>
        </div>
        <div style={{ flex: 1, minWidth: 200 }}>
          <label htmlFor="trd-indicator" style={{ display: 'block', fontSize: 12, color: '#71767a', marginBottom: 4 }}>Indicator</label>
          <select
            id="trd-indicator"
            value={indicatorId}
            onChange={(e) => setIndicatorId(e.target.value)}
            style={{ width: '100%', fontSize: 13, padding: '4px 8px', border: '1px solid #c9d2dc', borderRadius: 4 }}
          >
            <option value="">— select an indicator —</option>
            {indicators.map((i) => <option key={i.value} value={i.value}>{i.label || i.value}</option>)}
          </select>
        </div>
      </div>

      {indicatorId && <RaceBasisNote ids={[indicatorId]} registry={registry} />}
      {indicatorId && <PrecisionNote ids={[indicatorId]} registry={registry} />}
      {indicatorId && <RaceGroupNote ids={[indicatorId]} registry={registry} />}
      {(indicatorId || domain) && <CoverageNotes ids={indicatorId ? [indicatorId] : []} domains={domain ? [domain] : []} registry={registry} />}

      {!indicatorId ? (
        <p style={{ color: '#71767a', fontSize: 13 }}>Select an indicator to view its trend over time.</p>
      ) : years.length < 2 ? (
        <p style={{ color: '#71767a', fontSize: 13 }}>Only one vintage year available for this indicator. No trend to display.</p>
      ) : (
        <div style={{ position: 'relative' }}
             role="img"
             aria-label={`Time series chart for ${indicatorId}`}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            style={{ display: 'block', overflow: 'visible', maxWidth: W }}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setTooltip(null)}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} />
              </clipPath>
            </defs>

            {/* Y grid */}
            {Array.from({ length: 5 }, (_, i) => {
              const val = minVal + (i / 4) * (maxVal - minVal);
              const y = yPos(val);
              return (
                <g key={i}>
                  <line x1={PAD.left} y1={y} x2={PAD.left + plotW} y2={y} stroke="#dfe1e2" strokeWidth={1} />
                  <text x={PAD.left - 4} y={y + 4} textAnchor="end" fontSize={9} fill="#71767a">
                    {val.toFixed(val < 1 ? 2 : 0)}{i === 4 && indicatorUnit ? ` ${indicatorUnit}` : ''}
                  </text>
                </g>
              );
            })}

            {/* X axis labels */}
            {years.map((yr) => (
              <text key={yr} x={xPos(yr)} y={PAD.top + plotH + 16} textAnchor="middle" fontSize={9} fill="#71767a">{yr}</text>
            ))}

            {/* Baselines */}
            <line x1={PAD.left} y1={PAD.top + plotH} x2={PAD.left + plotW} y2={PAD.top + plotH} stroke="#71767a" strokeWidth={1} />
            <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={PAD.top + plotH} stroke="#71767a" strokeWidth={1} />

            {/* Crosshair at hover */}
            {tooltip && (
              <line
                x1={xPos(tooltip.year)}
                y1={PAD.top}
                x2={xPos(tooltip.year)}
                y2={PAD.top + plotH}
                stroke="#c9d2dc"
                strokeWidth={1}
                strokeDasharray="4 2"
              />
            )}

            {/* HP2030 target reference line */}
            {hp2030Target != null && hp2030Target.value >= minVal && hp2030Target.value <= maxVal * 1.05 && (
              <g>
                <line
                  x1={PAD.left} y1={yPos(hp2030Target.value)}
                  x2={PAD.left + plotW} y2={yPos(hp2030Target.value)}
                  stroke="#2e7d32" strokeWidth={1.5} strokeDasharray="6 3"
                />
                <text
                  x={PAD.left + plotW - 2} y={yPos(hp2030Target.value) - 3}
                  textAnchor="end" fontSize={8} fill="#2e7d32"
                >
                  {hp2030Target.label}: {hp2030Target.value}
                </text>
              </g>
            )}

            {/* Lines + markers */}
            {activeSeries.map((race) => {
              const segments = buildPathSegments(race);
              const color = RACE_COLORS[race] ?? '#71767a';
              return (
                <g key={race} clipPath={`url(#${clipId})`}>
                  {segments.map((d, i) => (
                    <path key={i} d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
                  ))}
                  {years.map((yr) => {
                    const val = series.get(race)?.get(yr);
                    if (val == null) return null;
                    return (
                      <circle key={yr} cx={xPos(yr)} cy={yPos(val)} r={5}
                        fill="white" stroke={color} strokeWidth={2} />
                    );
                  })}
                </g>
              );
            })}
          </svg>

          {/* Tooltip */}
          {tooltip && (
            <div
              role="tooltip"
              style={{
                position: 'fixed', left: tooltip.x + 14, top: tooltip.y - 8,
                background: 'white', border: '1px solid #c9d2dc', borderRadius: 4,
                padding: '6px 10px', fontSize: 12, pointerEvents: 'none',
                zIndex: 999, boxShadow: '0 2px 8px rgba(0,0,0,.12)',
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{tooltip.year}</div>
              {tooltip.series.map((s) => (
                <div key={s.race} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: RACE_COLORS[s.race] ?? '#71767a' }} />
                  {RACE_LABELS[s.race] ?? s.race}: <strong>{s.value.toFixed(2)}{indicatorUnit ? ` ${indicatorUnit}` : ''}</strong>
                </div>
              ))}
            </div>
          )}

          {/* Legend */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem', fontSize: 11 }}>
            {activeSeries.map((race) => (
              <span key={race} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ display: 'inline-block', width: 24, height: 3, background: RACE_COLORS[race] ?? '#71767a', borderRadius: 2 }} />
                {RACE_LABELS[race] ?? race}
              </span>
            ))}
          </div>
        </div>
      )}
      {indicatorId && years.length >= 2 && noLine.length > 0 && (
        <ul data-testid="trend-no-line" aria-label="Groups with no line" style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem', fontSize: 12, color: '#565c65', lineHeight: 1.5 }}>
          {noLine.map((g) => <li key={g.race} data-availability={g.kind}><strong>{g.label}:</strong> no line. {g.text}.</li>)}
        </ul>
      )}
    </div>
  );
}
