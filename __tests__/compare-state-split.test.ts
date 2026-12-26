/**
 * Compare reads Nebraska through the state core + overflow parts (stat-datawriter's state shard split), not the single state/31.json.
 */
import { clearGeoRowCache, loadGeoRows, seriesFor, type CompareGeo } from '@/lib/compare-data';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';

const cell = (id: string, race: string, value: number) => ({ indicator_id: id, indicator: id, domain: 'economics', unit: 'percent_0_100', race_group: race, value, year: 2023, geography_id: '31', geography_level: 'state' });
const core = encodeShard({ level: 'state', id: '31', gid: '31' }, [cell('core_rate', 'all', 10), cell('core_rate', 'black', 20)]);
const part = encodeShard({ level: 'state', id: '31.health', gid: '31' }, [cell('part_rate', 'all', 5), cell('part_rate', 'black', 9)]);
const geo: CompareGeo = { id: '31', level: 'state', name: 'Nebraska (statewide)' };
const ok = (j: unknown) => ({ ok: true, status: 200, json: async () => j });
const no = (status: number) => ({ ok: false, status, json: async () => { throw new Error(String(status)); } });

beforeEach(() => clearGeoRowCache());

test('with a parts manifest the core AND every part are read', async () => {
  const urls: string[] = [];
  const fetcher = async (u: string) => {
    urls.push(u);
    if (u === '/data/geo_shards/state-parts.json') return ok({ v: 1, core: '31', parts: [{ key: 'health', file: 'state/31.health.json', domains: ['health'] }] });
    if (u === '/data/geo_shards/state/31.json') return ok(core);
    if (u === '/data/geo_shards/state/31.health.json') return ok(part);
    return no(404);
  };
  const rows = await loadGeoRows(geo, fetcher as never);
  expect(new Set(rows.map(r => r.indicator_id))).toEqual(new Set(['core_rate', 'part_rate']));
  expect(urls).toEqual(expect.arrayContaining(['/data/geo_shards/state/31.json', '/data/geo_shards/state/31.health.json']));
});

test('before the split is enabled (manifest 404) the core alone holds everything, as today', async () => {
  const fetcher = async (u: string) => (u === '/data/geo_shards/state/31.json' ? ok(core) : no(404));
  const rows = await loadGeoRows(geo, fetcher as never);
  expect(new Set(rows.map(r => r.indicator_id))).toEqual(new Set(['core_rate']));
});

test('a part that cannot be loaded rejects: Compare shows "could not load", never an empty success', async () => {
  const fetcher = async (u: string) => {
    if (u === '/data/geo_shards/state-parts.json') return ok({ v: 1, core: '31', parts: [{ key: 'health', file: 'state/31.health.json', domains: ['health'] }] });
    if (u === '/data/geo_shards/state/31.json') return ok(core);
    return no(500);
  };
  await expect(loadGeoRows(geo, fetcher as never)).rejects.toThrow(/unavailable/);
});

test('a county with a parts manifest reads its core AND its parts (main-split-4)', async () => {
  const c = (id: string, v: number) => ({ ...cell(id, 'all', v), geography_id: '31055', geography_level: 'county' });
  const core2 = encodeShard({ level: 'county', id: '31055', gid: '31055' }, [c('c_core', 1)]);
  const part2 = encodeShard({ level: 'county', id: '31055.health', gid: '31055' }, [c('c_part', 2)]);
  const fetcher = async (u: string) => {
    if (u === '/data/geo_shards/county-parts.json') return ok({ v: 1, core: '31', parts: [{ key: 'health', file: 'county/31055.health.json', domains: ['health'], ids: ['31055'] }] });
    if (u === '/data/geo_shards/county/31055.json') return ok(core2);
    if (u === '/data/geo_shards/county/31055.health.json') return ok(part2);
    return no(404);
  };
  const rows = await loadGeoRows({ id: '31055', level: 'county', name: 'Douglas' }, fetcher as never);
  expect(new Set(rows.map(r => r.indicator_id))).toEqual(new Set(['c_core', 'c_part']));
  const bad = async (u: string) => (u === '/data/geo_shards/county/31055.health.json' ? no(500) : fetcher(u));
  clearGeoRowCache();
  await expect(loadGeoRows({ id: '31055', level: 'county', name: 'Douglas' }, bad as never)).rejects.toThrow(/unavailable/i);
});

test('a missing core rejects with the HTTP status, not an empty success', async () => {
  await expect(loadGeoRows({ id: '31999', level: 'county', name: 'X' }, (async () => no(404)) as never)).rejects.toThrow(/404/);
});

test('other levels still read their one shard (plus the cached manifest lookup)', async () => {
  const county = encodeShard({ level: 'county', id: '31055', gid: '31055' }, [{ ...cell('c_rate', 'all', 1), geography_id: '31055', geography_level: 'county' }]);
  const urls: string[] = [];
  const fetcher = async (u: string) => { urls.push(u); return u === '/data/geo_shards/county/31055.json' ? ok(county) : no(404); };
  const rows = await loadGeoRows({ id: '31055', level: 'county', name: 'Douglas' }, fetcher as never);
  expect(rows.map(r => r.indicator_id)).toEqual(['c_rate']);
  expect(urls.filter(u => !u.endsWith('-parts.json'))).toEqual(['/data/geo_shards/county/31055.json']);
});

