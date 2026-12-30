// p2 follow-up (c): the 356 dec_dhc2020_homeownership_rate cells that pull_dec_dhc.mjs could not reproduce from table H4 iterations.
// Finding: the served value uses householders who are NOT Hispanic or Latino and report ONE race alone (Census table HCT1, "Tenure by Hispanic or Latino origin of the
// householder by race of the householder"), not H4B..H4G (race alone, any ethnicity). Where a race has no Hispanic householders in a place the two agree, which is why 3,277 cells reproduced with H4.
//   numerator   = HCT1 owner-occupied, not Hispanic, race alone   (_004 white, _005 black, _006 aian, _007 asian, _008 nhpi, _009 some other race, _010 two or more)
//   denominator = that + HCT1 renter-occupied, same race          (_021 .. _027)
// A cell is staged only when 100 x numerator / denominator reproduces the served rate to 2 decimals AND the denominator equals the served denominator.
// This script re-tests ALL race rows (not hispanic, not all) so the owner sees which definition fits every cell; it stages only the cells missing from the p2v1 file.
// Output: <stage>/dec-dhc/dec_dhc2020_homeownership_rate.p2v1b.json, dec-dhc-nh-summary.csv, dec-dhc-nh-not-staged.csv, dec-dhc-nh-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { getCached, tbl, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl, PUBLIC_DATA } from './_lib.mjs';

