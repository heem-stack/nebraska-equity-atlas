'use client';

import { useEffect, useRef, useState } from 'react';
import type { Geometry } from 'geojson';
import { raceSlug, type CanonicalRace } from '@/lib/canonical/race';
import MapLegend, { type MapLegendStop } from '@/components/map-legend';
import MapTooltip from '@/components/map-tooltip';

type CountyFeature = {
  type: 'Feature';
  id?: string | number;
  properties: { FIPS: string; NAME: string; NAMELSAD: string; rate?: number | null };
  geometry: Geometry;
};

type CountyGeoJSON = {
  type: 'FeatureCollection';
  features: CountyFeature[];
};

type CountyDataRow = {
  indicator_id?: string;
  indicator?: string;
  geo_code_long?: string;
  raceth?: string | number;
  value: number | null;
};

interface Props {
  indicatorId: string;
  indicatorName?: string;
  /** Initial race group slug ('black', 'white', etc.); defaults to 'black' */
  raceth?: string;
  /** Unit dimension (lib/canonical/units.ts) for the legend/tooltip values; defaults to 'count'. */
  unit?: string;
}

const BREAK_COLORS = ['#fff5f0', '#fca082', '#fc5d3d', '#d12b1a', '#67000d'];

// Vocabulary matches lib/canonical/race.ts's CanonicalRace exactly — 'all' (not 'total') and
// 'multiracial' (not 'multi'). The old local normalizeRaceth() here had numeric codes 03/05
// swapped (hispanic/aian) relative to the confirmed ground truth (geo_indicators_county_
// allrace.json's own raceth_label field: 03=Hispanic/Latino, 05=American Indian/Alaska
// Native) — raceSlug() is the single verified-correct mapping, shared with results-client.tsx.
const RACE_LABELS: Record<CanonicalRace, string> = {
  all: 'All/Total', black: 'Black', white: 'White', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Multiracial',
};

const RACE_ORDER: CanonicalRace[] = ['all', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];

// Module-level cache so the JSON is only fetched once per page load
let _countyDataPromise: Promise<CountyDataRow[]> | null = null;
function getCountyData(): Promise<CountyDataRow[]> {
  if (!_countyDataPromise) {
    _countyDataPromise = fetch('/data/geo_indicators_county_allrace.json').then(r => r.json());
  }
  return _countyDataPromise;
}

