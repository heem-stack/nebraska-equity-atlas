'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Geometry } from 'geojson';
import { fetchData } from '@/lib/fetch-data';
// Static import, not a nested `await import(...)`: this component is already loaded behind
// next/dynamic(..., { ssr: false }) in app/page.tsx and app/search/page.tsx, so maplibre-gl never
// enters the server/edge bundle either way -- the nested dynamic import was redundant and, on
// Cloudflare's next-on-pages single-worker bundling, produced a webpack async-chunk reference
// ("ReferenceError: async__chunk_7272 is not defined") that fired during SSR on other routes
// bundled into the same Worker (/results, /analyze) even though this component itself never
// renders server-side. Same fix as results-choropleth-map.tsx; see its comment for how this was
// root-caused via `wrangler pages deployment tail` against the live Worker.
import * as maplibre from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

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

const ZIP_GAP_STOPS: { value: number; color: string }[] = [
  { value: 0, color: '#dbeafe' },
  { value: 25, color: '#fef9c3' },
  { value: 50, color: '#fed7aa' },
  { value: 75, color: '#fecaca' },
  { value: 100, color: '#dc2626' },
];
const ZIP_NO_DATA_COLOR = '#e5e5e5';

/**
 * 2026-12-17: root-caused via live Chrome testing (4 clicks at 4 different points, all
 * reproduced) — clicking the map ALWAYS navigated to a ZIP code, never a county, even though
 * the map visually shows ONLY the county poverty-rate choropleth (the ZIP fill layer sits
 * underneath it, at 'fill-opacity': 0.55, fully covered by county-fill's 0.70-0.90 opacity, at
 * every zoom level — there was no zoom-based visibility switch, so it was never actually
 * visible). The click handler's own comment said "ZIP takes priority... more specific
 * geography" — a deliberate choice that never accounted for the ZIP layer being invisible, so
 * every click's RESULT silently disagreed with what the user could see and click on.
 *
 * Fix: show exactly one choropleth layer at a time, switched by zoom, so the legend, the visible
 * colors, and what a click resolves to always agree. ZOOM_THRESHOLD picks the "zoomed into a
 * local area" cutoff; the state fits the view at roughly zoom 6.3-6.6, so 8 is a deliberate
 * step up, not an edge case near the state-wide starting zoom.
 */
const ZOOM_THRESHOLD = 8;

