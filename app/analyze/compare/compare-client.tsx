'use client';

import { useState, useMemo, useEffect, useCallback } from 'react';
import type { IndicatorRow } from '@/lib/types';
import { DOMAIN_OPTIONS } from '@/lib/domain-constants';
import { getIndicatorDirection } from '@/lib/indicator-directions';
import { AlertTriangle } from 'lucide-react';
import RaceBasisNote from '@/components/race-basis-note';
import PrecisionNote from '@/components/precision-note';
import RaceGroupNote from '@/components/race-group-note';
import CoverageNotes from '@/components/coverage-notes';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import { canonicalDomain, canonicalUnit, domainLabel } from '@/lib/data-guards';
import { inferSourceFamily } from '@/lib/reliability';
import { niceTicks } from '@/lib/compare-axis';
import {
  COMPARE_LEVELS, compareCsv, compareVerdict, compareYears, defaultCompareYear, idForYear, formatCompareDiff, formatCompareValue, measureCaption, measureOptionLabels, measuresFor,
  raceColor, raceFullLabel, raceLabel, RACE_ORDER, seriesFor,
  type CatalogEntry, type CompareGeo, type CompareLevel, type CompareRow, type SeriesCell,
} from '@/lib/compare-data';
import CompareChart from './compare-chart';
import IndicatorPicker from './indicator-picker';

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
  return indicatorId.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Groups that are not single race groups never enter the outlier check (a total or a pooled group is not a peer of the rest). */
const NOT_PEERS = new Set(['all', 'ne_state_avg', 'people_of_color', 'unknown', 'other']);

function detectOutliers(cells: SeriesCell[]): Set<string> {
  const peers = cells.filter((c) => c.value != null && !NOT_PEERS.has(c.race));
  if (peers.length < 3) return new Set();
  const nums = peers.map((c) => c.value as number);
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const sd = Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length);
  return new Set(peers.filter((c) => Math.abs((c.value as number) - mean) > 2 * sd).map((c) => c.race));
}

