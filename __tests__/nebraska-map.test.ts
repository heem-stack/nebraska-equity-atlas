import { readFileSync } from 'fs';
import { join } from 'path';
import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';

type CountyProps = { FIPS: string; NAME: string; NAMELSAD: string };

function loadGeojson() {
  const raw = readFileSync(
    join(__dirname, '../public/data/nebraska-counties.geojson'),
    'utf-8',
  );
  return JSON.parse(raw) as FeatureCollection<Polygon | MultiPolygon, CountyProps>;
}

test('nebraska-counties.geojson is a valid FeatureCollection with 93 features', () => {
  const fc = loadGeojson();
  expect(fc.type).toBe('FeatureCollection');
  expect(fc.features).toHaveLength(93);
});

test('every feature has FIPS, NAME, NAMELSAD properties', () => {
  const fc = loadGeojson();
  for (const feature of fc.features) {
    expect(feature.properties).toHaveProperty('FIPS');
    expect(feature.properties).toHaveProperty('NAME');
    expect(feature.properties).toHaveProperty('NAMELSAD');
    expect(feature.properties!.FIPS).toMatch(/^31\d{3}$/);
  }
});

test('every feature has geometry with coordinates', () => {
  const fc = loadGeojson();
  for (const feature of fc.features) {
    expect(feature.geometry).toBeTruthy();
    expect(['Polygon', 'MultiPolygon']).toContain(feature.geometry?.type);
  }
});
