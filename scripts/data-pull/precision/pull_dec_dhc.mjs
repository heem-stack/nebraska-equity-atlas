// a2 (stat-census repull_with_variables, dec_dhc2020_homeownership_rate): numerator for the 2020 Decennial homeownership rate (work package S1).
// Route: api.census.gov/data/2020/dec/dhc  group H4 and race-of-householder iterations H4A..H4I (state, county, place, ZCTA, tract).
//   numerator = H4<L>_002N (owned with a mortgage or loan) + H4<L>_003N (owned free and clear); denominator = H4<L>_001N (occupied housing units).
//   Counts are exact tabulations (with the Bureau's disclosure-avoidance noise, which has no published margin): basis counts, no moe.
// A cell is staged only when 100 x numerator / denominator reproduces the served rate to 2 decimals AND the denominator equals the served denominator.
// The served 'white' may be White alone (A) or White alone not Hispanic (I): both are tried, the one that reproduces is recorded (white_definition).
// Output: <stage>/dec-dhc/dec_dhc2020_homeownership_rate.p2v1.json, dec-dhc-summary.csv, dec-dhc-not-staged.csv, dec-dhc-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { getCached, tbl, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl, PUBLIC_DATA } from './_lib.mjs';

const a = parseArgs();
const ID = 'dec_dhc2020_homeownership_rate';
const FILE = 'geo_indicators_housing_dec_dhc2020_tenure.json';
const LETTER = { black: ['B'], aian: ['C'], asian: ['D'], nhpi: ['E'], other: ['F'], multiracial: ['G'], hispanic: ['H'], white: ['I', 'A'], all: [''] };
const inv = inventoryBatch({ [ID]: 'numerator+denominator' }, { [ID]: [FILE] })[ID];
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((b) => [b.city_id, b]));
const urls = new Set(); const pulled = { min: null, max: null };
const cache = new Map();
async function group(level, L, gids) {
  const k = level + '|' + L; if (cache.has(k)) return cache.get(k);
  const g = 'H4' + L, v = ['001', '002', '003'].map((n) => `${g}_${n}N`).join(',');
  const forq = level === 'state' ? 'for=state:31' : level === 'county' ? 'for=county:*&in=state:31' : level === 'place' ? 'for=place:*&in=state:31' : level === 'tract' ? 'for=tract:*&in=state:31&in=county:*' : `for=zip%20code%20tabulation%20area:${[...gids].sort().join(',')}`;
  const u = `https://api.census.gov/data/2020/dec/dhc?get=NAME,${v}&${forq}`;
  const r = await getCached(u, { family: 'census-dec', keyParam: { name: 'key', env: 'CENSUS_API_KEY' }, allow404: true });
  const m = new Map();
  if (r) {
    urls.add(sanitizeUrl(u.length > 400 ? u.slice(0, 300) + '...<zcta list>' : u));
    if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; }
    for (const x of tbl(r.body)) {
      const gid = level === 'state' ? '31' : level === 'county' ? '31' + x.county : level === 'place' ? '31' + x.place : level === 'tract' ? '31' + x.county + x.tract : x['zip code tabulation area'];
      m.set(gid, { t: Number(x[`${g}_001N`]), o1: Number(x[`${g}_002N`]), o2: Number(x[`${g}_003N`]) });
    }
  }
  cache.set(k, m); return m;
}
const zc = new Set(inv.missing.filter((c) => c.level === 'zcta').map((c) => c.gid));
const rows = []; const notStaged = [['series', 'geography_level', 'geography_id', 'race_group', 'reason', 'served_value', 'served_denominator', 'api_num', 'api_den']];
const cnt = { miss: inv.missing.length, ok: 0, nr: 0, na: 0 };
for (const c of inv.missing) {
  const letters = LETTER[c.race]; if (!letters) { cnt.na++; notStaged.push([ID, c.level, c.gid, c.race, 'no_race_mapping', c.value, c.denominator, '', '']); continue; }
  let done = false, why = 'no_api_cell', last = ['', ''];
  for (const L of letters) {
    const m = await group(c.level, L, zc);
    let gid = c.gid;
    if (c.level === 'place') { const b = bridge.get(c.gid); gid = b ? '31' + String(b.place_fips).slice(2) : c.gid; }
    const x = m.get(gid);
    if (!x || !(x.t > 0)) { why = x ? 'zero_denominator' : 'no_api_cell'; continue; }
    const n = x.o1 + x.o2, d = x.t;
    last = [n, d];
    if (Math.abs(Math.round(10000 * n / d) / 100 - c.value) > 0.0051 || (c.denominator !== null && c.denominator !== d)) { why = 'rate_or_denominator_not_reproduced'; continue; }
    rows.push([c.level, c.gid, c.year, c.race, c.value, n, d, c.race === 'white' ? (L === 'I' ? 'I(white alone not Hispanic)' : 'A(white alone)') : null]); cnt.ok++; done = true; break;
  }
  if (!done) { if (why === 'no_api_cell') cnt.na++; else cnt.nr++; notStaged.push([ID, c.level, c.gid, c.race, why, c.value, c.denominator, last[0], last[1]]); }
}
let file = '', sha = '';
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'dec-dhc'), { recursive: true });
  if (rows.length) {
    const w = writeStaged(`${ID}.p2v1.json`, {
      _doc: STAGE_NOTE + ' numerator = owner-occupied households (with a mortgage + free and clear); denominator = occupied housing units of the race-of-householder iteration. Decennial counts carry the Bureau disclosure-avoidance noise, no published margin (basis counts).',
      series: ID, version: 'p2v1', source: 'api.census.gov /data/2020/dec/dhc (Demographic and Housing Characteristics File, table H4 and iterations)',
      source_url_template: 'https://api.census.gov/data/2020/dec/dhc?get=NAME,H4<L>_001N,H4<L>_002N,H4<L>_003N&for=<state|county|place|tract|zip code tabulation area>&in=state:31',
      vintages: [2020], pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: ID, field: 'numerator', cells: rows.length }, generated_by: 'scripts/data-pull/precision/pull_dec_dhc.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'numerator', 'denominator', 'white_definition'], rows, { sub: 'dec-dhc' });
    file = w.file; sha = w.sha1;
  }
  fs.writeFileSync(path.join(STAGE_ROOT, 'dec-dhc', 'dec-dhc-summary.csv'), csv([['series', 'cells_missing', 'staged', 'not_reproduced', 'no_api_cell', 'staged_file', 'sha1'], [ID, cnt.miss, cnt.ok, cnt.nr, cnt.na, file, sha]]));
  fs.writeFileSync(path.join(STAGE_ROOT, 'dec-dhc', 'dec-dhc-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'dec-dhc', 'dec-dhc-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(ID, JSON.stringify(cnt), file, sha, 'requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
