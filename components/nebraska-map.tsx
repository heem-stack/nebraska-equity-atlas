'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Geometry } from 'geojson';

type CountyFeature = {
  type: 'Feature';
  id?: string | number;
  properties: { FIPS: string; NAME: string; NAMELSAD: string };
  geometry: Geometry;
};

type CountyGeoJSON = {
  type: 'FeatureCollection';
  features: CountyFeature[];
};

export default function NebraskaMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [hoveredCounty, setHoveredCounty] = useState<string | null>(null);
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

        // Load GeoJSON
        const res = await fetch('/data/nebraska-counties.geojson');
        const geojson: CountyGeoJSON = await res.json();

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

          map.addSource('counties', {
            type: 'geojson',
            data: geojson,
          });

          map.addLayer({
            id: 'county-fill',
            type: 'fill',
            source: 'counties',
            paint: {
              'fill-color': [
                'case',
                ['boolean', ['feature-state', 'hovered'], false],
                '#1a4480',
                '#d9e8f6',
              ],
              'fill-opacity': 0.85,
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
            setHoveredCounty(feature.properties?.NAMELSAD ?? null);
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

          map.on('click', 'county-fill', (e) => {
            const name =
              e.features?.[0]?.properties?.NAMELSAD ||
              e.features?.[0]?.properties?.NAME ||
              String(e.features?.[0]?.id ?? '');
            if (name) router.push('/results?geo=' + encodeURIComponent(name));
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
      {hoveredCounty && (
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
          {hoveredCounty}
        </div>
      )}
    </div>
  );
}