export default function ResultsChoroplethMap({
  indicatorId,
  indicatorName,
  raceth: initialRaceth = 'black',
  unit = 'count',
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import('maplibre-gl').Map | null>(null);
  const geojsonRef = useRef<CountyGeoJSON | null>(null);
  const allRatesRef = useRef<Map<CanonicalRace, Map<string, number>>>(new Map());

  const [hoveredInfo, setHoveredInfo] = useState<{ name: string; value: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeRaceth, setActiveRaceth] = useState<CanonicalRace>(() => raceSlug(initialRaceth));
  const [availableRaceths, setAvailableRaceths] = useState<CanonicalRace[]>([]);
  /** Actual quintile breakpoints (value, color) for the currently-applied rates — drives the
   *  legend's real numeric ranges instead of bare "Q1"–"Q5" labels. */
  const [legendBreaks, setLegendBreaks] = useState<{ value: number; color: string }[]>([]);

  // Load county data and index by {raceth → {fips → value}}
  useEffect(() => {
    getCountyData()
      .then(data => {
        const byRaceth = new Map<CanonicalRace, Map<string, number>>();
        for (const row of data) {
          const id = row.indicator_id ?? row.indicator ?? '';
          if (id !== indicatorId) continue;
          const rt = raceSlug(row.raceth ?? '');
          if (!byRaceth.has(rt)) byRaceth.set(rt, new Map());
          // RES-3: normalize to 5-digit FIPS string to match GeoJSON feature IDs
          const fips = String(row.geo_code_long?.slice(-5) ?? '').padStart(5, '0');
          if (fips.startsWith('31') && row.value != null) {
            byRaceth.get(rt)!.set(fips, row.value);
          }
        }
        allRatesRef.current = byRaceth;
        const available = RACE_ORDER.filter(r => byRaceth.has(r));
        setAvailableRaceths(available);

        const target = raceSlug(initialRaceth);
        const picked = available.includes(target) ? target : (available[0] ?? 'all');
        setActiveRaceth(picked);
        applyRates(byRaceth.get(picked) ?? new Map());
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indicatorId]);

  function applyRates(rates: Map<string, number>) {
    const map = mapRef.current;
    const geojson = geojsonRef.current;
    if (!map || !geojson) return;

    const vals = [...rates.values()].sort((a, b) => a - b);
    const q = (pct: number) =>
      vals.length === 0 ? 0 : vals[Math.min(Math.floor(vals.length * pct), vals.length - 1)];

    const breakColors = BREAK_COLORS.slice(1);
    const stepExpr: unknown[] = ['step', ['to-number', ['get', 'rate'], 0], BREAK_COLORS[0]];
    let prev = -Infinity;
    const appliedBreaks: { value: number; color: string }[] = [];
    [q(0.2), q(0.4), q(0.6), q(0.8)].forEach((v, i) => {
      if (v > prev) { stepExpr.push(v, breakColors[i]); prev = v; appliedBreaks.push({ value: v, color: breakColors[i] }); }
    });
    setLegendBreaks(appliedBreaks);

    const enriched: CountyGeoJSON = {
      ...geojson,
      features: geojson.features.map(f => ({
        ...f,
        // RES-3: normalize GeoJSON FIPS to 5-digit string before lookup
        properties: { ...f.properties, rate: rates.get(String(f.properties.FIPS).padStart(5, '0')) ?? null },
      })),
    };

    function doUpdate() {
      const src = map!.getSource('rcm-counties') as { setData?: (d: unknown) => void } | undefined;
      src?.setData?.(enriched);
      if (map!.getLayer('rcm-fill')) {
        map!.setPaintProperty('rcm-fill', 'fill-color',
          ['case', ['!=', ['get', 'rate'], null], stepExpr, '#d4d4d4'] as never);
      }
    }

    if (map.isStyleLoaded()) doUpdate();
    else map.once('load', doUpdate);
  }

  // Handle race switcher clicks
  function handleRaceSwitch(rt: CanonicalRace) {
    setActiveRaceth(rt);
    applyRates(allRatesRef.current.get(rt) ?? new Map());
  }

  // Initialize MapLibre once
  useEffect(() => {
    if (typeof window === 'undefined' || !containerRef.current) return;
    let map: import('maplibre-gl').Map | null = null;

    async function init() {
      try {
        const maplibre = await import('maplibre-gl');
        // @ts-ignore — CSS side-effect import
        await import('maplibre-gl/dist/maplibre-gl.css');
        if (typeof maplibre.setWorkerUrl === 'function') {
          maplibre.setWorkerUrl('/maplibre-gl-csp-worker.js');
        } else {
          (maplibre as unknown as { workerUrl: string }).workerUrl = '/maplibre-gl-csp-worker.js';
        }

        const geojsonRes = await fetch('/data/nebraska-counties.geojson');
        const geojson: CountyGeoJSON = await geojsonRes.json();
        geojsonRef.current = geojson;

        map = new maplibre.Map({
          container: containerRef.current!,
          style: {
            version: 8,
            sources: {},
            layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f0f4f8' } }],
          },
          bounds: [-104.05, 39.99, -95.3, 43.0],
          fitBoundsOptions: { padding: 16 },
          attributionControl: false,
          scrollZoom: false,
        });
        mapRef.current = map;

        map.on('load', () => {
          if (!map) return;
          map.addSource('rcm-counties', {
            type: 'geojson',
            data: { ...geojson, features: geojson.features.map(f => ({ ...f, properties: { ...f.properties, rate: null } })) },
            promoteId: 'FIPS',
          });
          map.addLayer({
            id: 'rcm-fill', type: 'fill', source: 'rcm-counties',
            paint: {
              'fill-color': '#d4d4d4',
              'fill-opacity': ['case', ['boolean', ['feature-state', 'hovered'], false], 0.95, 0.78],
            },
          });
          map.addLayer({
            id: 'rcm-outline', type: 'line', source: 'rcm-counties',
            paint: { 'line-color': '#6b7280', 'line-width': 0.6 },
          });

          let hoveredFips: string | null = null;
          map.on('mousemove', 'rcm-fill', e => {
            if (!map || !e.features?.length) return;
            const feat = e.features[0];
            const fips = feat.properties?.FIPS;
            if (hoveredFips && hoveredFips !== fips)
              map.setFeatureState({ source: 'rcm-counties', id: hoveredFips }, { hovered: false });
            hoveredFips = fips ?? null;
            if (hoveredFips)
              map.setFeatureState({ source: 'rcm-counties', id: hoveredFips }, { hovered: true });
            const rate = feat.properties?.rate;
            setHoveredInfo({
              name: feat.properties?.NAMELSAD ?? feat.properties?.NAME ?? '',
              value: rate != null ? Number(rate) : null,
            });
            map.getCanvas().style.cursor = 'default';
          });
          map.on('mouseleave', 'rcm-fill', () => {
            if (!map) return;
            if (hoveredFips) map.setFeatureState({ source: 'rcm-counties', id: hoveredFips }, { hovered: false });
            hoveredFips = null;
            setHoveredInfo(null);
            map.getCanvas().style.cursor = '';
          });

          // Apply any rates already loaded (data effect may have run first).
          // BUG-6: if initial race ('black') has no data, fall back to first available race
          const existing = allRatesRef.current.get(activeRaceth) ??
            [...allRatesRef.current.values()].find(m => m.size > 0);
          if (existing?.size) applyRates(existing);
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Map failed to load');
      }
    }

    init();
    return () => { map?.remove(); mapRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error) {
    return <div style={{ padding: '0.375rem', color: '#71767a', fontSize: '0.8125rem' }}>Map unavailable: {error}</div>;
  }

  return (
    <div style={{ marginBottom: '1.5rem' }}>
      {/* Race group switcher */}
      {availableRaceths.length > 1 && (
        <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginBottom: '0.5rem', alignItems: 'center' }}>
          <span style={{ fontSize: '0.75rem', color: '#71767A', marginRight: '0.15rem' }}>Show:</span>
          {availableRaceths.map(rt => (
            <button
              key={rt}
              type="button"
              onClick={() => handleRaceSwitch(rt)}
              style={{
                padding: '0.2rem 0.55rem',
                border: `1px solid ${activeRaceth === rt ? '#005EA2' : '#DFE1E2'}`,
                borderRadius: '2px',
                backgroundColor: activeRaceth === rt ? '#005EA2' : '#FFFFFF',
                color: activeRaceth === rt ? '#FFFFFF' : '#1B1B1B',
                cursor: 'pointer',
                fontSize: '0.75rem',
                fontWeight: activeRaceth === rt ? 700 : 400,
              }}
            >
              {RACE_LABELS[rt] ?? rt}
            </button>
          ))}
        </div>
      )}

      {/* Map */}
      <div style={{ position: 'relative' }}>
        <div
          ref={containerRef}
          style={{ width: '100%', height: '260px', borderRadius: '4px', border: '1px solid #DFE1E2', overflow: 'hidden' }}
        />

        {/* Hover tooltip — always shows the value with its unit attached */}
        {hoveredInfo && (
          <MapTooltip name={hoveredInfo.name} value={hoveredInfo.value} unit={unit} />
        )}

        {/* Quintile legend — real numeric ranges in the indicator's own unit, not bare Q1–Q5 */}
        <MapLegend
          title={`${indicatorName || 'Rate'} (quintiles)`}
          unit={unit}
          stops={(() => {
            // Bucket boundaries mirror the MapLibre `step` expression built in applyRates():
            // values below the first break use the base color; each break's own value is the
            // lower bound of its bucket, up to the next break (or open-ended for the last).
            const stops: MapLegendStop[] = [
              { color: BREAK_COLORS[0], max: legendBreaks[0]?.value },
              ...legendBreaks.map((b, i) => ({
                color: b.color,
                min: b.value,
                max: legendBreaks[i + 1]?.value,
              })),
              { color: '#d4d4d4' },
            ];
            return stops;
          })()}
        />
      </div>
    </div>
  );
}
