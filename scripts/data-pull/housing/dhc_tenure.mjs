// 2020 Decennial Census DHC: tenure by race of householder (tables H4, H4H..H4O). Complete-count (no sampling error; differential-privacy noise applies),
// published at EVERY level the site carries: state, 93 counties, places, ZCTAs, tracts. Fills race-split homeownership where the ACS is suppressed.
// Race basis (differs from ACS): non-Hispanic race ALONE (white = White alone not Hispanic, black = Black alone not Hispanic, ...), hispanic = any race.
// Usage: node scripts/data-pull/housing/dhc_tenure.mjs [geo[,geo]]
import fs from 'node:fs';
import path from 'node:path';
import { censusGet, table, ROOT } from '../_shared-hde/census.mjs';
import { ROWS_DIR, r2 } from '../_shared-hde/engine.mjs';
import { META } from '../_shared-hde/meta.mjs';
import { LETTERS } from '../_shared-hde/catalog.mjs';

const A = 'https://api.census.gov/data/2020/dec/dhc';
const GROUPS = { all: 'H4', white: 'H4I', black: 'H4J', aian: 'H4K', asian: 'H4L', nhpi: 'H4M', other: 'H4N', multiracial: 'H4O', hispanic: 'H4H' };
const LABEL = { all: 'All', ...Object.fromEntries(Object.values(LETTERS).map((l) => [l.group, l.label])) };
const zips = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_zip_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')).zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip);
const zipSet = new Set(zips);

const GEOQ = {
  state: 'for=state:31',
  county: 'for=county:*&in=state:31',
  place: 'for=place:*&in=state:31',
  tract: 'for=tract:*&in=state:31&in=county:*',
  zcta: 'for=zip%20code%20tabulation%20area:*',
};
const idOf = (geo, r) => geo === 'state' ? '31' : geo === 'county' ? '31' + r.county : geo === 'place' ? '31' + r.place : geo === 'tract' ? '31' + r.county + r.tract : r['zip code tabulation area'];
const nm = (geo, r) => geo === 'state' ? 'Nebraska' : r.NAME.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

async function run(geo) {
  const recs = {}; // gid -> { name, race -> {t,o1,o2,r} }
  for (const [race, g] of Object.entries(GROUPS)) {
    const raw = await censusGet(`${A}?get=NAME,${g}_001N,${g}_002N,${g}_003N,${g}_004N&${GEOQ[geo]}`);
    for (const r of table(raw)) {
      const gid = idOf(geo, r);
      if (geo === 'zcta' && !zipSet.has(gid)) continue; // current Nebraska ZCTAs only (national list returned)
      const e = (recs[gid] ??= { name: nm(geo, r), races: {} });
      e.races[race] = { t: +r[`${g}_001N`], o1: +r[`${g}_002N`], o2: +r[`${g}_003N`], r: +r[`${g}_004N`] };
    }
  }
  const rows = []; const tally = {}; const tl = (id, race, st) => { const o = ((tally[id] ??= {})[race] ??= {}); o[st] = (o[st] || 0) + 1; };
  for (const [gid, e] of Object.entries(recs)) {
    for (const [race, v] of Object.entries(e.races)) {
      const base = { geography_id: gid, geography_level: geo, geography_name: e.name, race_group: race, raceth_label: LABEL[race], year: 2020, domain: 'housing' };
      // households (count): exact value, zero kept
      rows.push({ indicator_id: 'dec_dhc2020_households', indicator: META.dec_dhc2020_households.name, ...base, value: v.t, unit: 'count', moe: null, suppressed: false });
      tl('dec_dhc2020_households', race, 'ok');
      if (!(v.t > 0)) { tl('dec_dhc2020_homeownership_rate', race, 'zero_population'); if (geo === 'zcta') rows.push({ indicator_id: 'dec_dhc2020_homeownership_rate', indicator: META.dec_dhc2020_homeownership_rate.name, ...base, value: null, unit: 'percent', moe: null, suppressed: true, suppression_reason: 'zero_population' }); continue; }
      const sup = v.t < 100;
      tl('dec_dhc2020_homeownership_rate', race, sup ? 'suppressed' : 'ok');
      rows.push({ indicator_id: 'dec_dhc2020_homeownership_rate', indicator: META.dec_dhc2020_homeownership_rate.name, ...base, value: sup ? null : r2((100 * (v.o1 + v.o2)) / v.t), unit: 'percent', moe: null, denominator: v.t, suppressed: sup, ...(sup ? { suppression_reason: 'low_n' } : {}) });
    }
  }
  fs.writeFileSync(path.join(ROWS_DIR, `DHC_${geo}_2020.json`), JSON.stringify(rows));
  fs.writeFileSync(path.join(ROWS_DIR, `DHC_${geo}_2020.cov.json`), JSON.stringify({ table: 'DHC', geo, year: 2020, geos_in_source: Object.keys(recs).length, geo_ids: Object.keys(recs), tally }));
  console.log(`DHC ${geo} 2020: ${Object.keys(recs).length} geographies, ${rows.length} rows`);
}

for (const geo of (process.argv[2] ?? 'state,county,place,tract,zcta').split(',')) await run(geo);
