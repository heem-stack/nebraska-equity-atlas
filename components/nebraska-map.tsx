'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Geometry } from 'geojson';

type CountyFeature = {
  type: 'Feature';
  id?: string | number;
  properties: { FIPS: string; NAME: string; NAMELSAD: string; povertyRate?: number | null };
  geometry: Geometry;
};

type CountyGeoJSON = {
  type: 'FeatureCollection';
  features: CountyFeature[];
};

type IndicatorRow = {
  geo_code_long: string;
  raceth: string;
  indicator_id: string;
  value: number | null;
};

// Shared between the zip-fill paint expression and its legend, so the legend swatches can
// never show colors the map isn't actually painting.
const ZIP_GAP_STOPS: { value: number; color: string }[] = [
  { value: 0, color: '#dbeafe' },
  { value: 25, color: '#fef9c3' },
  { value: 50, color: '#fed7aa' },
  { value: 75, color: '#fecaca' },
  { value: 100, color: '#dc2626' },
];
const ZIP_NO_DATA_COLOR = '#e5e5e5';

export default function NebraskaMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [hoveredCounty, setHoveredCounty] = useState<{ name: string; rate: number | null } | null>(null);
  const [hoveredZip, setHoveredZip] = useState<{ zcta: string; gap: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!containerRef.current) return;

    let map: import('maplibre-gl').Map | null = null;

    async function init() {
      try {
        const maplibre = await import('maplibre-gl');
        // @ts-ignore — CSS module import, no type declaration needed
        await import('maplibre-gl/dist/maplibre-gl.css');

        // Required for Cloudflare Pages / static hosting: workers cannot resolve
        // their own bundle via importScripts without an explicit URL.
        if (typeof maplibre.setWorkerUrl === 'function') {
          maplibre.setWorkerUrl('/maplibre-gl-csp-worker.js');
        } else {
          (maplibre as unknown as { workerUrl: string }).workerUrl = '/maplibre-gl-csp-worker.js';
        }

        // Load GeoJSON and county-level indicator data in parallel
        const [res, indRes] = await Promise.all([
          fetch('/data/nebraska-counties.geojson'),
          fetch('/data/geo_indicators_county_allrace.json'),
        ]);
        const geojson: CountyGeoJSON = await res.json();
        const indData: IndicatorRow[] = await indRes.json();

        // Build FIPS → poverty rate lookup (raceth=total, all-population baseline)
        const povertyLookup = new Map<string, number>();
        for (const row of indData) {
          if (row.indicator_id === 'acs5_2022.poverty_rate' && row.raceth === 'total' && row.value != null) {
            povertyLookup.set(row.geo_code_long, row.value);
          }
        }

        // Enrich GeoJSON features with the poverty rate value
        const enrichedGeojson: CountyGeoJSON = {
          ...geojson,
          features: geojson.features.map((f) => ({
            ...f,
            properties: {
              ...f.properties,
              povertyRate: povertyLookup.get(f.properties.FIPS) ?? null,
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
          fitBoundsOptions: { padding: 20 },
          attributionControl: false,
          scrollZoom: false,
        });

        map.on('load', () => {
          if (!map) return;

          // Add all sources
          map.addSource('nebraska-zips', {
            type: 'geojson',
            data: '/data/nebraska-zips.geojson',
          });

          map.addSource('counties', {
            type: 'geojson',
            data: enrichedGeojson,
          });

          // Layer order (bottom to top): zip-fill → zip-outline → county-fill → county-outline
          // ZIP fill: color-coded by equity gap score (0=low, 100=high Black population concentration)
          map.addLayer({
            id: 'zip-fill',
            type: 'fill',
            source: 'nebraska-zips',
            paint: {
              'fill-color': [
                'case',
                ['==', ['get', 'equityGap'], null],
                ZIP_NO_DATA_COLOR,
                [
                  'interpolate',
                  ['linear'],
                  ['get', 'equityGap'],
                  ...ZIP_GAP_STOPS.flatMap((s) => [s.value, s.color]),
                ],
              ],
              'fill-opacity': 0.55,
            },
          });

          map.addLayer({
            id: 'zip-outline',
            type: 'line',
            source: 'nebraska-zips',
            paint: { 'line-color': '#94a3b8', 'line-width': 0.4 },
          });

          // County choropleth: data-driven fill by poverty rate (total population).
          // Higher poverty rate → darker/warmer color to highlight equity concern.
          // Falls back to grey (#d0d0d0) for counties with no data.
          map.addLayer({
            id: 'county-fill',
            type: 'fill',
            source: 'counties',
            paint: {
              'fill-color': [
                'case',
                ['!=', ['get', 'povertyRate'], null],
                [
                  'interpolate',
                  ['linear'],
                  ['to-number', ['get', 'povertyRate'], 0],
                  5,  '#ffffb2',
                  10, '#fecc5c',
                  15, '#fd8d3c',
                  20, '#e31a1c',
                  30, '#800026',
                ],
                '#d0d0d0',
              ],
              'fill-opacity': [
                'case',
                ['boolean', ['feature-state', 'hovered'], false],
                0.90,
                0.70,
              ],
            },
          });

          map.addLayer({
            id: 'county-outline',
            type: 'line',
            source: 'counties',
            paint: {
              'line-color': '#005ea2',
              'line-width': 0.8,
            },
          });

          // Combined click handler: ZIP takes priority over county (more specific geography).
          // Using queryRenderedFeatures prevents both layer handlers firing when county polygons
          // cover the same point as ZIP polygons — which always caused county to win.
          map.on('click', (e) => {
            if (!map) return;
            const features = map.queryRenderedFeatures(e.point, { layers: ['zip-fill', 'county-fill'] });
            if (!features.length) return;
            // Prefer ZIP (more specific geography) over county
            const zipFeature = features.find((f) => f.layer.id === 'zip-fill');
            if (zipFeature) {
              const zcta = zipFeature.properties?.ZCTA5CE20;
              if (zcta) {
                e.originalEvent.stopPropagation();
                router.push('/results?geo=' + encodeURIComponent(zcta) + '&geoType=zcta');
              }
              return;
            }
            // Fall back to county
            const countyFeature = features.find((f) => f.layer.id === 'county-fill');
            if (countyFeature) {
              const fips = countyFeature.properties?.FIPS;
              const name = countyFeature.properties?.NAMELSAD || countyFeature.properties?.NAME;
              if (fips) {
                e.originalEvent.stopPropagation();
                router.push(`/results?geo=${encodeURIComponent(fips)}&geoType=county`);
              } else if (name) {
                e.originalEvent.stopPropagation();
                router.push(`/results?geo=${encodeURIComponent(name)}&geoType=county`);
              }
            }
          });

          map.on('mousemove', 'zip-fill', (e) => {
            if (!map || !e.features?.length) return;
            const feature = e.features[0];
            setHoveredZip({
              zcta: feature.properties?.ZCTA5CE20 ?? '',
              gap: feature.properties?.equityGap ?? null,
            });
            map.getCanvas().style.cursor = 'pointer';
          });

          map.on('mouseleave', 'zip-fill', () => {
            if (map) map.getCanvas().style.cursor = '';
            setHoveredZip(null);
          });

          let hoveredId: string | number | null = null;

          map.on('mousemove', 'county-fill', (e) => {
            if (!map || !e.features?.length) return;
            const feature = e.features[0];
            if (hoveredId !== null) {
              map.setFeatureState({ source: 'counties', id: hoveredId }, { hovered: false });
            }
            hoveredId = feature.id ?? null;
            if (hoveredId !== null) {
              map.setFeatureState({ source: 'counties', id: hoveredId }, { hovered: true });
            }
            setHoveredCounty({
              name: feature.properties?.NAMELSAD ?? '',
              rate: feature.properties?.povertyRate ?? null,
            });
            map.getCanvas().style.cursor = 'pointer';
          });

          map.on('mouseleave', 'county-fill', () => {
            if (!map) return;
            if (hoveredId !== null) {
              map.setFeatureState({ source: 'counties', id: hoveredId }, { hovered: false });
            }
            hoveredId = null;
            setHoveredCounty(null);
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
  }, [router]);

  if (error) {
    return (
      <div className="map-error" style={{ padding: '1rem', color: '#b50909' }}>
        Map unavailable: {error}
      </div>
    );
  }

  return (
    <div className="nebraska-map-wrapper" style={{ position: 'relative' }}>
      <div ref={containerRef} style={{ width: '100%', height: '420px', borderRadius: '4px' }} />
      {(hoveredZip || hoveredCounty) && (
        <div
          style={{
            position: 'absolute',
            bottom: '1rem',
            left: '1rem',
            background: 'rgba(255,255,255,0.9)',
            padding: '0.4rem 0.75rem',
            borderRadius: '3px',
            fontSize: '0.875rem',
            fontWeight: 600,
            border: '1px solid #c9d2dc',
            pointerEvents: 'none',
          }}
        >
          {hoveredZip
            ? `ZIP ${hoveredZip.zcta} — ${hoveredZip.gap != null ? `equity gap score ${hoveredZip.gap}` : 'no data'}`
            : `${hoveredCounty!.name}${hoveredCounty!.rate != null ? ` — ${hoveredCounty!.rate.toFixed(1)}% poverty` : ' — no data'}`}
        </div>
      )}
      {/* Choropleth legends — poverty rate (county) and equity gap (ZIP) */}
      <div
        style={{
          position: 'absolute',
          bottom: '1rem',
          right: '1rem',
          background: 'rgba(255,255,255,0.92)',
          padding: '0.5rem 0.75rem',
          borderRadius: '3px',
          fontSize: '0.75rem',
          border: '1px solid #c9d2dc',
          pointerEvents: 'none',
          lineHeight: 1.6,
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Poverty Rate (all)</div>
        {[
          { color: '#ffffb2', label: '< 10%' },
          { color: '#fecc5c', label: '10–15%' },
          { color: '#fd8d3c', label: '15–20%' },
          { color: '#e31a1c', label: '20–25%' },
          { color: '#800026', label: '> 25%' },
        ].map(({ color, label }) => (
          <div key={label} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <span style={{ display: 'inline-block', width: 14, height: 14, background: color, border: '1px solid #aaa', borderRadius: 2 }} />
            <span>{label}</span>
          </div>
        ))}
        <div style={{ fontWeight: 700, marginTop: '0.5rem', marginBottom: '0.25rem' }}>ZIP Equity Gap Score</div>
        {ZIP_GAP_STOPS.map((s, i) => (
          <div key={s.value} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <span style={{ display: 'inline-block', width: 14, height: 14, background: s.color, border: '1px solid #aaa', borderRadius: 2 }} />
            <span>
              {i === ZIP_GAP_STOPS.length - 1
                ? `${s.value} (highest)`
                : `${s.value}${i === 0 ? ' (lowest)' : ''}–${ZIP_GAP_STOPS[i + 1].value}`}
            </span>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          <span style={{ display: 'inline-block', width: 14, height: 14, background: ZIP_NO_DATA_COLOR, border: '1px solid #aaa', borderRadius: 2 }} />
          <span>No data</span>
        </div>
      </div>
    </div>
  );
}
