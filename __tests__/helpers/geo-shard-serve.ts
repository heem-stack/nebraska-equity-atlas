/**
 * Serves public/data/geo_shards the way the site does, for the tests that mock `fetch` themselves: a shard core (county/31055.json), its overflow parts
 * (county/31055.economy.json) and the level's parts manifest (county-parts.json). A mock that served only the core silently dropped every domain that
 * lives in a part once county / state parts went live (the manifest answered {} = "no parts"). Returns undefined for anything else, so a test keeps its
 * own handling of every other url.
 */
import fs from 'fs';
import path from 'path';

const DIR = path.join(process.cwd(), 'public', 'data', 'geo_shards');
const LEVELS = 'state|county|place|zcta|tract|region';
const URL_RE = new RegExp(`geo_shards/(?:((?:${LEVELS}))/([^/?]+)\\.json|((?:${LEVELS}))-parts\\.json)`);
const cache = new Map<string, unknown>();
const STUBS_REF: { current: Map<string, unknown> } = { current: new Map() };

export function geoShardBody(url: string): unknown | undefined {
  let u = String(url);
  try { u = decodeURIComponent(u); } catch { /* keep as is */ }
  const m = URL_RE.exec(u);
  if (!m) return undefined;
  if (m[1] && STUBS_REF.current.has(`${m[1]}/${m[2]}`)) return STUBS_REF.current.get(`${m[1]}/${m[2]}`);
  const rel = m[1] ? path.join(m[1], `${m[2]}.json`) : `${m[3]}-parts.json`;
  const file = path.join(DIR, rel);
  if (!fs.existsSync(file)) return undefined;
  if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
  return cache.get(file);
}

/**
 * A shard with its overflow parts merged (what loadGeoRows assembles), for the tests that compute their expected figures straight from the files:
 * reading only the core would miss every domain a part holds (a county's economy or health figures once county parts are live).
 */
export function mergedShard<T = unknown>(level: string, id: string): T {
  if (STUBS_REF.current.has(`${level}/${id}`)) return STUBS_REF.current.get(`${level}/${id}`) as T;
  const { readShardWithParts } = require('@/lib/seo-geo') as typeof import('@/lib/seo-geo');
  return readShardWithParts(level as never, id, path.join(DIR, level, `${id}.json`)) as unknown as T;
}

/**
 * A place whose every cell is suppressed (the shape the retired twin shard "Archer CDP" had: two indicators, two groups, all four cells suppressed as an
 * exact 0/100 artifact). The Analyze suites use such a place to prove that a card says "Not published for <group> in <place>" and never stands a Nebraska
 * figure in for it. Real places now all carry published rows (the twin merge gave Archer its own data), so the scenario is a fixture: call
 * `stubEmptyPlace('city_archer', 'City:Archer', 'Archer')` and both this helper's served bodies and `mergedShard` answer with it for that place.
 */
const STUBS = STUBS_REF.current;
export function stubEmptyPlace(id: string, gid: string, gn: string): void {
  STUBS.set(`place/${id}`, {
    v: 1, level: 'place', id, gid, gn,
    ind: [['bachelor_degree_rate', "Bachelor's Degree or Higher (%)", 'education', 'percent', 0], ['owner_occupancy_rate', 'Owner-Occupied Housing Rate (%)', 'housing', 'percent', 1]],
    src: ['/data/geo_indicators_fold_education.json', '/data/geo_indicators_fold_housing.json'],
    race: [['aian', 'Aian'], ['white', 'White']],
    meas: [''],
    why: ['exact 0/100 rate in a small geography/group (small-cell artifact)'],
    rows: [[0, 0, 2022, 0, 2, 0], [0, 1, 2022, 0, 2, 0], [1, 0, 2022, 100, 2, 0], [1, 1, 2022, 100, 2, 0]],
  });
}
