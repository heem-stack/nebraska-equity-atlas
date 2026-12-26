'use client';

import { useEffect, useRef, useState } from 'react';
import type { Geometry } from 'geojson';
import { fetchData } from '@/lib/fetch-data';
import { TWO_OR_MORE_RACES_LABEL } from '@/lib/race-label-constants';
// 2026-12-18: reverted back to a nested dynamic import() here (see results-client.tsx's import
// comment for the real story). This component is now a plain static import in results-client.tsx
// (no more next/dynamic(..., { ssr: false }) -- that wrapper itself was the actual bug), so its
// module now DOES get evaluated inside the SSR/edge bundle. maplibre-gl is a browser-only
// WebGL/Canvas library; keeping its import nested inside the useEffect below (which never runs
// during SSR) is what actually keeps it out of the server-side execution path now -- a top-level
// static import here would risk a NEW crash (e.g. a browser-global reference) during SSR instead.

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
}

const RACE_LABELS: Record<string, string> = {
  total: 'All/Total', black: 'Black', white: 'White', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multi: TWO_OR_MORE_RACES_LABEL,
};

const RACE_ORDER = ['total', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multi'];

function normalizeRaceth(rt: string): string {
  // Fixed 2026-12-16: 03/05 were swapped (hispanic/aian) relative to the confirmed ground
  // truth (geo_indicators_county_allrace.json's own raceth_label field: 03=Hispanic/Latino,
  // 05=American Indian/Alaska Native — matches results-client.tsx's RACETH_CODE_MAP, which was
  // always correct). Selecting "Hispanic/Latino" on this map was showing AIAN data and vice
  // versa.
  const numToStr: Record<string, string> = {
    '00': 'total', '01': 'white', '02': 'black', '03': 'hispanic',
    '04': 'asian', '05': 'aian', '06': 'nhpi', '07': 'multi',
  };
  return numToStr[rt] ?? rt;
}

// Map results-client slugs → canonical data keys
function toCanonicalRaceth(slug: string): string {
  const map: Record<string, string> = {
    all: 'total', multiracial: 'multi',
  };
  return map[slug] ?? normalizeRaceth(slug);
}

// Module-level cache so the JSON is only fetched once per page load
let _countyDataPromise: Promise<CountyDataRow[]> | null = null;
function getCountyData(): Promise<CountyDataRow[]> {
  if (!_countyDataPromise) {
    _countyDataPromise = fetchData('/data/geo_indicators_county_allrace.json').then(r => r.json());
  }
  return _countyDataPromise;
}

export default function ResultsChoroplethMap({
  indicatorId,
  indicatorName,
  raceth: initialRaceth = 'black',
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import('maplibre-gl').Map | null>(null);
  const geojsonRef = useRef<CountyGeoJSON | null>(null);
  const allRatesRef = useRef<Map<string, Map<string, number>>>(new Map());

  const [hoveredInfo, setHoveredInfo] = useState<{ name: string; value: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeRaceth, setActiveRaceth] = useState(() => toCanonicalRaceth(initialRaceth));
  const [availableRaceths, setAvailableRaceths] = useState<string[]>([]);
  const [mapReady, setMapReady] = useState(false);
  // Same satellite-view feature as nebraska-map.tsx (Search page map) -- Esri World Imagery,
  // free, no API key, off by default since the choropleth is this widget's whole purpose.
  const [satelliteOn, setSatelliteOn] = useState(false);

  function toggleSatellite() {
    const map = mapRef.current;
    if (!map) return;
    const next = !satelliteOn;
    setSatelliteOn(next);
    map.setLayoutProperty('rcm-satellite', 'visibility', next ? 'visible' : 'none');
    map.setPaintProperty('rcm-fill', 'fill-opacity', [
      'case', ['boolean', ['feature-state', 'hovered'], false], next ? 1.0 : 0.95, next ? 0.9 : 0.78,
    ]);
    map.setPaintProperty('rcm-outline', 'line-width', next ? 1.0 : 0.6);
  }

  // Load county data and index by {raceth → {fips → value}}
  useEffect(() => {
    getCountyData()
      .then(data => {
        const byRaceth = new Map<string, Map<string, number>>();
        for (const row of data) {
          const id = row.indicator_id ?? row.indicator ?? '';
          if (id !== indicatorId) continue;
          const rt = normalizeRaceth(String(row.raceth ?? ''));
          if (!rt) continue;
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

        const target = toCanonicalRaceth(initialRaceth);
        const picked = available.includes(target) ? target : (available[0] ?? 'total');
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

    const breakColors = ['#fca082', '#fc5d3d', '#d12b1a', '#67000d'];
    const stepExpr: unknown[] = ['step', ['to-number', ['get', 'rate'], 0], '#fff5f0'];
    let prev = -Infinity;
    [q(0.2), q(0.4), q(0.6), q(0.8)].forEach((v, i) => {
      if (v > prev) { stepExpr.push(v, breakColors[i]); prev = v; }
    });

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
  function handleRaceSwitch(rt: string) {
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
        // @ts-ignore — CSS side-effect import; already in globals.css; swallow errors from edge env
        await import('maplibre-gl/dist/maplibre-gl.css').catch(() => {});
        if (typeof maplibre.setWorkerUrl === 'function') {
          maplibre.setWorkerUrl('/maplibre-gl-csp-worker.js');
        } else {
          (maplibre as unknown as { workerUrl: string }).workerUrl = '/maplibre-gl-csp-worker.js';
        }

        const geojsonRes = await fetchData('/data/nebraska-counties.geojson');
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
          // Esri's terms require visible attribution whenever the satellite layer can be shown.
          attributionControl: { compact: true },
          scrollZoom: false,
        });
        mapRef.current = map;

        map.on('load', () => {
          if (!map) return;
          setMapReady(true);
          // Satellite imagery, added first so it's the bottom-most layer.
          map.addSource('rcm-satellite', {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            attribution: 'Esri, Maxar, Earthstar Geographics',
          });
          map.addLayer({ id: 'rcm-satellite', type: 'raster', source: 'rcm-satellite', layout: { visibility: 'none' } });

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

        {mapReady && (
          <button
            type="button"
            onClick={toggleSatellite}
            aria-pressed={satelliteOn}
            aria-label={satelliteOn ? 'Switch to map view' : 'Switch to satellite view'}
            style={{
              position: 'absolute',
              top: '0.5rem',
              left: '0.5rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.3rem',
              padding: '0.2rem 0.5rem',
              borderRadius: '3px',
              border: '1px solid #c9d2dc',
              backgroundColor: satelliteOn ? '#162E51' : 'rgba(255,255,255,0.93)',
              color: satelliteOn ? '#FFFFFF' : '#1B1B1B',
              fontSize: '0.7rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <path d="M1.5 5.5L8 1.5l6.5 4-6.5 4-6.5-4z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              <path d="M1.5 10.5L8 14.5l6.5-4" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            </svg>
            {satelliteOn ? 'Map' : 'Satellite'}
          </button>
        )}

        {/* Hover tooltip */}
        {hoveredInfo && (
          <div style={{
            position: 'absolute', bottom: '0.75rem', left: '0.75rem',
            background: 'rgba(255,255,255,0.95)', padding: '0.3rem 0.6rem',
            borderRadius: '3px', fontSize: '0.8125rem', fontWeight: 600,
            border: '1px solid #c9d2dc', pointerEvents: 'none',
          }}>
            {hoveredInfo.name}
            {hoveredInfo.value != null && (
              <span style={{ fontWeight: 400, marginLeft: '0.4rem' }}>
                {Number(hoveredInfo.value).toFixed(1)}
              </span>
            )}
          </div>
        )}

        {/* Quintile legend */}
        <div style={{
          position: 'absolute', bottom: '0.75rem', right: '0.75rem',
          background: 'rgba(255,255,255,0.93)', padding: '0.35rem 0.55rem',
          borderRadius: '3px', fontSize: '0.7rem', border: '1px solid #c9d2dc',
          pointerEvents: 'none', lineHeight: 1.5,
        }}>
          <div style={{ fontWeight: 700, marginBottom: '0.15rem' }}>Rate (quintiles)</div>
          {[
            { color: '#fff5f0', label: 'Q1 (low)' },
            { color: '#fca082', label: 'Q2' },
            { color: '#fc5d3d', label: 'Q3' },
            { color: '#d12b1a', label: 'Q4' },
            { color: '#67000d', label: 'Q5 (high)' },
            { color: '#d4d4d4', label: 'No data' },
          ].map(({ color, label }) => (
            <div key={label} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <span style={{
                display: 'inline-block', width: 11, height: 11, background: color,
                border: '1px solid #aaa', borderRadius: 2, flexShrink: 0,
              }} />
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