function downloadCsv(csv: string, name: string) {
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `compare_${name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase().slice(0, 60)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

type GeoState = { status: 'loading' } | { status: 'ready'; rows: CompareRow[] } | { status: 'error'; message: string };

interface Props {
  /** rows already in hand (any geography); the loader passes none and supplies `loadGeo` instead */
  data?: IndicatorRow[];
  geoNames?: Record<string, string>;
  /** every geography that has a shard, grouped by level in the pickers */
  geos?: CompareGeo[];
  /** registry indicators that have shard data; without it the list is built from `data` */
  catalog?: CatalogEntry[];
  /** visible registry indicators that exist only in whole-file legacy sources (not in any shard) */
  legacyOnly?: number;
  /** the visible indicators behind `legacyOnly`, by name, so nothing is hidden */
  unavailable?: Array<{ id: string; label: string; domain: string }>;
  /** series that exist only for pooled areas (several counties combined), named so nothing is hidden: not places, so not comparable here */
  pooledAreaOnly?: Array<{ id: string; label: string; domain: string }>;
  /** fetches the rows of one geography (one shard); without it only `data` is used */
  loadGeo?: (geo: CompareGeo) => Promise<CompareRow[]>;
}

// controls grow to the width of their row (and to the full width of a phone) so no selected label is clipped
const selectStyle = { fontSize: 16, padding: '8px 10px', minHeight: 40, border: '1px solid #c9d2dc', borderRadius: 4, width: '100%', boxSizing: 'border-box' } as const;
const fieldStyle = { flex: '1 1 240px', minWidth: 0 } as const;
const labelStyle = { display: 'block', fontSize: 12, color: '#565c65', marginBottom: 4 } as const;

export default function CompareClient({ data = [], geoNames = {}, geos, catalog, legacyOnly = 0, unavailable = [], pooledAreaOnly = [], loadGeo }: Props) {
  const [geoA, setGeoA] = useState('');
  const [geoB, setGeoB] = useState('');
  const [domain, setDomain] = useState('');
  const [selectedIndicator, setSelectedIndicator] = useState('');
  const [yearChoice, setYearChoice] = useState('');
  const [variantChoice, setVariantChoice] = useState('');
  const [measureChoice, setMeasureChoice] = useState('');
  const [loaded, setLoaded] = useState<Record<string, GeoState>>({});
  // The registry names superseded ids (their cells live under the replacement id): keep them out of the picker.
  const [registry, setRegistry] = useState<Registry | null>(null);
  useEffect(() => {
    let live = true;
    loadIndicatorRegistry().then((r) => { if (live) setRegistry(r); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  // ── geographies ──
  const geoList: CompareGeo[] = useMemo(() => {
    if (geos) return geos;
    const ids = new Set<string>();
    for (const r of data) if (r.geography_id) ids.add(r.geography_id);
    return Array.from(ids).map((id) => ({ id, level: 'county' as CompareLevel, name: geoNames[id] ?? id })).sort((a, b) => a.name.localeCompare(b.name));
  }, [geos, data, geoNames]);
  const geoById = useMemo(() => new Map(geoList.map((g) => [g.id, g])), [geoList]);
  const getGeoName = useCallback((id: string): string => geoById.get(id)?.name ?? geoNames[id] ?? id, [geoById, geoNames]);

  const ensureGeo = useCallback((id: string) => {
    const geo = geoById.get(id);
    if (!id || !loadGeo || !geo) return;
    setLoaded((prev) => (prev[id]?.status === 'ready' || prev[id]?.status === 'loading' ? prev : { ...prev, [id]: { status: 'loading' } }));
    loadGeo(geo).then(
      (rows) => setLoaded((p) => ({ ...p, [id]: { status: 'ready', rows } })),
      (err) => setLoaded((p) => ({ ...p, [id]: { status: 'error', message: err instanceof Error ? err.message : String(err) } })),
    );
  }, [geoById, loadGeo]);
  const retryGeo = (id: string) => { setLoaded((p) => { const n = { ...p }; delete n[id]; return n; }); ensureGeo(id); };

  const rowsByGeo = useMemo(() => {
    const m = new Map<string, CompareRow[]>();
    for (const r of data) { const l = m.get(r.geography_id); if (l) l.push(r); else m.set(r.geography_id, [r]); }
    for (const [id, st] of Object.entries(loaded)) if (st.status === 'ready') m.set(id, st.rows);
    return m;
  }, [data, loaded]);
  const rowsA = useMemo(() => rowsByGeo.get(geoA) ?? [], [rowsByGeo, geoA]);
  const rowsB = useMemo(() => rowsByGeo.get(geoB) ?? [], [rowsByGeo, geoB]);

  // ── domains and indicators ──
  const catalogDomains = useMemo(() => new Set((catalog ?? []).map((e) => e.domain)), [catalog]);
  const availableDomains = useMemo(() => {
    if (catalog) return DOMAIN_OPTIONS.map((o) => (o.value && !catalogDomains.has(o.value) ? { ...o, label: `${o.label} (not available by place)` } : o));
    const domainsInData = new Set(data.map((r) => canonicalDomain(r.domain)).filter(Boolean));
    return DOMAIN_OPTIONS.filter((o) => o.value === '' || domainsInData.has(o.value));
  }, [catalog, catalogDomains, data]);

  const indicators = useMemo<{ value: string; label: string; domain: string }[]>(() => {
    if (catalog) return catalog.filter((e) => !domain || e.domain === domain).map((e) => ({ value: e.id, label: e.label, domain: e.domain }));
    const byId = new Map<string, { label: string; domain: string }>();
    for (const r of data) {
      const d = canonicalDomain(r.domain);
      if (domain && d !== domain) continue;
      if (registry?.get(r.indicator_id)?.supersededBy) continue;
      if (!byId.has(r.indicator_id)) byId.set(r.indicator_id, { label: formatIndicatorLabel(r.indicator_id, r.label), domain: d });
    }
    const seenLabels = new Set<string>();
    const result: { value: string; label: string; domain: string }[] = [];
    for (const [value, v] of byId.entries()) {
      if (seenLabels.has(v.label)) continue;
      seenLabels.add(v.label);
      result.push({ value, label: v.label, domain: v.domain });
    }
    return result.sort((a, b) => a.label.localeCompare(b.label));
  }, [catalog, data, domain, registry]);
  const indicatorGroups = useMemo(() => {
    if (!catalog || domain) return null;
    const g = new Map<string, typeof indicators>();
    for (const i of indicators) { const l = g.get(i.domain); if (l) l.push(i); else g.set(i.domain, [i]); }
    return Array.from(g.entries()).sort((a, b) => domainLabel(a[0]).localeCompare(domainLabel(b[0])));
  }, [catalog, domain, indicators]);

  const catalogEntry = useMemo(() => catalog?.find((e) => e.id === selectedIndicator), [catalog, selectedIndicator]);
  const indicatorLabel = catalogEntry?.label ?? indicators.find((i) => i.value === selectedIndicator)?.label ?? (selectedIndicator ? registry?.label(selectedIndicator) ?? selectedIndicator : '');
  // an entry may stand for several ids (versions of one question, ACS 5-year / 1-year); the Estimate control picks the variant
  const variants = catalogEntry?.variants ?? [];
  const variant = variants.find((v) => v.key === variantChoice) ?? variants[0];
  const activeIds = useMemo<string[]>(() => (variant ? variant.ids : selectedIndicator ? [selectedIndicator] : []), [variant, selectedIndicator]);

  // ── measure and year ──
  const bothRows = useMemo(() => (geoA === geoB ? rowsA : [...rowsA, ...rowsB]), [rowsA, rowsB, geoA, geoB]);
  const measures = useMemo(() => (selectedIndicator ? measuresFor(bothRows, activeIds) : []), [bothRows, selectedIndicator, activeIds]);
  const measure = measures.includes(measureChoice) ? measureChoice : (measures.includes('') || measures.length === 0 ? '' : measures[0]);
  const years = useMemo(() => (selectedIndicator ? compareYears(bothRows, activeIds, measure) : []), [bothRows, selectedIndicator, activeIds, measure]);
  const year = useMemo(() => {
    const picked = years.find((y) => String(y) === yearChoice);
    return picked ?? (selectedIndicator ? defaultCompareYear(rowsA, rowsB, activeIds, measure) : null);
  }, [years, yearChoice, selectedIndicator, activeIds, rowsA, rowsB, measure]);
  // the id of the entry that holds the chosen year's numbers
  const activeId = useMemo(() => (selectedIndicator ? idForYear(rowsA, rowsB, activeIds, measure, year) : ''), [selectedIndicator, rowsA, rowsB, activeIds, measure, year]);

  // ── series ──
  const seriesA = useMemo(() => seriesFor(rowsA, { geoId: geoA, indicatorId: activeId, measure, year }), [rowsA, geoA, activeId, measure, year]);
  const seriesB = useMemo(() => seriesFor(rowsB, { geoId: geoB, indicatorId: activeId, measure, year }), [rowsB, geoB, activeId, measure, year]);
  const meta = activeId ? registry?.get(activeId, measure || undefined) : undefined;
  const indicatorUnit = useMemo(() => {
    if (meta?.unit) return meta.unit;
    const row = [...rowsA, ...rowsB].find((r) => r.indicator_id === activeId && r.unit);
    return row?.unit ?? '';
  }, [meta, rowsA, rowsB, activeId]);
  const fmt = useCallback((v: number | null | undefined) => formatCompareValue(registry, activeId, measure, v, indicatorUnit), [registry, activeId, measure, indicatorUnit]);
  const axis = useMemo(() => niceTicks(Math.max(0, ...seriesA.cells.map((c) => c.value as number), ...seriesB.cells.map((c) => c.value as number)), 5, Math.min(0, ...seriesA.cells.map((c) => c.value as number), ...seriesB.cells.map((c) => c.value as number))), [seriesA, seriesB]);
  const direction = useMemo(() => (activeId ? getIndicatorDirection(activeId) : 'neutral'), [activeId]);
  const comparable = meta?.comparableAcrossRaces !== false;
  const outliersA = useMemo(() => (comparable ? detectOutliers(seriesA.cells) : new Set<string>()), [comparable, seriesA]);
  const outliersB = useMemo(() => (comparable ? detectOutliers(seriesB.cells) : new Set<string>()), [comparable, seriesB]);
  const hasOutliers = outliersA.size > 0 || outliersB.size > 0;

  const races = useMemo(() => {
    const set = new Set([...seriesA.cells, ...seriesB.cells].map((c) => c.race));
    return RACE_ORDER.filter((r) => set.has(r)).concat(Array.from(set).filter((r) => !RACE_ORDER.includes(r)).sort());
  }, [seriesA, seriesB]);
  const cellOf = (s: { cells: SeriesCell[] }, race: string) => s.cells.find((c) => c.race === race)?.value ?? null;

  const onGeoChange = (which: 'a' | 'b', id: string) => {
    (which === 'a' ? setGeoA : setGeoB)(id);
    ensureGeo(id);
  };
  const levelsForIndicator = catalogEntry?.levels;
  const selectedLevels = new Set([geoById.get(geoA)?.level, geoById.get(geoB)?.level]);

  function geoOptions() {
    if (!geos) return geoList.map((g) => <option key={g.id} value={g.id}>{g.name}</option>);
    return COMPARE_LEVELS.map(({ level, label }) => {
      const group = geoList.filter((g) => g.level === level);
      if (!group.length) return null;
      const off = !!levelsForIndicator && !levelsForIndicator.includes(level) && !selectedLevels.has(level);
      return (
        <optgroup key={level} label={label} disabled={off}>
          {group.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </optgroup>
      );
    });
  }

  const stateOf = (id: string): GeoState | undefined => (id ? loaded[id] : undefined);
  const showSection = !!selectedIndicator && (!!geoA || !!geoB);
  const publishedElsewhere = levelsForIndicator ? COMPARE_LEVELS.filter((l) => levelsForIndicator.includes(l.level)).map((l) => l.label.toLowerCase()).join(', ') : '';

  // a plain render function, not a component: a component declared here would remount (and redraw its chart) on every render
  function renderPanel(id: string, series: { cells: SeriesCell[]; suppressed: SeriesCell[] }, state?: GeoState, key?: string) {
    const name = id ? getGeoName(id) : '(none selected)';
    let body: React.ReactNode;
    if (!id) body = <p style={{ color: '#565c65', fontSize: 13 }}>Choose a geography to compare.</p>;
    else if (state?.status === 'loading') body = <p role="status" style={{ color: '#565c65', fontSize: 13 }}>Loading {name}…</p>;
    else if (state?.status === 'error') {
      body = (
        <div role="alert" style={{ fontSize: 13, color: '#b50909' }}>
          Could not load {name}. <span style={{ color: '#565c65' }}>({state.message})</span>{' '}
          <button type="button" onClick={() => retryGeo(id)} style={{ fontSize: 12, padding: '2px 8px', cursor: 'pointer' }}>Try again</button>
        </div>
      );
    } else if (series.cells.length > 0) {
      body = <CompareChart cells={series.cells} title={indicatorLabel} unit={indicatorUnit} axis={axis} formatValue={(v) => fmt(v)} level={geoById.get(id)?.level ?? null} sourceFamily={inferSourceFamily(meta?.source)} />;
    } else if (series.suppressed.length > 0) {
      body = <p style={{ color: '#565c65', fontSize: 13 }}>Every figure for {name} is suppressed (small sample or wide margin of error), so none is shown.</p>;
    } else {
      body = (
        <p style={{ color: '#565c65', fontSize: 13 }}>
          No published data for {name}{year != null ? ` in ${year}` : ''}.
          {levelsForIndicator && geoById.get(id) && !levelsForIndicator.includes(geoById.get(id)!.level) ? ` This indicator is published for: ${publishedElsewhere}.` : ''}
        </p>
      );
    }
    return (
      <div key={key} style={{ minWidth: 0 }}>
        <h2 style={{ margin: '0 0 0.5rem', fontSize: '0.95rem' }}>{name}</h2>
        {body}
        {id && series.suppressed.length > 0 && series.cells.length > 0 && (
          <p style={{ fontSize: 11, color: '#565c65', margin: '0.25rem 0 0' }}>
            Not published for {series.suppressed.map((c) => c.label).join(', ')}: suppressed (small sample or wide margin of error).
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="container" style={{ padding: 'var(--space-6) var(--space-4)' }}>
      {/* Controls */}
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '1.5rem', alignItems: 'flex-start' }}>
        <div style={fieldStyle}>
          <label htmlFor="cmp-domain" style={labelStyle}>Domain</label>
          <select
            id="cmp-domain"
            value={domain}
            onChange={(e) => { setDomain(e.target.value); setSelectedIndicator(''); setYearChoice(''); setMeasureChoice(''); setVariantChoice(''); }}
            className="cmp-control" style={selectStyle}
          >
            {availableDomains.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div style={{ flex: '3 1 320px', minWidth: 0 }}>
          <label htmlFor="cmp-indicator" style={labelStyle}>Indicator</label>
          <IndicatorPicker
            id="cmp-indicator"
            items={indicators}
            grouped={!!indicatorGroups}
            groupLabel={domainLabel}
            selected={selectedIndicator}
            selectedLabel={indicatorLabel}
            onSelect={(v) => { setSelectedIndicator(v); setYearChoice(''); setMeasureChoice(''); setVariantChoice(''); }}
            placeholder={indicators.length ? `Search ${indicators.length.toLocaleString('en-US')} indicators by name or domain` : 'Search indicators by name or domain'}
          />
        </div>
        <div style={fieldStyle}>
          <label htmlFor="cmp-geo-a" style={labelStyle}>Geography A</label>
          <select id="cmp-geo-a" value={geoA} onChange={(e) => onGeoChange('a', e.target.value)} className="cmp-control" style={selectStyle}>
            <option value="">— select —</option>
            {geoOptions()}
          </select>
        </div>
        <div style={fieldStyle}>
          <label htmlFor="cmp-geo-b" style={labelStyle}>Geography B</label>
          <select id="cmp-geo-b" value={geoB} onChange={(e) => onGeoChange('b', e.target.value)} className="cmp-control" style={selectStyle}>
            <option value="">— select —</option>
            {geoOptions()}
          </select>
        </div>
        {variants.length > 1 && (
          <div style={fieldStyle}>
            <label htmlFor="cmp-variant" style={labelStyle}>Estimate type</label>
            <select id="cmp-variant" value={variant?.key ?? ''} onChange={(e) => { setVariantChoice(e.target.value); setYearChoice(''); setMeasureChoice(''); }} className="cmp-control" style={selectStyle}>
              {variants.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
            </select>
          </div>
        )}
        {measures.length > 1 && (
          <div style={fieldStyle}>
            <label htmlFor="cmp-measure" style={labelStyle}>Measure</label>
            <select id="cmp-measure" value={measure} onChange={(e) => setMeasureChoice(e.target.value)} className="cmp-control" style={selectStyle}>
              {measureOptionLabels(measures).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        )}
        {years.length > 1 && (
          <div style={{ flex: '0 1 140px', minWidth: 110 }}>
            <label htmlFor="cmp-year" style={labelStyle}>Year</label>
            <select id="cmp-year" value={year == null ? '' : String(year)} onChange={(e) => setYearChoice(e.target.value)} className="cmp-control" style={selectStyle}>
              {years.map((y) => <option key={String(y)} value={String(y)}>{String(y)}</option>)}
            </select>
          </div>
        )}
      </div>

      {catalog && domain && !catalogDomains.has(domain) && (
        <p role="note" style={{ fontSize: 13, color: '#565c65', margin: '0 0 1rem' }}>
          {domainLabel(domain)} indicators cannot be compared side by side: their published figures cover the United States, metro areas, schools or colleges, not a state, county, city, ZIP code or census tract.
          {' '}Where a file exists you can still download it on the <a className="cmp-tap-link" href="/downloads">Downloads page</a>.
        </p>
      )}
      {catalog && legacyOnly > 0 && !domain && (
        <div style={{ fontSize: 12, color: '#565c65', margin: '-0.75rem 0 1rem' }}>
          <p style={{ margin: 0 }}>
            {catalog.length.toLocaleString('en-US')} indicators are available here. {legacyOnly.toLocaleString('en-US')} more cannot be compared by place: their source covers only the United States, metro areas, schools or colleges, or two source files disagree and no value has been chosen.
            {' '}Files that exist can be downloaded on the <a className="cmp-tap-link" href="/downloads">Downloads page</a>.
          </p>
          {unavailable.length > 0 && (
            <details style={{ marginTop: 4 }}>
              <summary className="cmp-more-summary" style={{ cursor: 'pointer' }}>Which indicators are these?</summary>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {unavailable.map((u) => <li key={u.id}>{u.label} <span style={{ color: '#71767a' }}>({domainLabel(u.domain)})</span></li>)}
              </ul>
            </details>
          )}
        </div>
      )}
      {catalog && pooledAreaOnly.length > 0 && !domain && (
        <div style={{ fontSize: 12, color: '#565c65', margin: '-0.75rem 0 1rem' }}>
          <p style={{ margin: 0 }}>
            {pooledAreaOnly.length.toLocaleString('en-US')} more series exist only for pooled areas (several counties combined, such as Rural Nebraska or Frontier counties), not for any single place, so they are not offered here and no rate ratio, ranking or equity score is made from them.
            {' '}They can be downloaded on the <a className="cmp-tap-link" href="/downloads">Downloads page</a>.
          </p>
          <details style={{ marginTop: 4 }}>
            <summary className="cmp-more-summary" style={{ cursor: 'pointer' }}>Which series are these?</summary>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {pooledAreaOnly.map((u) => <li key={u.id}>{u.label} <span style={{ color: '#71767a' }}>({domainLabel(u.domain)})</span></li>)}
            </ul>
          </details>
        </div>
      )}
      {geoA && geoA === geoB && (
        <p role="note" style={{ fontSize: 12, color: '#565c65', margin: '0 0 1rem' }}>Geography A and Geography B are the same place; choose a different one to see a difference.</p>
      )}

      {/* Charts side by side */}
      {showSection ? (
        <>
          {hasOutliers && (
            <div style={{ background: '#fff8e1', border: '1px solid #f0b429', borderRadius: 4, padding: '0.5rem 0.75rem', marginBottom: '0.75rem', fontSize: 12, color: '#6b4c00', display: 'flex', alignItems: 'flex-start', gap: '0.4rem' }}>
              <AlertTriangle size={14} color="#C05600" strokeWidth={2} style={{ flexShrink: 0, marginTop: '0.05rem' }} />
              One or more race/ethnicity values are statistical outliers (&gt;2 SD from group mean) and may reflect small sample sizes or suppression artifacts. Interpret with caution.
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
            <p style={{ margin: 0, fontSize: 12, color: '#565c65' }}>
              {indicatorLabel}{measureCaption(measure) ? ` — ${measureCaption(measure)}` : ''}{year != null ? `, ${year}` : ''}
            </p>
            <button
              type="button"
              className="cmp-export"
              disabled={races.length === 0}
              onClick={() => {
                const rows = races.map((race) => ({ race: raceLabel(race), a: cellOf(seriesA, race), b: cellOf(seriesB, race) }));
                const nameA = geoA ? getGeoName(geoA) : 'Geography A'; const nameB = geoB ? getGeoName(geoB) : 'Geography B';
                downloadCsv(compareCsv({ indicator: indicatorLabel, year, unit: meta?.unitLabel ?? indicatorUnit, geoA: nameA, geoB: nameB, rows }), `${indicatorLabel}_${year ?? ''}`);
              }}
              style={{ fontSize: 12, padding: '4px 10px', border: '1px solid #c9d2dc', borderRadius: 4, background: '#fff', cursor: races.length ? 'pointer' : 'not-allowed' }}
            >
              ↓ Export CSV
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: '2rem' }}>
            {renderPanel(geoA, seriesA, stateOf(geoA), 'a')}
            {renderPanel(geoB, seriesB, stateOf(geoB), 'b')}
          </div>
        </>
      ) : (
        <p style={{ color: '#565c65', fontSize: 13 }}>
          Select an indicator and at least one geography to view the comparison.
        </p>
      )}

      {selectedIndicator && <RaceBasisNote ids={activeIds} registry={registry} />}
      {selectedIndicator && <PrecisionNote ids={activeIds} registry={registry} />}
      {selectedIndicator && <RaceGroupNote ids={activeIds} registry={registry} />}
      {selectedIndicator && <CoverageNotes ids={activeIds} registry={registry} />}

      {/* Difference table */}
      {selectedIndicator && geoA && geoB && seriesA.cells.length > 0 && seriesB.cells.length > 0 && (
        <div style={{ marginTop: '2rem', overflowX: 'auto' }}>
          <h2 style={{ marginBottom: '0.5rem', fontSize: '0.95rem' }}>Value Comparison</h2>
          <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #dfe1e2' }}>
                {['Race', getGeoName(geoA), getGeoName(geoB), 'Difference (A − B)'].map((h, i) => (
                  <th key={i} scope="col" style={{ textAlign: 'left', padding: '4px 8px', color: '#565c65' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {races.map((race) => {
                const a = cellOf(seriesA, race);
                const b = cellOf(seriesB, race);
                const diffNum = a != null && b != null ? a - b : null;
                // Color and words reflect whether Geo A is actually worse/better off than Geo B on this indicator's own
                // direction, not just the raw sign of (A - B): for a higher_better indicator a positive diff means A is better.
                // a difference that prints as zero ("+0.0 pts") is not "worse" or "better"
                // Only a difference larger than the two margins of error allow is called better or worse (Census 90% rule,
                // compareVerdict); counts, ratios and indices get no verdict; no published margin of error -> marked untested.
                const zeroBelow = 0.5 * 10 ** -(meta?.decimals ?? 2) * (meta?.unit === 'proportion' ? 0.01 : 1);
                const cellA = seriesA.cells.find((c) => c.race === race); const cellB = seriesB.cells.find((c) => c.race === race);
                const rel = { unit: canonicalUnit(meta?.unit ?? indicatorUnit) ?? null, source_family: inferSourceFamily(meta?.source), race, year };
                const verdict = compareVerdict({
                  a, b, moeA: cellA?.moe, moeB: cellB?.moe, direction, comparable, zeroBelow,
                  inputA: { ...rel, geography_level: geoById.get(geoA)?.level ?? null }, inputB: { ...rel, geography_level: geoById.get(geoB)?.level ?? null },
                });
                const aIsWorse = verdict.status === 'worse_a';
                const aIsBetter = verdict.status === 'better_a';
                const untested = (aIsWorse || aIsBetter) && !(verdict as { tested: boolean }).tested;
                return (
                  <tr key={race} style={{ borderBottom: '1px solid #f0f4f8' }}>
                    <th scope="row" style={{ padding: '4px 8px', textAlign: 'left', fontWeight: 400 }} title={raceFullLabel(race)}>
                      <span aria-hidden="true" style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: raceColor(race), marginRight: 6 }} />
                      <span>{raceLabel(race)}</span>
                    </th>
                    <td style={{ padding: '4px 8px' }}>{a == null ? '—' : fmt(a)}</td>
                    <td style={{ padding: '4px 8px' }}>{b == null ? '—' : fmt(b)}</td>
                    <td
                      style={{ padding: '4px 8px', color: aIsWorse ? '#b73a08' : aIsBetter ? '#005ea2' : undefined }}
                      title={`${getGeoName(geoA)} vs ${getGeoName(geoB)}; ${verdict.status === 'not_comparable' ? 'a count, ratio or index has no better or worse between places' : direction === 'neutral' ? 'no equity direction classified for this indicator' : direction.replace('_', ' ')}${verdict.status === 'within_moe' ? `; the difference is smaller than the combined margin of error (${verdict.threshold.toFixed(2)})` : ''}${untested ? '; no margin of error is published for this indicator, so the difference could not be tested' : ''}`}
                    >
                      {diffNum == null ? '—' : formatCompareDiff(registry, activeId, measure, diffNum, indicatorUnit)}
                      {aIsWorse && <small> (worse for A{untested ? ', untested' : ''})</small>}
                      {aIsBetter && <small> (better for A{untested ? ', untested' : ''})</small>}
                      {verdict.status === 'within_moe' && <small> (within margin of error)</small>}
                      {verdict.status === 'not_enough_reliable_data' && <small> (not enough reliable data to compare)</small>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p style={{ fontSize: 11, color: '#565c65', marginTop: 6 }}>A dash means no published estimate: the figure is suppressed (small sample or wide margin of error) or not available. Race and ethnicity groups overlap, so they are never added together. &ldquo;Worse&rdquo; or &ldquo;better&rdquo; is shown only when the difference is larger than the two published margins of error allow (90% confidence); &ldquo;untested&rdquo; means no margin of error is published for that figure.</p>
        </div>
      )}
    </div>
  );
}
