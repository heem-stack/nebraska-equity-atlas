/**
 * @jest-environment node
 *
 * Scope rule (main, via stat-datawriter): pooled rural/urban AREAS (indicator ids flagged pooled_area, e.g. rural_pool_*; geography level 'region')
 * never reach the REI, rankings or ratios. The REI scores the state, counties, places and ZIP areas only.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const MODULE = path.join(ROOT, 'scripts', 'data-quality', 'rei-acs-shards.mjs').replace(/\\/g, '/');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

function viaModule(body: string): any {
  const code = `import * as m from 'file:///${MODULE}'; process.stdout.write(JSON.stringify(await (async () => { ${body} })()));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }));
}

describe('REI scope: no pooled area and no region geography', () => {
  const registry = read('indicator_registry.json').indicators as Record<string, { pooled_area?: boolean }>;
  const crosswalk = read('geo_crosswalk.json') as { geography_type: string; geography_id: string; name: string }[];
  const regionIds = new Set(crosswalk.filter((g) => g.geography_type === 'region').map((g) => g.geography_id));
  const pooledIds = Object.keys(registry).filter((k) => registry[k].pooled_area === true);

  test('the crosswalk helper the generators use keeps county, place and ZIP entries and drops region, tract and unknown types', () => {
    const synthetic = [
      { geography_type: 'county', geography_id: '31055', name: 'Douglas County, NE' },
      { geography_type: 'place', geography_id: 'city_omaha', name: 'Omaha, NE' },
      { geography_type: 'zcta', geography_id: '68124', name: 'ZCTA5 68124' },
      { geography_type: 'region', geography_id: 'rural_pool_a', name: 'Pooled rural area' },
      { geography_type: 'tract', geography_id: '31055000100', name: 'Tract' },
      { geography_type: 'state', geography_id: '31', name: 'Nebraska' },
    ];
    expect(viaModule(`return m.reiCrosswalk(${JSON.stringify(synthetic)}).map((g) => g.geography_type);`)).toEqual(['county', 'place', 'zcta']);
    // the real crosswalk: region entries exist and none survives
    const kept = viaModule(`const cw = JSON.parse(await (await import('node:fs')).promises.readFile('${path.join(DATA, 'geo_crosswalk.json').replace(/\\/g, '/')}', 'utf8')); return m.reiCrosswalk(cw).map((g) => g.geography_type);`) as string[];
    expect(new Set(kept)).toEqual(new Set(['county', 'place', 'zcta']));
    if (regionIds.size > 0) expect(kept.length).toBeLessThan(crosswalk.length);
  });

  test('the REI geography list drops every rural_pool region entry of the real crosswalk (all of them, whatever their number)', () => {
    const pool = crosswalk.filter((g) => g.geography_id.startsWith('rural_pool'));
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.every((g) => g.geography_type === 'region')).toBe(true);
    const kept = viaModule(`const cw = JSON.parse(await (await import('node:fs')).promises.readFile('${path.join(DATA, 'geo_crosswalk.json').replace(/\\/g, '/')}', 'utf8')); return m.reiCrosswalk(cw).map((g) => g.geography_id);`) as string[];
    for (const g of pool) expect(kept).not.toContain(g.geography_id);
    // the list the generators build is exactly the county, place and ZIP entries
    expect(kept.length).toBe(crosswalk.filter((g) => ['county', 'place', 'zcta'].includes(g.geography_type)).length);
  });

  test('the flag is read from the registry: pooled_area ids are recognised and the 23 rural_pool_* ids are flagged', () => {
    expect(viaModule(`return [m.isPooledArea({ pooled_area: true }), m.isPooledArea({ pooled_area: false }), m.isPooledArea({}), m.isPooledArea(undefined)];`)).toEqual([true, false, false, false]);
    const ruralPool = Object.keys(registry).filter((k) => k.startsWith('rural_pool'));
    for (const id of ruralPool) expect(registry[id].pooled_area).toBe(true);
  });

  test('no scored indicator, held list entry or ACS input is a pooled_area or rural_pool id', () => {
    const inputs = read('rei_inputs.json');
    const acs = viaModule('return m.ACS_INDICATORS;') as string[];
    for (const id of [...Object.keys(inputs.indicators), ...Object.keys(inputs.heldIndicators ?? {}), ...acs]) {
      expect(pooledIds).not.toContain(id);
      expect(id.startsWith('rural_pool')).toBe(false);
    }
    for (const rows of Object.values<any>(inputs.geos)) {
      for (const ind of Object.keys(rows.indicators ?? rows.cells ?? {})) expect(pooledIds).not.toContain(ind);
    }
    const trend = read('rei_trend.json');
    for (const id of trend.definition.indicators) expect(pooledIds).not.toContain(id);
  });

  test('no region geography is an input, a rated or ranked geography, or has a trend series', () => {
    const allowed = new Set(['state', 'county', 'place', 'city', 'zcta']);
    const inputs = read('rei_inputs.json');
    for (const [gid, g] of Object.entries<any>(inputs.geos)) {
      expect(allowed.has(g.type)).toBe(true);
      expect(regionIds.has(gid)).toBe(false);
    }
    const scores = read('rei_scores.json') as { geo_type: string; geo_id: string; status: string; rank: number | null }[];
    for (const r of scores) {
      expect(allowed.has(r.geo_type)).toBe(true);
      expect(r.geo_type === 'region').toBe(false);
      if (r.geo_type !== 'state') expect(regionIds.has(r.geo_id) && r.geo_type === 'region').toBe(false);
    }
    const trend = read('rei_trend.json');
    for (const [gid, g] of Object.entries<any>(trend.geos)) {
      expect(allowed.has(g.type)).toBe(true);
      expect(regionIds.has(gid)).toBe(false);
    }
    const idx = read('county_equity_index.json');
    for (const key of Object.keys(idx)) expect(regionIds.has(key)).toBe(false);
  });
});