const a = parseArgs();
const ID = 'dec_dhc2020_homeownership_rate';
const FILE = 'geo_indicators_housing_dec_dhc2020_tenure.json';
const OWN = { white: 4, black: 5, aian: 6, asian: 7, nhpi: 8, other: 9, multiracial: 10 }, REN = { white: 21, black: 22, aian: 23, asian: 24, nhpi: 25, other: 26, multiracial: 27 };
const pad = (n) => String(n).padStart(3, '0');
const VARS = ['HCT1_001N', ...Object.values(OWN).map((n) => `HCT1_${pad(n)}N`), ...Object.values(REN).map((n) => `HCT1_${pad(n)}N`)].join(',');
// ALL value cells with a denominator (the inventory helper lists cells lacking numerator+denominator; the 3,277 staged cells are read from the p2v1 file instead)
const inv = inventoryBatch({ [ID]: 'numerator+denominator' }, { [ID]: [FILE] })[ID];
const staged = JSON.parse(fs.readFileSync(path.join(STAGE_ROOT, 'dec-dhc', `${ID}.p2v1.json`), 'utf8'));
const stagedKey = new Map(staged.rows.map((r) => [[r[0], r[1], r[2], r[3]].join('|'), r]));
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((b) => [b.city_id, b]));
const zc = [...new Set(inv.missing.filter((c) => c.level === 'zcta').map((c) => c.gid))].sort();
const urls = new Set(); const pulled = { min: null, max: null }; const cache = new Map();
async function group(level) {
  if (cache.has(level)) return cache.get(level);
  const forq = level === 'state' ? 'for=state:31' : level === 'county' ? 'for=county:*&in=state:31' : level === 'place' ? 'for=place:*&in=state:31' : level === 'tract' ? 'for=tract:*&in=state:31&in=county:*' : `for=zip%20code%20tabulation%20area:${zc.join(',')}`;
  const u = `https://api.census.gov/data/2020/dec/dhc?get=NAME,${VARS}&${forq}`;
  const r = await getCached(u, { family: 'census-dec', keyParam: { name: 'key', env: 'CENSUS_API_KEY' }, allow404: true });
  const m = new Map();
  if (r) {
    urls.add(sanitizeUrl(u.length > 400 ? u.slice(0, 300) + '...<zcta list>' : u));
    if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; }
    for (const x of tbl(r.body)) m.set(level === 'state' ? '31' : level === 'county' ? '31' + x.county : level === 'place' ? '31' + x.place : level === 'tract' ? '31' + x.county + x.tract : x['zip code tabulation area'], x);
  }
  cache.set(level, m); return m;
}
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const notStaged = [['series', 'geography_level', 'geography_id', 'race_group', 'reason', 'served_value', 'served_denominator', 'api_num', 'api_den']];
const rows = []; const cnt = { tested: 0, ok_new: 0, ok_already_staged_same: 0, already_staged_differs: 0, not_reproduced: 0, no_cell: 0 };
// the inventory only lists cells without numerator/denominator: those are the cells that need a numerator (all 3,633). Test every non-all, non-hispanic cell.
for (const c of inv.missing) {
  if (!OWN[c.race]) continue; // all / hispanic: H4 / H4H, not part of this question
  cnt.tested++;
  const m = await group(c.level);
  const gid = c.level === 'place' ? ((b) => (b ? '31' + String(b.place_fips).slice(2) : c.gid))(bridge.get(c.gid)) : c.gid;
  const x = m.get(gid);
  if (!x) { cnt.no_cell++; notStaged.push([ID, c.level, c.gid, c.race, 'no_api_cell', c.value, c.denominator, '', '']); continue; }
  const n = Number(x[`HCT1_${pad(OWN[c.race])}N`]), d = n + Number(x[`HCT1_${pad(REN[c.race])}N`]);
  const fits = d > 0 && Math.abs(Math.round(10000 * n / d) / 100 - c.value) <= 0.0051 && (c.denominator === null || c.denominator === d);
  if (!fits) { cnt.not_reproduced++; notStaged.push([ID, c.level, c.gid, c.race, 'hct1_nh_not_reproduced', c.value, c.denominator, n, d]); continue; }
  const prev = stagedKey.get([c.level, c.gid, c.year, c.race].join('|'));
  if (prev) { if (prev[5] === n && prev[6] === d) cnt.ok_already_staged_same++; else { cnt.already_staged_differs++; notStaged.push([ID, c.level, c.gid, c.race, `already_staged_with_h4_counts(${prev[5]}/${prev[6]})_differs_from_hct1(${n}/${d})`, c.value, c.denominator, n, d]); } continue; }
  rows.push([c.level, c.gid, c.year, c.race, c.value, n, d, 'HCT1 not Hispanic or Latino, race alone']); cnt.ok_new++;
}
let file = '', sha = '';
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'dec-dhc'), { recursive: true });
  if (rows.length) {
    const w = writeStaged(`${ID}.p2v1b.json`, {
      _doc: STAGE_NOTE + ' Supplement to dec_dhc2020_homeownership_rate.p2v1.json: the cells H4 could not reproduce. numerator = owner-occupied households whose householder is NOT Hispanic or Latino and reports the one race alone; denominator = occupied housing units of the same group (owner + renter, table HCT1). Decennial counts carry the Bureau disclosure-avoidance noise, no published margin (basis counts).',
      series: ID, version: 'p2v1b', source: 'api.census.gov /data/2020/dec/dhc (Demographic and Housing Characteristics File, table HCT1)',
      source_url_template: 'https://api.census.gov/data/2020/dec/dhc?get=NAME,HCT1_001N,HCT1_004N..HCT1_010N,HCT1_021N..HCT1_027N&for=<state|county|place|tract|zip code tabulation area>&in=state:31',
      vintages: [2020], pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: ID, field: 'numerator', cells: rows.length }, generated_by: 'scripts/data-pull/precision/pull_dec_dhc_nh.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'numerator', 'denominator', 'householder_definition'], rows, { sub: 'dec-dhc' });
    file = w.file; sha = w.sha1;
  }
  fs.writeFileSync(path.join(STAGE_ROOT, 'dec-dhc', 'dec-dhc-nh-summary.csv'), csv([['series', 'race_cells_tested', 'staged_new_p2v1b', 'already_staged_same_counts', 'already_staged_counts_differ', 'not_reproduced', 'no_api_cell', 'staged_file', 'sha1'], [ID, cnt.tested, cnt.ok_new, cnt.ok_already_staged_same, cnt.already_staged_differs, cnt.not_reproduced, cnt.no_cell, file, sha]]));
  fs.writeFileSync(path.join(STAGE_ROOT, 'dec-dhc', 'dec-dhc-nh-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'dec-dhc', 'dec-dhc-nh-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(ID, JSON.stringify(cnt), file, sha, 'requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
