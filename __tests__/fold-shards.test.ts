/**
 * Release 2: the folded indicators are really in the per-place shards (in = out), for the geographies the pages open
 * (state, a big county, a mid county, a rural county, a city, a ZIP), the shards stay within the size budget, and
 * Compare / Downloads / the registry agree on the new totals. Reads the real generated files.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { execFileSync } from 'child_process';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { buildCatalog } from '../lib/compare-data';
import { createRegistry } from '../lib/indicator-registry';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const report = readJson(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'fold_legacy.json'));
const registryDoc = readJson(path.join(DATA, 'indicator_registry.json'));
const registry = registryDoc.indicators as Record<string, any>;
const downloads = readJson(path.join(DATA, 'downloads_meta.json'));
const homeStats = readJson(path.join(DATA, 'home_stats.json'));
const shardIndex = readJson(path.join(DATA, 'geo_shards', 'index.json'));
const foldNames: string[] = report.outFiles.map((o: any) => o.name);
const foldSrc = (s?: string) => !!s && /\/data\/geo_indicators_fold_/.test(s);
const shard = (level: string, id: string): GeoShard => readJson(path.join(DATA, 'geo_shards', level, `${id}.json`));
const folded = new Set<string>(report.foldedIdList.map((x: any) => x.id));
/** every piece of ONE geography's shard: the core plus the parts the manifest geo_shards/<level>-parts.json names (state: one file per part; county/place: `ids` lists the shards that have the part, file <level>/<id>.<key>.json) */
function pieces(level: string, id: string): GeoShard[] {
  const root = path.join(DATA, 'geo_shards'); const out = [shard(level, id)];
  const mf = path.join(root, `${level}-parts.json`);
  if (fs.existsSync(mf)) for (const p of readJson(mf).parts as { key: string; file?: string; ids?: string[] }[]) { if (p.ids && !p.ids.includes(id)) continue; out.push(readJson(path.join(root, p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`)) as GeoShard); }
  return out;
}

jest.setTimeout(180000);

describe('fold rows are in the shards, exactly (in = out) for the pages people open', () => {
  const foldRows: any[] = [];
  beforeAll(() => { for (const n of foldNames) for (const r of readJson(path.join(DATA, n))) foldRows.push(r); });

  const cases: Array<[string, string, string, (r: any) => boolean]> = [
    ['Nebraska (state)', 'state', '31', (r) => r.geography_level === 'state'],
    ['Douglas County', 'county', '31055', (r) => r.geography_level === 'county' && r.geography_id === '31055'],
    ['Lancaster County (Lincoln)', 'county', '31109', (r) => r.geography_level === 'county' && r.geography_id === '31109'],
    ['Sioux County (rural)', 'county', '31165', (r) => r.geography_level === 'county' && r.geography_id === '31165'],
    ['ZIP 68105', 'zcta', '68105', (r) => r.geography_level === 'zcta' && r.geography_id === '68105'],
  ];
  test.each(cases)('%s: every folded row is in %s/%s with the same count, value sum and suppressed count', (_n, level, id, pick) => {
    const want = foldRows.filter(pick);
    // state, county and place shards may be split into a core and domain parts (geo_shards/<level>-parts.json): a geography's rows are the core plus every part it has
    const got = pieces(level, id).flatMap((p) => decodeShard(p)).filter((r) => foldSrc(r.source_file));
    expect(want.length).toBeGreaterThan(0);
    expect(got.length).toBe(want.length);
    const sum = (a: any[]) => a.reduce((s, r) => s + (typeof r.value === 'number' ? r.value : 0), 0);
    expect(Math.abs(sum(got) - sum(want))).toBeLessThan(1e-6 * Math.max(1, Math.abs(sum(want))));
    expect(got.filter((r) => r.suppressed).length).toBe(want.filter((r) => r.suppressed === true || r.suppression_reason).length);
  });

  test('cities: Omaha and Lincoln carry folded rows (7-digit Census place codes were bridged to City:<Name>)', () => {
    for (const id of ['city_omaha', 'city_lincoln']) {
      const got = pieces('place', id).flatMap((p) => decodeShard(p)).filter((r) => foldSrc(r.source_file));
      expect(got.length).toBeGreaterThan(50);
    }
    const want = foldRows.filter((r) => r.geography_level === 'place' && /^City:Omaha$/.test(r.geography_id)).length;
    expect(pieces('place', 'city_omaha').flatMap((p) => decodeShard(p)).filter((r) => foldSrc(r.source_file)).length).toBe(want);
  });

  test('the three domains that had zero shard data now have it at state level and for Douglas County', () => {
    for (const d of ['social_justice', 'child_family_welfare', 'environmental_health']) {
      const ids = new Set(shard('state', '31').ind.filter((i) => registry[i[0]]?.domain === d).map((i) => i[0]));
      expect(ids.size).toBeGreaterThan(0);
    }
    const dg = new Set(pieces('county', '31055').flatMap((p) => p.ind).map((i) => registry[i[0]]?.domain));
    expect(dg.has('environmental_health')).toBe(true);
    const zip = foldRows.find((r) => r.geography_level === 'zcta' && r.domain === 'child_family_welfare')!.geography_id;
    expect(new Set(shard('zcta', zip).ind.map((i) => registry[i[0]]?.domain)).has('child_family_welfare')).toBe(true);
  });
});

describe('size budget and index', () => {
  test('the shards the fold grew most stay within the 400 KB gzipped budget (the full scan, scripts/data-quality/shard-budget.mjs, runs with RUN_DATA_GATE=1 and in the release gate)', () => {
    const gz = (level: string, id: string) => zlib.gzipSync(fs.readFileSync(path.join(DATA, 'geo_shards', level, `${id}.json`)), { level: 6 }).length / 1024;
    expect(gz('state', '31')).toBeLessThan(400);
    for (const id of ['31055', '31109', '31153']) expect(gz('county', id)).toBeLessThan(400);
    for (const id of ['city_omaha', 'city_lincoln']) expect(gz('place', id)).toBeLessThan(400);
    if (process.env.RUN_DATA_GATE === '1') {
      const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'data-quality', 'shard-budget.mjs'), '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
      expect(JSON.parse(out).over).toEqual([]);
    }
  });

  test('the fold opened shards for geographies that had none: only real places (in the crosswalk) and Nebraska ZIPs; the total matches home_stats', () => {
    const total = Object.values<any>(shardIndex.levels).reduce((n, l) => n + Object.keys(l).length, 0);
    expect(total).toBe(homeStats.totalGeoUnits);
    const crosswalk = readJson(path.join(DATA, 'geo_crosswalk.json')) as Array<{ geography_id: string; geography_type: string }>;
    const placeIds = new Set(crosswalk.filter((r) => r.geography_type === 'place').map((r) => r.geography_id));
    const foldPlaces = new Set<string>(), foldZips = new Set<string>();
    for (const n of foldNames) for (const r of readJson(path.join(DATA, n))) {
      if (r.geography_level === 'place') foldPlaces.add(String(r.geography_id).replace(/[\s:]+/g, '_').toLowerCase());
      if (r.geography_level === 'zcta') foldZips.add(String(r.geography_id));
    }
    for (const p of foldPlaces) { expect(shardIndex.levels.place[p]).toBeDefined(); expect(placeIds.has(p)).toBe(true); }
    for (const z of foldZips) { expect(shardIndex.levels.zcta[z]).toBeDefined(); expect(+z >= 68001 && +z <= 69367).toBe(true); }
  });
});

describe('Compare, Downloads and the headline numbers agree', () => {
  const reg = createRegistry(registryDoc);
  const visible = Object.entries(registry).filter(([, e]) => !e.hidden && !e.supersededBy).map(([id]) => id);

  test('Compare offers every folded indicator that has a published row and names, with a count, every one it cannot offer', () => {
    const cat = buildCatalog(reg, downloads.indicators);
    const servable = cat.servableIds;
    // an indicator whose rows are all suppressed or empty (downloads_meta `published` sums to 0) is not offered: the user would pick an empty indicator
    const noPublishedRow = new Set<string>(downloads.indicators
      .filter((i: any) => i.published && Object.values<number>(i.published).reduce((a, b) => a + b, 0) === 0).map((i: any) => i.id));
    expect(noPublishedRow.size).toBeGreaterThan(0);
    for (const id of folded) expect(servable.has(id)).toBe(!noPublishedRow.has(id));
    // every id that is dropped for having no published row is listed as unavailable, and nothing else is newly dropped
    const unavailable = new Set(cat.unavailable.map((u) => u.id));
    for (const id of noPublishedRow) if (visible.includes(id)) expect(unavailable.has(id)).toBe(true);
    // nothing else is dropped: every unavailable id is a known unresolved id (the fold report) or has no published row, and the count says so
    const known = new Set<string>([...report.unresolvedList.map((u: any) => u.id), ...noPublishedRow]);
    for (const id of unavailable) expect(known.has(id)).toBe(true);
    expect(cat.legacyOnly).toBe(unavailable.size);
    const domains = new Set(cat.entries.map((e) => e.domain));
    expect(domains.size).toBe(14);
  });

  test('Downloads lists one row per indicator, and the folded ids are in it with their levels', () => {
    const ids = downloads.indicators.map((i: any) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const byId = new Map<string, any>(downloads.indicators.map((i: any) => [i.id, i]));
    for (const id of folded) {
      const d = byId.get(id);
      expect(d).toBeDefined();
      expect(Object.keys(d.levels ?? {}).length).toBeGreaterThan(0);
    }
    expect(downloads.indicatorHeadline).toBe(visible.length);
  });

  test('home_stats totals equal what the registry, domains, shard index and Downloads catalog say', () => {
    expect(homeStats.totalIndicators).toBe(visible.length);
    expect(homeStats.totalDomains).toBe(14);
    expect(homeStats.totalDataRows).toBe(downloads.totalRows);
    expect(homeStats.domains.reduce((n: number, d: any) => n + d.indicator_count, 0)).toBe(homeStats.totalIndicators);
  });
});
