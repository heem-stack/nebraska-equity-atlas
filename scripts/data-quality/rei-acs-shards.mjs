/**
 * scripts/data-quality/rei-acs-shards.mjs -- ACS 5-year race series for the REI, read from the geography shards the site serves
 * (public/data/geo_shards/<level>/<id>.json; verified 0 mismatches against api.census.gov by stat-census).
 *
 * Why shards: the legacy indicator files carry ONE vintage per indicator, no margins of error and (for most rows) no group sizes. The shards
 * carry every ACS 5-year vintage 2009-2024 for the same seven race groups with the published 90 percent margin of error (`moe`) and the group
 * population (ACS B01001 by race) for the same geography and year. That gives the REI (1) a published group size for every value, (2) the
 * MOE the reliability standard needs, and (3) a time series from the 2006-2010 vintage onward.
 *
 * Group definitions (stat-census): white = White alone NOT Hispanic (iteration H); hispanic = any race (overlaps the others, never summed);
 * multiracial = two or more races; aian, asian, nhpi, black = race alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readGeoShardRows } from '../data-pull/wiring/lib/state-parts.mjs';

/** shard id -> one REI input per construct (no two ids measure the same thing). Direction/unit/label come from the registry. */
export const ACS_INDICATORS = [
  'acs_poverty_rate_v2', 'acs_median_household_income_v2', 'acs_per_capita_income_v2',
  'acs_unemployment_rate_v2', 'acs_employment_population_ratio',
  'acs5_b25003_homeownership_rate', 'acs5_b25014_overcrowded_rate',
  'acs5_c15002_bachelors_or_higher_rate', 'acs5_c15002_hs_or_higher_rate',
  'acs5_c27001_uninsured_19_64_pct',
];
export const ACS_POP_ID = 'acs5_b01001_population';
/** ACS 5-year vintage years the series covers (end year of the 5-year period); the first usable vintage is 2010 (2006-2010) */
export const FIRST_YEAR = 2010;
/** crosswalk geography types the REI scores (the state is added by the builders). Region entries (pooled rural/urban AREAS), tracts and anything else are never scored or ranked. */
export const REI_GEO_TYPES = ['county', 'place', 'zcta'];
/** the crosswalk entries the REI may use: only the geography types above */
export function reiCrosswalk(entries) { return entries.filter((g) => REI_GEO_TYPES.includes(g.geography_type)); }
/** a registry entry flagged pooled_area (rural_pool series over pooled AREAS, not places) is never an REI input */
export const isPooledArea = (meta) => meta?.pooled_area === true;

const GROUPS = new Set(['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);

/**
 * Decode ONE v1 shard file (core or part; each file has its own ind/race lookup tables) into self-describing rows, so rows from several files can be concatenated.
 * Passed to readGeoShardRows (scripts/data-pull/wiring/lib/state-parts.mjs), which reads the core file plus every part the split manifests name
 * (geo_shards/state-parts.json for the state, geo_shards/<level>-parts.json for counties, places and ZIP areas). Reading only the core file would silently lose rows.
 */
export function decodeShardRows(s) {
  const idOf = s.ind.map((x) => x[0]);
  const raceOf = s.race.map((x) => x?.[0]);
  return s.rows.map((r) => ({ iid: idOf[r[0]], race: raceOf[r[1]], year: r[2], v: r[3], supp: r[4], meta: r.length > 6 && r[6] && typeof r[6] === 'object' ? r[6] : {} }));
}

/** every file one geography's rows come from: the core file, the split manifest(s) and each part (used for the staleness hash, so a changed part invalidates the outputs) */
export function shardFilesFor(dataDir, level, id) {
  const root = path.join(dataDir, 'geo_shards');
  const files = [path.join(root, level, `${id}.json`)];
  const man = path.join(root, `${level}-parts.json`);
  files.push(man); // always listed: hashFiles lets a missing file contribute its name only, so adding or removing a manifest changes the hash
  let m = null; try { m = JSON.parse(fs.readFileSync(man, 'utf8').replace(/^\uFEFF/, '')); } catch { /* not split */ }
  if (m) {
    for (const p of m.parts ?? []) {
      if (level !== 'state' && p.ids && !p.ids.includes(id)) continue;
      files.push(path.join(root, level === 'state' ? p.file : (p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`)));
    }
  }
  return files;
}

/**
 * Read one geography's ACS series. Returns { [indicatorId]: { [year]: { [race]: { v, moe, pop, popMoe, period } } } } for the curated indicators.
 * Suppressed rows (reason index != 0) and rows without a value are dropped: a missing value is never a zero. A (id, race, year) that appears in more
 * than one source copy keeps the first copy and records a conflict when another copy differs by more than 0.5 percent.
 */
export function readAcsGeo(dataDir, level, id, diag = { conflicts: 0, missingShard: 0 }) {
  const file = path.join(dataDir, 'geo_shards', level, `${id}.json`);
  if (!fs.existsSync(file)) { diag.missingShard++; return null; }
  const rows = readGeoShardRows(path.join(dataDir, 'geo_shards'), level, id, decodeShardRows);
  const wanted = new Set([...ACS_INDICATORS, ACS_POP_ID]);
  const out = {};
  for (const r of rows) {
    const iid = r.iid;
    if (!wanted.has(iid)) continue;
    const race = r.race;
    if (!GROUPS.has(race)) continue;
    const year = Number(r.year);
    if (!Number.isFinite(year) || year < FIRST_YEAR) continue;
    if (r.supp || r.v == null || !Number.isFinite(r.v)) continue; // suppressed or empty: never a zero
    const meta = r.meta;
    const byYear = (out[iid] ??= {});
    const byRace = (byYear[year] ??= {});
    const prev = byRace[race];
    const moe = Number.isFinite(meta.moe) ? meta.moe : null;
    if (prev) {
      if (Math.abs(prev.v - r.v) > 0.005 * Math.max(Math.abs(prev.v), Math.abs(r.v), 1e-9)) diag.conflicts++;
      continue;
    }
    byRace[race] = { v: r.v, moe, period: meta.period ?? null };
  }
  // attach the group population (B01001 by race, same geography and year) to every value
  const pop = out[ACS_POP_ID] ?? {};
  for (const [iid, byYear] of Object.entries(out)) {
    if (iid === ACS_POP_ID) continue;
    for (const [year, byRace] of Object.entries(byYear)) for (const [race, c] of Object.entries(byRace)) {
      const p = pop[year]?.[race];
      c.pop = p ? p.v : null;
      c.popMoe = p ? p.moe : null;
    }
  }
  delete out[ACS_POP_ID];
  return out;
}
