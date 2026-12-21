'use client';

import { useState, useMemo, useEffect, useCallback } from 'react';
import type { IndicatorRow } from '@/lib/types';
import { RACE_COLORS } from '@/lib/types';
import RaceComparisonChart from '@/components/race-comparison-chart';
import { DOMAIN_OPTIONS } from '@/lib/domain-constants';
import { getIndicatorDirection } from '@/lib/indicator-directions';
import { AlertTriangle } from 'lucide-react';
import RaceBasisNote from '@/components/race-basis-note';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { publishedValue, canonicalDomain } from '@/lib/data-guards';

const RACE_LABELS: Record<string, string> = {
  ne_state_avg: 'NE State Avg',
  black: 'Black', white: 'White', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Multiracial', all: 'Total',
};

const INDICATOR_DISPLAY_NAMES: Record<string, string> = {
  oos_suspension_1: 'Out-of-School Suspension (1 day)',
  oos_suspension_multiple: 'Out-of-School Suspension (Multiple days)',
  iss_suspension: 'In-School Suspension',
  sat_act: 'SAT/ACT Participation',
  algebra1_enrollment: 'Algebra I Enrollment',
  algebra2_enrollment: 'Algebra II Enrollment',
  ap_enrollment: 'AP Enrollment',
  law_referral: 'Law Enforcement Referral',
  restraint_seclusion: 'Restraint / Seclusion',
  specialed_oos_suspension: 'Special Ed OOS Suspension',
  specialed_removal_events: 'Special Ed Removal Events',
  gifted_talented: 'Gifted & Talented',
  expulsion_no_ed: 'Expulsion (No Educational Services)',
  expulsion_rate: 'Expulsion Rate',
  grade_retention: 'Grade Retention',
};

function formatIndicatorLabel(indicatorId: string, rawLabel: string | null | undefined): string {
  if (INDICATOR_DISPLAY_NAMES[indicatorId]) return INDICATOR_DISPLAY_NAMES[indicatorId];
  if (rawLabel) return rawLabel;
  return indicatorId
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface Props {
  data: IndicatorRow[];
  geoNames?: Record<string, string>;
}

function normalizeRaceCode(r: string): string {
  if (r === 'TOT' || r === 'total' || r === 'Total' || r === '00') return 'ne_state_avg';
  if (r === 'all' || r === 'All') return 'ne_state_avg';
  if (r === 'B' || r === 'BLA' || r === 'black') return 'black';
  if (r === '02') return 'black';
  if (r === 'W' || r === 'WNH' || r === 'WHI' || r === 'white') return 'white';
  if (r === '01') return 'white';
  if (r === 'H' || r === 'HIS' || r === 'hispanic') return 'hispanic';
  if (r === '03') return 'hispanic';
  if (r === 'A' || r === 'ASN' || r === 'asian') return 'asian';
  if (r === '04') return 'asian';
  if (r === 'AIAN' || r === 'AI' || r === 'aian') return 'aian';
  if (r === '05') return 'aian';
  if (r === 'NHPI' || r === 'nhpi') return 'nhpi';
  if (r === '06') return 'nhpi';
  if (r === 'MR' || r === 'multi' || r === 'multiracial') return 'multiracial';
  if (r === '07') return 'multiracial';
  return r.toLowerCase();
}

function getRaceLabel(normalized: string, rawLabel?: string): string {
  return RACE_LABELS[normalized] ?? rawLabel ?? normalized;
}

function detectOutliers(values: { race: string; value: number | null }[]): Set<string> {
  const nums = values.filter((v) => v.value != null).map((v) => v.value as number);
  if (nums.length < 3) return new Set();
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const sd = Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length);
  return new Set(
    values.filter((v) => v.value != null && Math.abs((v.value as number) - mean) > 2 * sd).map((v) => v.race)
  );
}

