#!/usr/bin/env node
/**
 * topic-race-counts / coverage.mjs - coverage matrix of population-by-race COUNTS, 2010 .. latest, every level, every race group the site shows.
 * served = distinct geographies with a non-null value in the shards; expected = geographies the site serves at that level; api = probe of the Census API for the same combination.
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { censusGet, API, table } from '../census-verify/lib/census-client.mjs';
import { servedRows, servedYears, OUT } from './lib/engine.mjs';
const SERIES = [['acs5_b01001_population', 'ACS 5-year'], ['acs1_b01001_population', 'ACS 1-year'], ['dec_pl94171_population', 'Decennial PL 94-171 (NH)'], ['pep_v2025_population', 'PEP v2025']];
const RACES = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other'];
const LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
const crosswalk = JSON.parse(fs.readFileSync('public/data/geo_crosswalk.json', 'utf8').replace(/^\uFEFF/, ''));
const EXPECT = { state: 1, county: 93, place: 593, zcta: crosswalk.filter((r) => r.geography_type === 'zcta').length, tract: null };
const served = {}; // key series|level|year|race -> Set(gid)
for (const [id] of SERIES) for (const level of LEVELS) for (const year of servedYears(level)) {
  for await (const r of servedRows(level, year, new Set([id]))) { if (r.value === null) continue; (served[`${id}|${level}|${year}|${r.race}`] ??= new Set()).add(r.gid); }
}
const geoQ = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*', zcta: 'for=zip%20code%20tabulation%20area:*&in=state:31' };
const probe = async (url) => { const r = await censusGet(`${API}/${url}`); return r ? table(r).length : 0; };
const api = {};
for (const level of LEVELS) for (let y = 2010; y <= 2024; y++) api[`acs5|${level}|${y}`] = await probe(`${y}/acs/acs5?get=NAME,B01001B_001E&${geoQ[level]}`);
for (const level of ['state', 'county', 'place']) for (let y = 2010; y <= 2025; y++) { if (y === 2020) { api[`acs1|${level}|${y}`] = 0; continue; } api[`acs1|${level}|${y}`] = await probe(`${y}/acs/acs1?get=NAME,B01001B_001E&${geoQ[level]}`); }
// PEP 2010-2019 (vintage 2019 charagegroups, RACE=2 Black alone, HISP=0 both origins, DATE_CODE 3..12 = July 2010..2019)
api['pep2019|county|2010-2019'] = await probe('2019/pep/charagegroups?get=NAME,POP,DATE_CODE&for=county:*&in=state:31&AGEGROUP=0&RACE=2&HISP=0&SEX=0');
api['dec2010sf1|zcta|2010'] = await probe('2010/dec/sf1?get=NAME,P003003&for=zip%20code%20tabulation%20area:*&in=state:31');
api['dec2020dhc|zcta|2020'] = await probe('2020/dec/dhc?get=NAME,P3_003N&for=zip%20code%20tabulation%20area:*');
const rows = [['series', 'level', 'year', 'race', 'served_geos', 'expected_geos', 'api_rows_published', 'status']];
const gaps = [];
for (const [id, lab] of SERIES) for (const level of LEVELS) {
  if (id === 'pep_v2025_population' && !['state', 'county'].includes(level)) continue;
  if (id === 'acs1_b01001_population' && !['state', 'county', 'place'].includes(level)) continue;
  if (id === 'dec_pl94171_population' && level === 'zcta') continue;
  const years = id.startsWith('dec') ? [2010, 2020] : id.startsWith('pep') ? [2020, 2021, 2022, 2023, 2024, 2025] : id.startsWith('acs1') ? Array.from({ length: 16 }, (_, i) => 2010 + i) : Array.from({ length: 15 }, (_, i) => 2010 + i);
  for (const y of years) {
    const a = id.startsWith('acs5') ? api[`acs5|${level}|${y}`] : id.startsWith('acs1') ? api[`acs1|${level}|${y}`] : null;
    for (const race of RACES) {
      const n = served[`${id}|${level}|${y}|${race}`]?.size ?? 0;
      const exp = EXPECT[level] ?? '';
      let st = n > 0 ? 'served' : 'missing';
      if (n === 0 && a === 0) st = 'not published by the Census API';
      if (n === 0 && a > 0) { st = 'MISSING (published)'; gaps.push({ series: lab, level, year: y, race, api_rows: a }); }
      rows.push([lab, level, y, race, n, exp, a ?? '', st]);
    }
  }
}
fs.writeFileSync(path.join(OUT, 'coverage-matrix.csv'), rows.map((r) => r.join(',')).join('\n') + '\n');
// compress gaps by series/level/year
const g = {}; for (const x of gaps) { const k = `${x.series}|${x.level}|${x.year}`; (g[k] ??= { ...x, races: [] }).races.push(x.race); }
const out = { api, gap_groups: Object.values(g).map((x) => ({ series: x.series, level: x.level, year: x.year, api_rows: x.api_rows, races: x.races.join('/') })) };
fs.writeFileSync(path.join(OUT, 'coverage-gaps.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out.gap_groups, null, 0).slice(0, 4000));
console.log(JSON.stringify({ pep2019: api['pep2019|county|2010-2019'], dec2010zcta: api['dec2010sf1|zcta|2010'], dec2020zcta: api['dec2020dhc|zcta|2020'] }));