// ── the three real parts (health_disability, health, economy): an indicator living in each one comes back from a state-level load ──
const DATA = path.join(__dirname, '..', 'public', 'data', 'geo_shards');
const diskFetcher = (u: string) => {
  const f = path.join(DATA, u.replace(/^\/data\/geo_shards\//, ''));
  return Promise.resolve(fs.existsSync(f) ? ok(JSON.parse(fs.readFileSync(f, 'utf8'))) : no(404));
};
const manifest = JSON.parse(fs.readFileSync(path.join(DATA, 'state-parts.json'), 'utf8')) as { parts: Array<{ key: string; file: string }> };

// The part list is the builder's config (scripts/data-pull/wiring/state-parts.json: health_disability, health, workforce, economy, education); a part with no rows is not written, so the live manifest
// must list exactly the configured parts that hold rows today. Each listed part is read by the Compare test below.
const PARTS = ['health_disability', 'health', 'workforce', 'economy', 'education'];
test('the live manifest lists the configured state parts (health_disability, health, workforce, economy, education)', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'data-pull', 'wiring', 'state-parts.json'), 'utf8')) as { parts: Array<{ key: string }> };
  expect(cfg.parts.map(p => p.key).sort()).toEqual([...PARTS].sort());
  expect(manifest.parts.map(p => p.key).sort()).toEqual([...PARTS].sort());
});

describe('a state-level Compare load returns rows from the core and from EACH part (real shards)', () => {
  const ids = (shardFile: string) => {
    const dec = JSON.parse(fs.readFileSync(path.join(DATA, shardFile), 'utf8'));
    return dec;
  };
  test.each(PARTS)('part %s', async (key) => {
    const part = manifest.parts.find(p => p.key === key)!;
    const { decodeShard } = await import('@/lib/geo-shard');
    // an indicator whose every row has no number AND no suppression flag carries nothing and Compare drops it by design
    // (nea_health_homicide / nea_health_suicide state rows today: reported to stat-datawriter), so only count ids that carry something
    const own = new Set(decodeShard(ids(part.file)).filter(r => (typeof r.value === 'number' && Number.isFinite(r.value)) || (r as { suppressed?: unknown }).suppressed).map(r => r.indicator_id));
    expect(own.size).toBeGreaterThan(0);
    const rows = await loadGeoRows(geo, diskFetcher as never);
    const got = new Set(rows.map(r => r.indicator_id));
    // every indicator that exists ONLY in this part (not in the core) must be present in the state-level result
    const coreIds = new Set(decodeShard(ids('state/31.json')).map(r => r.indicator_id));
    const onlyHere = [...own].filter(i => !coreIds.has(i));
    expect(onlyHere.length).toBeGreaterThan(0);
    for (const i of onlyHere) expect(got.has(i)).toBe(true);
    // and at least one of them has a published number, so it is not just an empty label
    expect(rows.some(r => own.has(r.indicator_id) && !coreIds.has(r.indicator_id) && r.value !== null)).toBe(true);
  }, 60000);
});

test('real shards: homicide and suicide mortality at state level are withheld with their reason, never a number and never an empty-looking pick', async () => {
  const root = path.join(__dirname, '..', 'public', 'data');
  const fetcher = async (u: string) => {
    const f = path.join(root, u.replace(/^\/data\//, ''));
    return fs.existsSync(f) ? ok(JSON.parse(fs.readFileSync(f, 'utf8'))) : no(404);
  };
  const rows = await loadGeoRows(geo, fetcher as never);
  for (const id of ['nea_health_homicide', 'nea_health_suicide']) {
    const mine = rows.filter(r => r.indicator_id === id);
    expect(mine.length).toBeGreaterThan(0);                                       // the part that holds them is read
    expect(mine.every(r => r.value == null && r.suppressed === true)).toBe(true);  // no number
    expect(new Set(mine.map(r => r.suppression_reason))).toEqual(new Set(['no_value_in_legacy_wonder_extract_2018_2024']));
    for (const year of new Set(mine.map(r => r.year))) {
      const s = seriesFor(rows, { geoId: '31', indicatorId: id, measure: mine[0].measure ?? '', year: year as number });
      expect(s.cells).toEqual([]);                                                // nothing plotted or compared
      expect(s.suppressed.length).toBeGreaterThan(0);                             // "Not published for ...: suppressed"
      expect(s.suppressed.every(c => c.value == null)).toBe(true);
    }
    // what the picker would count as published for this level: nothing, so the indicator is not offered as an empty pick
    expect(rows.filter(r => r.indicator_id === id && r.value != null).length).toBe(0);
  }
});