function triggerCsvDownload(rows: { race: string; a: number | null; b: number | null }[], label: string, nameA: string, nameB: string) {
  const header = ['Race', nameA, nameB].join(',');
  const lines = rows.map((r) => [r.race, r.a ?? '', r.b ?? ''].join(','));
  const csv = [header, ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `compare_${label.replace(/\s+/g, '_').toLowerCase()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function CompareClient({ data, geoNames = {} }: Props) {
  const [geoA, setGeoA] = useState('');
  const [geoB, setGeoB] = useState('');
  const [domain, setDomain] = useState('');
  const [selectedIndicator, setSelectedIndicator] = useState('');
  // The registry names superseded ids (their cells live under the replacement id): keep them out of the picker.
  const [registry, setRegistry] = useState<Registry | null>(null);
  useEffect(() => {
    let live = true;
    loadIndicatorRegistry().then(r => { if (live) setRegistry(r); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const getGeoName = useCallback((id: string): string => geoNames[id] ?? id, [geoNames]);

  // Only show domains that exist in the data
  const availableDomains = useMemo(() => {
    const domainsInData = new Set(data.map((r) => canonicalDomain(r.domain)).filter(Boolean));
    return DOMAIN_OPTIONS.filter((o) => o.value === '' || domainsInData.has(o.value));
  }, [data]);

  // Unique geography IDs in the data
  const geoIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of data) if (r.geography_id) set.add(r.geography_id);
    return Array.from(set).sort((a, b) => getGeoName(a).localeCompare(getGeoName(b)));
  }, [data, getGeoName]);

  // Indicators available for selected domain (deduplicated by display label)
  const indicators = useMemo(() => {
    const byId = new Map<string, string>();
    for (const r of data) {
      if (domain && canonicalDomain(r.domain) !== domain) continue;
      if (registry?.get(r.indicator_id)?.supersededBy) continue;
      if (!byId.has(r.indicator_id)) {
        byId.set(r.indicator_id, formatIndicatorLabel(r.indicator_id, r.label));
      }
    }
    const seenLabels = new Set<string>();
    const result: { value: string; label: string }[] = [];
    for (const [value, label] of byId.entries()) {
      if (!seenLabels.has(label)) {
        seenLabels.add(label);
        result.push({ value, label });
      }
    }
    return result.sort((a, b) => a.label.localeCompare(b.label));
  }, [data, domain, registry]);

  // Values for each geo × indicator
  const buildValues = useCallback((geoId: string) => {
    if (!geoId || !selectedIndicator) return [];
    const rows = data.filter((r) => r.geography_id === geoId && r.indicator_id === selectedIndicator);
    return rows.map((r) => {
      const rawCode = (r as unknown as { race_code?: string }).race_code ?? r.race_group ?? '';
      const normalized = normalizeRaceCode(rawCode);
      const rawLabel = (r as unknown as { race_label?: string }).race_label;
      return {
        race: normalized,
        raceLabel: getRaceLabel(normalized, rawLabel),
        // a suppressed or unreliable cell keeps its raw value in the data but is never charted or tabulated
        value: publishedValue(r, r.unit),
        moe: r.moe,
      };
    }).filter((v) => v.value != null);
  }, [data, selectedIndicator]);

  const valuesA = useMemo(() => buildValues(geoA), [buildValues, geoA]);
  const valuesB = useMemo(() => buildValues(geoB), [buildValues, geoB]);
  const indicatorLabel = indicators.find((i) => i.value === selectedIndicator)?.label ?? selectedIndicator;
  const indicatorUnit = useMemo(() => {
    if (!selectedIndicator) return '';
    const row = data.find((r) => r.indicator_id === selectedIndicator && r.unit);
    return row?.unit ?? '';
  }, [data, selectedIndicator]);
  const indicatorDirection = useMemo(
    () => (selectedIndicator ? getIndicatorDirection(selectedIndicator) : 'lower_better'),
    [selectedIndicator]
  );
  const outliersA = useMemo(() => detectOutliers(valuesA), [valuesA]);
  const outliersB = useMemo(() => detectOutliers(valuesB), [valuesB]);
  const hasOutliers = outliersA.size > 0 || outliersB.size > 0;

  return (
    <div className="container" style={{ padding: 'var(--space-6) var(--space-4)' }}>
      {/* Controls */}
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1.5rem', alignItems: 'flex-end' }}>
        <div>
          <label htmlFor="cmp-domain" style={{ display: 'block', fontSize: 12, color: '#71767a', marginBottom: 4 }}>Domain</label>
          <select
            id="cmp-domain"
            value={domain}
            onChange={(e) => { setDomain(e.target.value); setSelectedIndicator(''); }}
            style={{ fontSize: 13, padding: '4px 8px', border: '1px solid #c9d2dc', borderRadius: 4 }}
          >
            {availableDomains.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div style={{ flex: 1, minWidth: 200 }}>
          <label htmlFor="cmp-indicator" style={{ display: 'block', fontSize: 12, color: '#71767a', marginBottom: 4 }}>Indicator</label>
          <select
            id="cmp-indicator"
            value={selectedIndicator}
            onChange={(e) => setSelectedIndicator(e.target.value)}
            style={{ width: '100%', fontSize: 13, padding: '4px 8px', border: '1px solid #c9d2dc', borderRadius: 4 }}
          >
            <option value="">— select an indicator —</option>
            {indicators.map((i) => <option key={i.value} value={i.value}>{i.label || i.value}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="cmp-geo-a" style={{ display: 'block', fontSize: 12, color: '#71767a', marginBottom: 4 }}>Geography A</label>
          <select
            id="cmp-geo-a"
            value={geoA}
            onChange={(e) => setGeoA(e.target.value)}
            style={{ fontSize: 13, padding: '4px 8px', border: '1px solid #c9d2dc', borderRadius: 4 }}
          >
            <option value="">— select —</option>
            {geoIds.map((g) => <option key={g} value={g}>{getGeoName(g)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="cmp-geo-b" style={{ display: 'block', fontSize: 12, color: '#71767a', marginBottom: 4 }}>Geography B</label>
          <select
            id="cmp-geo-b"
            value={geoB}
            onChange={(e) => setGeoB(e.target.value)}
            style={{ fontSize: 13, padding: '4px 8px', border: '1px solid #c9d2dc', borderRadius: 4 }}
          >
            <option value="">— select —</option>
            {geoIds.map((g) => <option key={g} value={g}>{getGeoName(g)}</option>)}
          </select>
        </div>
      </div>

      {/* Charts side by side */}
      {selectedIndicator && (geoA || geoB) ? (
        <>
          {hasOutliers && (
            <div style={{ background: '#fff8e1', border: '1px solid #f0b429', borderRadius: 4, padding: '0.5rem 0.75rem', marginBottom: '0.75rem', fontSize: 12, color: '#6b4c00', display: 'flex', alignItems: 'flex-start', gap: '0.4rem' }}>
              <AlertTriangle size={14} color="#C05600" strokeWidth={2} style={{ flexShrink: 0, marginTop: '0.05rem' }} />
              One or more race/ethnicity values are statistical outliers (&gt;2 SD from group mean) and may reflect small sample sizes or suppression artifacts. Interpret with caution.
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.5rem' }}>
            <button
              type="button"
              onClick={() => {
                const races = Array.from(new Set([...valuesA.map((v) => v.race), ...valuesB.map((v) => v.race)]));
                const rows = races.map((race) => ({
                  race: RACE_LABELS[race] ?? race,
                  a: valuesA.find((v) => v.race === race)?.value ?? null,
                  b: valuesB.find((v) => v.race === race)?.value ?? null,
                }));
                triggerCsvDownload(rows, indicatorLabel, getGeoName(geoA) || 'Geo A', getGeoName(geoB) || 'Geo B');
              }}
              style={{ fontSize: 12, padding: '4px 10px', border: '1px solid #c9d2dc', borderRadius: 4, background: '#fff', cursor: 'pointer' }}
            >
              ↓ Export CSV
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem', flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ marginBottom: '0.5rem', fontSize: '0.95rem' }}>
                {geoA ? getGeoName(geoA) : '(none selected)'}
              </h3>
              {geoA && valuesA.length > 0
                ? <RaceComparisonChart values={valuesA} indicatorLabel={indicatorLabel} unit={indicatorUnit} />
                : <p style={{ color: '#71767a', fontSize: 13 }}>No data for this geography.</p>}
            </div>
            <div>
              <h3 style={{ marginBottom: '0.5rem', fontSize: '0.95rem' }}>
                {geoB ? getGeoName(geoB) : '(none selected)'}
              </h3>
              {geoB && valuesB.length > 0
                ? <RaceComparisonChart values={valuesB} indicatorLabel={indicatorLabel} unit={indicatorUnit} />
                : <p style={{ color: '#71767a', fontSize: 13 }}>No data for this geography.</p>}
            </div>
          </div>
        </>
      ) : (
        <p style={{ color: '#71767a', fontSize: 13 }}>
          Select an indicator and at least one geography to view the comparison.
        </p>
      )}

      {selectedIndicator && <RaceBasisNote ids={[selectedIndicator]} registry={registry} />}

      {/* Difference table */}
      {selectedIndicator && geoA && geoB && valuesA.length > 0 && valuesB.length > 0 && (() => {
        const races = Array.from(new Set([...valuesA.map((v) => v.race), ...valuesB.map((v) => v.race)]));
        return (
          <div style={{ marginTop: '2rem' }}>
            <h3 style={{ marginBottom: '0.5rem', fontSize: '0.95rem' }}>Value Comparison</h3>
            <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid #dfe1e2' }}>
                  {['Race', `${getGeoName(geoA)}${indicatorUnit ? ` (${indicatorUnit})` : ''}`, `${getGeoName(geoB)}${indicatorUnit ? ` (${indicatorUnit})` : ''}`, 'Difference'].map((h) => (
                    <th key={h} style={{ textAlign: 'left', padding: '4px 8px', color: '#71767a' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {races.map((race) => {
                  const a = valuesA.find((v) => v.race === race)?.value ?? null;
                  const b = valuesB.find((v) => v.race === race)?.value ?? null;
                  const diffNum = a != null && b != null ? a - b : null;
                  const diff = diffNum != null ? diffNum.toFixed(2) : 'N/A';
                  // Color reflects whether Geo A is actually worse/better off than Geo B on
                  // this specific indicator's own direction, not just the raw sign of (A - B) —
                  // for a higher_better indicator (e.g. homeownership) a positive diff means A
                  // is doing BETTER, the opposite of what the old fixed red-positive/blue-negative
                  // coloring implied.
                  const aIsWorse = diffNum != null && (indicatorDirection === 'higher_better' ? diffNum < 0 : indicatorDirection === 'lower_better' ? diffNum > 0 : false);
                  const aIsBetter = diffNum != null && (indicatorDirection === 'higher_better' ? diffNum > 0 : indicatorDirection === 'lower_better' ? diffNum < 0 : false);
                  const entryA = valuesA.find((v) => v.race === race);
                  const displayLabel = entryA?.raceLabel ?? (RACE_LABELS[race] ?? race);
                  return (
                    <tr key={race} style={{ borderBottom: '1px solid #f0f4f8' }}>
                      <td style={{ padding: '4px 8px', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: RACE_COLORS[race] ?? '#71767a' }} />
                        {displayLabel}
                      </td>
                      <td style={{ padding: '4px 8px' }}>{a?.toFixed(2) ?? '—'}</td>
                      <td style={{ padding: '4px 8px' }}>{b?.toFixed(2) ?? '—'}</td>
                      <td style={{ padding: '4px 8px', color: aIsWorse ? '#d54309' : aIsBetter ? '#005ea2' : undefined }} title={`${getGeoName(geoA)} vs ${getGeoName(geoB)}; ${indicatorDirection === 'neutral' ? 'no equity direction classified for this indicator' : indicatorDirection.replace('_', ' ')}`}>{diff}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p style={{ fontSize: 11, color: '#71767a', marginTop: 6 }}>A dash means no published estimate: the figure is suppressed (small sample or wide margin of error) or not available.</p>
          </div>
        );
      })()}
    </div>
  );
}