export default function NebraskaMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibre.Map | null>(null);
  const router = useRouter();
  const [hoveredCounty, setHoveredCounty] = useState<{ name: string; rate: number | null } | null>(null);
  const [hoveredZip, setHoveredZip] = useState<{ zcta: string; gap: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  // the vintage the county poverty layer actually is (the rows' own `vintage`, e.g. "2018-2022"): the map never states a year the data does not have
  const [povertyVintage, setPovertyVintage] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'county' | 'zip'>('county');
  // 2026-12-18 (user-requested feature): real aerial imagery toggle, off by default -- the
  // choropleth is the primary content, imagery is a supplementary basemap most users won't need.
  // Esri World Imagery: free, no API key (no .env.local entry needed), standard XYZ raster tiles.
  const [satelliteOn, setSatelliteOn] = useState(false);

  // The choropleth's fill-opacity/line-width were tuned against the flat #f0f4f8 background, not
  // real imagery -- bumped up here when satellite is on so the data stays legible over variable
  // photo colors, restored exactly when it's off.
  function toggleSatellite() {
    const map = mapRef.current;
    if (!map) return;
    const next = !satelliteOn;
    setSatelliteOn(next);
    map.setLayoutProperty('satellite-imagery', 'visibility', next ? 'visible' : 'none');
    map.setPaintProperty('zip-fill', 'fill-opacity', next ? 0.75 : 0.55);
    map.setPaintProperty('county-fill', 'fill-opacity', [
      'case',
      ['boolean', ['feature-state', 'hovered'], false],
      next ? 1.0 : 0.9,
      next ? 0.85 : 0.7,
    ]);
    map.setPaintProperty('county-outline', 'line-width', next ? 1.2 : 0.8);
    map.setPaintProperty('zip-outline', 'line-width', next ? 0.7 : 0.4);
  }

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!containerRef.current) return;

    let map: maplibre.Map | null = null;
    // init() is async and the map is only created after its fetches resolve. Under React Strict Mode the effect runs,
    // cleans up, and runs again before the first map exists, so cleanup found nothing to remove and BOTH runs later built a
    // map in the same container (two canvases, two sets of zoom buttons). A cancelled flag stops the stale run.
    let cancelled = false;

    async function init() {
      try {
        // Required for Cloudflare Pages / static hosting: workers cannot resolve
        // their own bundle via importScripts without an explicit URL.
        // maplibre-gl >= 3 exports setWorkerUrl(); the old `maplibre.workerUrl = ...` fallback this used to carry
        // never ran on the installed v6 and made webpack warn that 'workerUrl' is not exported.
        maplibre.setWorkerUrl('/maplibre-gl-csp-worker.js');

        // Load GeoJSON and county-level indicator data in parallel
        const [res, indRes, zipRes, concRes] = await Promise.all([
          fetchData('/data/nebraska-counties.geojson'),
          fetchData('/data/geo_indicators_county_allrace.json'),
          fetchData('/data/nebraska-zips.geojson'),
          fetchData('/data/zcta_black_population_concentration.json'),
        ]);
        const geojson: CountyGeoJSON = await res.json();
        // ZIP layer: the Black population concentration percentile (0 = no Black residents estimated, null = no estimate), not a disparity or risk score.
        // Both 0 and null get no fill: a ZIP with no estimate is never painted as the lowest class.
        const zipGeo = await zipRes.json() as { features: Array<{ properties: Record<string, unknown> }> };
        const conc = (await concRes.json()) as { zctas: Record<string, { percentile: number | null }> };
        for (const f of zipGeo.features) {
          const z = String(f.properties?.ZCTA5CE20 ?? f.properties?.ZCTA5 ?? '');
          const p = conc.zctas?.[z]?.percentile;
          f.properties = { ...f.properties, blackConcentration: typeof p === 'number' && p > 0 ? p : null };
        }
        const indData: IndicatorRow[] = await indRes.json();
        if (cancelled) return;

        // Build FIPS → poverty rate lookup (raceth=total, all-population baseline)
        const povertyLookup = new Map<string, number>();
        const vintages = new Set<string>();
        for (const row of indData) {
          if (row.indicator_id === 'acs5_2022.poverty_rate' && row.raceth === 'total' && row.value != null) {
            povertyLookup.set(row.geo_code_long, row.value);
            const v = (row as unknown as { vintage?: string }).vintage;
            if (v) vintages.add(String(v).replace('-', '–'));
          }
        }
        if (vintages.size === 1) setPovertyVintage(`ACS ${Array.from(vintages)[0]}`);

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
          // Esri's terms require visible attribution whenever the satellite layer can be shown,
          // so this is on (compact, bottom-right) unconditionally rather than toggled with the
          // layer -- a "sometimes-attributed" map is the wrong failure mode to risk.
          attributionControl: { compact: true },
          scrollZoom: false,
        });
        mapRef.current = map;

        // scrollZoom is off (so scrolling the page doesn't accidentally zoom the map), and
        // double-click-to-zoom is easy to miss, so without a visible control there was no
        // discoverable way to reach the ZIP-level view at all. Top-left, since the legend and
        // hover tooltip already occupy the right/bottom corners.
        map.addControl(new maplibre.NavigationControl({ showCompass: false, showZoom: true }), 'top-left');

        map.on('load', () => {
          if (!map) return;
          setMapLoaded(true);

          // Satellite imagery -- added first so it's the bottom-most layer (choropleth fills
          // draw on top without any beforeId juggling). Off by default; layout.visibility is
          // flipped by the toggle button below via mapRef, not by re-adding the layer.
          map.addSource('satellite-imagery', {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            attribution: 'Esri, Maxar, Earthstar Geographics',
          });
          map.addLayer({
            id: 'satellite-imagery',
            type: 'raster',
            source: 'satellite-imagery',
            layout: { visibility: 'none' },
          });

          // Add all sources
          map.addSource('nebraska-zips', {
            type: 'geojson',
            data: zipGeo as unknown as GeoJSON.FeatureCollection,
          });

          map.addSource('counties', {
            type: 'geojson',
            data: enrichedGeojson,
          });

          // Layer order (bottom to top): zip-fill → zip-outline → county-fill → county-outline
          // ZIP fill: color-coded by the ZIP's Black population concentration percentile (no fill without an estimate)
          map.addLayer({
            id: 'zip-fill',
            type: 'fill',
            source: 'nebraska-zips',
            paint: {
              'fill-color': [
                'case',
                ['==', ['get', 'blackConcentration'], null],
                ZIP_NO_DATA_COLOR,
                [
                  'interpolate', ['linear'], ['get', 'blackConcentration'],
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

          // Show exactly one choropleth at a time, switched by zoom — see ZOOM_THRESHOLD above.
          // queryRenderedFeatures (used by the click handler and by MapLibre's own layer-specific
          // event dispatch, e.g. 'mousemove' bound to a single layer id) excludes layers whose
          // layout.visibility is 'none', so hiding the inactive layer here also makes clicks and
          // hover naturally resolve to only the layer the user can actually see.
          const applyZoomVisibility = () => {
            if (!map) return;
            const isZip = map.getZoom() >= ZOOM_THRESHOLD;
            map.setLayoutProperty('zip-fill', 'visibility', isZip ? 'visible' : 'none');
            map.setLayoutProperty('zip-outline', 'visibility', isZip ? 'visible' : 'none');
            map.setLayoutProperty('county-fill', 'visibility', isZip ? 'none' : 'visible');
            map.setLayoutProperty('county-outline', 'visibility', isZip ? 'none' : 'visible');
            setViewMode(isZip ? 'zip' : 'county');
            if (!isZip) {
              setHoveredZip(null);
            } else {
              setHoveredCounty(null);
            }
          };
          applyZoomVisibility();
          map.on('zoomend', applyZoomVisibility);

          // Combined click handler. With only one choropleth visible at a time (above), this
          // never has to choose between a ZIP and a county match — queryRenderedFeatures only
          // returns features from the layer currently on screen.
          map.on('click', (e) => {
            if (!map) return;
            const features = map.queryRenderedFeatures(e.point, { layers: ['zip-fill', 'county-fill'] });
            if (!features.length) return;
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
            const zcta = feature.properties?.ZCTA5CE20 ?? feature.properties?.ZCTA5 ?? null;
            if (zcta) {
              setHoveredZip({ zcta, gap: feature.properties?.blackConcentration ?? null });
            }
            map.getCanvas().style.cursor = 'pointer';
          });

          map.on('mouseleave', 'zip-fill', () => {
            if (!map) return;
            setHoveredZip(null);
            map.getCanvas().style.cursor = '';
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
            const name = feature.properties?.NAMELSAD ?? null;
            if (name) {
              setHoveredCounty({ name, rate: feature.properties?.povertyRate ?? null });
            }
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
      cancelled = true;
      map?.remove();
      map = null;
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
      {mapLoaded && (
        <button
          type="button"
          onClick={toggleSatellite}
          aria-pressed={satelliteOn}
          aria-label={satelliteOn ? 'Switch to map view' : 'Switch to satellite view'}
          style={{
            position: 'absolute',
            top: '92px',
            left: '10px',
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: '0.375rem',
            padding: '0.375rem 0.625rem',
            borderRadius: '4px',
            border: '2px solid rgba(0,0,0,0.1)',
            backgroundColor: satelliteOn ? '#162E51' : '#FFFFFF',
            color: satelliteOn ? '#FFFFFF' : '#1B1B1B',
            fontSize: '0.75rem',
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
          }}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path d="M1.5 5.5L8 1.5l6.5 4-6.5 4-6.5-4z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            <path d="M1.5 10.5L8 14.5l6.5-4" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
          {satelliteOn ? 'Map' : 'Satellite'}
        </button>
      )}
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
            ? `ZIP ${hoveredZip.zcta} — Black population concentration percentile ${hoveredZip.gap != null && hoveredZip.gap > 0 ? Math.round(hoveredZip.gap) : 'no estimate'}`
            : `${hoveredCounty!.name}${hoveredCounty!.rate != null ? ` — ${hoveredCounty!.rate.toFixed(1)}% poverty${povertyVintage ? ` (${povertyVintage})` : ''}` : ' — no data'}`}
        </div>
      )}
      {/* Choropleth legends */}
      {/* 2026-12-18 (mobile audit): position/bottom/right moved out of this inline style and into
          the .map-legend CSS class (app/globals.css) so a narrow-viewport media query can switch
          this from an absolute corner overlay to a static block below the map. At 375px wide the
          map itself is only ~343px, and this box (5-6 swatch rows plus a wrapped caption) was
          covering close to half of it -- pointerEvents:none means a tap still reaches the county/
          ZIP underneath, but the user can't see what they're tapping, which is just as unusable
          in practice. Below the map there's no competing content to overlap. */}
      <div
        className="map-legend"
        style={{
          background: 'rgba(255,255,255,0.92)',
          padding: '0.5rem 0.75rem',
          borderRadius: '3px',
          fontSize: '0.75rem',
          border: '1px solid #c9d2dc',
          pointerEvents: 'none',
          lineHeight: 1.6,
        }}
      >
        {/* 2026-12-17: shows only the legend for whichever layer is actually on screen (see
            ZOOM_THRESHOLD/applyZoomVisibility above) — previously both legends always showed
            together, including one for a layer (ZIP) that was never visible at any zoom level,
            and clicking the map could return a different geography type than either legend
            implied. The one-line note below tells users the other view exists and how to reach
            it, since zoom level alone isn't a discoverable switch. */}
        {viewMode === 'county' ? (
          <>
            <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>County Poverty Rate (all){povertyVintage ? `, ${povertyVintage}` : ''}</div>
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
            <div style={{ marginTop: '0.4rem', maxWidth: 170, color: '#475569', fontStyle: 'italic' }}>
              Zoom in (+) to see ZIP-level Black population concentration instead.
            </div>
          </>
        ) : (
          <>
            <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>ZIP Black population concentration (percentile)</div>
            {ZIP_GAP_STOPS.map(({ color, value }) => (
              <div key={value} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{ display: 'inline-block', width: 14, height: 14, background: color, border: '1px solid #aaa', borderRadius: 2 }} />
                <span>{value}</span>
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <span style={{ display: 'inline-block', width: 14, height: 14, background: ZIP_NO_DATA_COLOR, border: '1px solid #aaa', borderRadius: 2 }} />
              <span>No estimate</span>
            </div>
            <div style={{ marginTop: '0.4rem', maxWidth: 170, color: '#475569', fontStyle: 'italic' }}>
              Zoom out (−) to see county poverty rates instead.
            </div>
          </>
        )}
      </div>
      {!mapLoaded && !error && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#f0f4f8',
            borderRadius: '4px',
            color: '#475569',
            fontSize: '0.875rem',
            pointerEvents: 'none',
          }}
        >
          Loading map…
        </div>
      )}
    </div>
  );
}
