'use client';

import { useEffect, useRef, useState } from 'react';
import type { Geometry } from 'geojson';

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

type ZctaFeature = {
  type: 'Feature';
  id?: string | number;
  properties: { GEOID: string; ZCTA5: string; NAME: string; rate?: number | null };
  geometry: Geometry;
};

type ZctaGeoJSON = {
  type: 'FeatureCollection';
  features: ZctaFeature[];
};

interface Props {
  /** Indicator to display county rates for */
  indicatorId: string;
  /** Geography type context (e.g. 'county', 'zcta', 'state') */
  geo: string;
  /** FIPS code of the selected county (if any) — highlighted with a thicker outline */
  geoId?: string;
  /** Race/ethnicity code to show ('02' = Black, '01' = White, etc.); defaults to '02' */
  raceth?: string;
}

/** R5: MapLibre GL JS choropleth map — Nebraska counties colored by equity indicator values.
 *  Quintile color scale (white → dark red), county hover tooltip, selected county outline.
 *  Fetches from API, falls back to static geo_indicators_county_allrace.json. */
export default function NebraskaChoropleths({ indicatorId, geo: _geo, geoId, raceth = '02' }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredInfo, setHoveredInfo] = useState<{ name: string; value: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isZcta = _geo === 'zcta';

  // Treat geoId as a selected county only when it looks like a Nebraska FIPS code
  const selectedFips =
    !isZcta && geoId && /^31\d{3}$/.test(geoId) ? geoId : null;
  // Treat geoId as a selected ZCTA when in ZCTA mode (NE ZIPs start with 68/67/69)
  const selectedZip =
    isZcta && geoId && /^6[789]\d{3}$/.test(geoId) ? geoId : null;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!containerRef.current) return;

    let map: import('maplibre-gl').Map | null = null;

    async function init() {
      try {
        const maplibre = await import('maplibre-gl');
        // @ts-ignore — CSS side-effect import; already in globals.css; swallow errors from edge env
        await import('maplibre-gl/dist/maplibre-gl.css').catch(() => {});

        // Required for Cloudflare Pages static hosting
        if (typeof maplibre.setWorkerUrl === 'function') {
          maplibre.setWorkerUrl('/maplibre-gl-csp-worker.js');
        } else {
          (maplibre as unknown as { workerUrl: string }).workerUrl =
            '/maplibre-gl-csp-worker.js';
        }

        // P2-04: ZCTA path — color by pre-computed equity gap score from equity_gap_by_zcta.json.
        // P2-05: equity_gap_by_zcta.json scores (0–100, pipeline-computed) differ from the live
        // computeEquityGapScoreFromRows result on the results page. The JSON was computed with the
        // full indicator pipeline; the live value uses only the indicators loaded in the browser.
        if (isZcta) {
          const [geojsonRes, scoreRes] = await Promise.all([
            fetch('/data/nebraska-zips.geojson'),
            fetch('/data/equity_gap_by_zcta.json'),
          ]);
          const zctaGeojson: ZctaGeoJSON = await geojsonRes.json();
          const equityScores: Record<string, number> = await scoreRes.json();

          // score=0 means suppressed/no data (see BUG-RURAL-SCORE note in equity-gap.ts)
          const zctaScores = new Map<string, number>();
          for (const [zip, score] of Object.entries(equityScores)) {
            if (score > 0) zctaScores.set(zip, score);
          }

          const zVals = [...zctaScores.values()].sort((a, b) => a - b);
          const zq = (pct: number) => {
            if (zVals.length === 0) return 0;
            return zVals[Math.min(Math.floor(zVals.length * pct), zVals.length - 1)];
          };
          const [zq1, zq2, zq3, zq4] = [zq(0.2), zq(0.4), zq(0.6), zq(0.8)];

          const zEnriched: ZctaGeoJSON = {
            ...zctaGeojson,
            features: zctaGeojson.features.map((f) => ({
              ...f,
              properties: { ...f.properties, rate: zctaScores.get(f.properties.GEOID) ?? null },
            })),
          };

          map = new maplibre.Map({
            container: containerRef.current!,
            style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f0f4f8' } }] },
            bounds: [-104.05, 39.99, -95.3, 43.0],
            fitBoundsOptions: { padding: 16 },
            attributionControl: false,
            scrollZoom: false,
          });

          map.on('load', () => {
            if (!map) return;
            // Build strictly ascending step stops — MapLibre requires monotonically increasing values
            const zBreakColors = ['#fca082', '#fc5d3d', '#d12b1a', '#67000d'];
            const zStepExpr: any[] = ['step', ['to-number', ['get', 'rate'], 0], '#fff5f0'];
            let zPrev = -Infinity;
            [zq1, zq2, zq3, zq4].forEach((v, i) => {
              if (v > zPrev) { zStepExpr.push(v, zBreakColors[i]); zPrev = v; }
            });
            map.addSource('choropleth-zctas', { type: 'geojson', data: zEnriched, promoteId: 'GEOID' });
            map.addLayer({
              id: 'choropleth-fill', type: 'fill', source: 'choropleth-zctas',
              paint: {
                'fill-color': ['case', ['!=', ['get', 'rate'], null], zStepExpr, '#d4d4d4'] as any,
                'fill-opacity': ['case', ['boolean', ['feature-state', 'hovered'], false], 0.95, 0.78],
              },
            });
            map.addLayer({ id: 'choropleth-outline', type: 'line', source: 'choropleth-zctas', paint: { 'line-color': '#6b7280', 'line-width': 0.4 } });
            if (selectedZip) {
              map.addLayer({ id: 'choropleth-selected', type: 'line', source: 'choropleth-zctas',
                filter: ['==', ['get', 'GEOID'], selectedZip],
                paint: { 'line-color': '#005ea2', 'line-width': 3 } });
            }
            let hoveredZip: string | null = null;
            map.on('mousemove', 'choropleth-fill', (e) => {
              if (!map || !e.features?.length) return;
              const feat = e.features[0];
              const zip = feat.properties?.GEOID;
              if (hoveredZip && hoveredZip !== zip) map.setFeatureState({ source: 'choropleth-zctas', id: hoveredZip }, { hovered: false });
              hoveredZip = zip ?? null;
              if (hoveredZip) map.setFeatureState({ source: 'choropleth-zctas', id: hoveredZip }, { hovered: true });
              const rate = feat.properties?.rate;
              setHoveredInfo({ name: `ZIP ${zip ?? ''}`, value: rate != null ? Number(rate) : null });
              map.getCanvas().style.cursor = 'default';
            });
            map.on('mouseleave', 'choropleth-fill', () => {
              if (!map) return;
              if (hoveredZip) map.setFeatureState({ source: 'choropleth-zctas', id: hoveredZip }, { hovered: false });
              hoveredZip = null;
              setHoveredInfo(null);
              map.getCanvas().style.cursor = '';
            });
          });
          return;
        }

        // County path (default)
        // Load county boundaries
        const geojsonRes = await fetch('/data/nebraska-counties.geojson');
        const geojson: CountyGeoJSON = await geojsonRes.json();

        // Build FIPS → rate lookup
        const countyRates = new Map<string, number>();

        // Try live API first (3-second timeout)
        try {
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 3000);
          const apiRes = await fetch(
            `/api/indicators/${encodeURIComponent(indicatorId)}?geo=county&all_counties=true`,
            { signal: ctrl.signal },
          );
          clearTimeout(tid);
          if (apiRes.ok) {
            const apiData = (await apiRes.json()) as Array<{
              geo_code_long: string;
              value: number | null;
            }>;
            for (const row of apiData) {
              const fips = row.geo_code_long?.slice(-5);
              if (fips?.startsWith('31') && row.value != null) {
                countyRates.set(fips, row.value);
              }
            }
          }
        } catch {
          // API unavailable — fall through to static file
        }

        // Fall back: scan static county allrace file for the matching indicator
        if (countyRates.size === 0) {
          try {
            const staticRes = await fetch('/data/geo_indicators_county_allrace.json');
            const staticData = (await staticRes.json()) as Array<{
              indicator_id?: string;
              indicator?: string;
              geo_code_long?: string;
              raceth?: string | number;
              value: number | null;
            }>;
            // Try the requested race group first; fall back to total/all if no data found
            const targetRaceths = [raceth, '00', '0', 'total', 'all'];
            for (const targetRaceth of targetRaceths) {
              if (countyRates.size > 0) break;
              for (const row of staticData) {
                const id = row.indicator_id ?? row.indicator ?? '';
                if (id !== indicatorId) continue;
                const rt = String(row.raceth ?? '');
                if (rt !== targetRaceth) continue;
                const fips = row.geo_code_long?.slice(-5);
                if (fips?.startsWith('31') && row.value != null) {
                  countyRates.set(fips, row.value);
                }
              }
            }
          } catch {
            // No static data — map still renders in grey (graceful fallback)
          }
        }

        // Compute quintile breakpoints from available values
        const vals = [...countyRates.values()].sort((a, b) => a - b);
        const q = (pct: number) => {
          if (vals.length === 0) return 0;
          return vals[Math.min(Math.floor(vals.length * pct), vals.length - 1)];
        };
        // Build strictly ascending step stops — MapLibre requires values to be monotonically increasing
        const breakColors = ['#fca082', '#fc5d3d', '#d12b1a', '#67000d'];
        const stepExpr: any[] = ['step', ['to-number', ['get', 'rate'], 0], '#fff5f0'];
        let prev = -Infinity;
        [q(0.2), q(0.4), q(0.6), q(0.8)].forEach((v, i) => {
          if (v > prev) { stepExpr.push(v, breakColors[i]); prev = v; }
        });

        // Enrich GeoJSON features with rate values
        const enriched: CountyGeoJSON = {
          ...geojson,
          features: geojson.features.map((f) => ({
            ...f,
            properties: {
              ...f.properties,
              rate: countyRates.get(f.properties.FIPS) ?? null,
            },
          })),
        };

        map = new maplibre.Map({
          container: containerRef.current!,
          style: {
            version: 8,
            sources: {},
            layers: [
              {
                id: 'background',
                type: 'background',
                paint: { 'background-color': '#f0f4f8' },
              },
            ],
          },
          bounds: [-104.05, 39.99, -95.3, 43.0],
          fitBoundsOptions: { padding: 16 },
          attributionControl: false,
          scrollZoom: false,
        });

        map.on('load', () => {
          if (!map) return;

          // promoteId lets us use FIPS as the feature ID for feature-state
          map.addSource('choropleth-counties', {
            type: 'geojson',
            data: enriched,
            promoteId: 'FIPS',
          });

          // 5-color quintile fill (white → dark red)
          map.addLayer({
            id: 'choropleth-fill',
            type: 'fill',
            source: 'choropleth-counties',
            paint: {
              'fill-color': ['case', ['!=', ['get', 'rate'], null], stepExpr, '#d4d4d4'] as any,
              'fill-opacity': [
                'case',
                ['boolean', ['feature-state', 'hovered'], false],
                0.95,
                0.78,
              ],
            },
          });

          // County border
          map.addLayer({
            id: 'choropleth-outline',
            type: 'line',
            source: 'choropleth-counties',
            paint: {
              'line-color': '#6b7280',
              'line-width': 0.6,
            },
          });

          // Bold outline for the selected county
          if (selectedFips) {
            map.addLayer({
              id: 'choropleth-selected',
              type: 'line',
              source: 'choropleth-counties',
              filter: ['==', ['get', 'FIPS'], selectedFips],
              paint: {
                'line-color': '#005ea2',
                'line-width': 3,
              },
            });
          }

          // Hover interactions
          let hoveredFips: string | null = null;

          map.on('mousemove', 'choropleth-fill', (e) => {
            if (!map || !e.features?.length) return;
            const feat = e.features[0];
            const fips = feat.properties?.FIPS;
            if (hoveredFips && hoveredFips !== fips) {
              map.setFeatureState(
                { source: 'choropleth-counties', id: hoveredFips },
                { hovered: false },
              );
            }
            hoveredFips = fips ?? null;
            if (hoveredFips) {
              map.setFeatureState(
                { source: 'choropleth-counties', id: hoveredFips },
                { hovered: true },
              );
            }
            const rate = feat.properties?.rate;
            setHoveredInfo({
              name: feat.properties?.NAMELSAD ?? feat.properties?.NAME ?? '',
              value: rate != null ? Number(rate) : null,
            });
            map.getCanvas().style.cursor = 'default';
          });

          map.on('mouseleave', 'choropleth-fill', () => {
            if (!map) return;
            if (hoveredFips) {
              map.setFeatureState(
                { source: 'choropleth-counties', id: hoveredFips },
                { hovered: false },
              );
            }
            hoveredFips = null;
            setHoveredInfo(null);
            map.getCanvas().style.cursor = '';
          });
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Map failed to load');
      }
    }

    init();
    return () => {
      map?.remove();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indicatorId, isZcta, selectedFips, selectedZip]);

  if (error) {
    return (
      <div style={{ padding: '0.375rem', color: '#71767a', fontSize: '0.8125rem' }}>
        Map unavailable: {error}
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', marginBottom: '1.5rem' }}>
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: '260px',
          borderRadius: '4px',
          border: '1px solid #DFE1E2',
          overflow: 'hidden',
        }}
      />

      {/* Hover tooltip */}
      {hoveredInfo && (
        <div
          style={{
            position: 'absolute',
            bottom: '0.75rem',
            left: '0.75rem',
            background: 'rgba(255,255,255,0.95)',
            padding: '0.3rem 0.6rem',
            borderRadius: '3px',
            fontSize: '0.8125rem',
            fontWeight: 600,
            border: '1px solid #c9d2dc',
            pointerEvents: 'none',
          }}
        >
          {hoveredInfo.name}
          {hoveredInfo.value != null && (
            <span style={{ fontWeight: 400, marginLeft: '0.4rem' }}>
              {Number(hoveredInfo.value).toFixed(1)}
            </span>
          )}
        </div>
      )}

      {/* Quintile legend */}
      <div
        style={{
          position: 'absolute',
          bottom: '0.75rem',
          right: '0.75rem',
          background: 'rgba(255,255,255,0.93)',
          padding: '0.35rem 0.55rem',
          borderRadius: '3px',
          fontSize: '0.7rem',
          border: '1px solid #c9d2dc',
          pointerEvents: 'none',
          lineHeight: 1.5,
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: '0.15rem' }}>{isZcta ? 'Equity Gap (quintiles)' : 'Rate (quintiles)'}</div>
        {[
          { color: '#fff5f0', label: 'Q1 (low)' },
          { color: '#fca082', label: 'Q2' },
          { color: '#fc5d3d', label: 'Q3' },
          { color: '#d12b1a', label: 'Q4' },
          { color: '#67000d', label: 'Q5 (high)' },
          { color: '#d4d4d4', label: 'No data' },
        ].map(({ color, label }) => (
          <div key={label} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
            <span
              style={{
                display: 'inline-block',
                width: 11,
                height: 11,
                background: color,
                border: '1px solid #aaa',
                borderRadius: 2,
                flexShrink: 0,
              }}
            />
            <span>{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
