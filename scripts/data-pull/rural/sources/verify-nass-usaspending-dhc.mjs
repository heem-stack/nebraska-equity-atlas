#!/usr/bin/env node
// INDEPENDENT verification (different code path from the loaders) for: NASS Census of Agriculture, USAspending RD, ERS Atlas population counts.
//  - NASS: seeded random sample of staged rows re-read from the RAW .gz bulk files with a streaming Node parser (the loader used Python on a filtered TSV)
//          + completeness: every raw Nebraska producer/race/farm row in the TOTAL domain has a staged row, and vice versa.
//  - USAspending: ALL staged cells re-pulled via a different endpoint (spending_by_geography, county layer) and compared.
//  - ERS Atlas 2020 counts: all 93 counties x 6 groups re-pulled from the Census 2020 DHC API (P2 non-Hispanic race counts) and compared.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { ROOT, RAW, CACHE, census } from '../lib/fetch.mjs';
import { postCached } from './usaspending-rd.mjs';

const SEED = 20261223;
const rng = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const R = rng(SEED);
const results = [];
const rec = (name, n, bad, extra = {}) => { results.push({ name, compared: n, disagreements: bad.length, agreement_pct: n ? +(100 * (n - bad.length) / n).toFixed(3) : null, examples: bad.slice(0, 6), ...extra }); console.log(bad.length ? 'DIFF' : 'ok  ', n, name, bad.length ? JSON.stringify(bad.slice(0, 3)) : ''); };
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data', f), 'utf8'));

// ---------------------------------------------------------------- NASS
{
  const staged = readJson('geo_indicators_rural_nass_census_ag_2007_2022.json');
  const key = (y, gid, sd) => `${y}|${gid}|${sd}`;
  const want = new Map(); // sample
  const idx = staged.map((_, i) => i); for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  const sample = idx.slice(0, 600).map((i) => staged[i]);
  for (const r of sample) want.set(key(r.year, r.geography_level === 'state' ? '31' : r.geography_id, r.nass_short_desc) + '|' + r.geography_level, r);
  const rx = /^PRODUCERS, (PRINCIPAL, )?(WHITE|BLACK OR AFRICAN AMERICAN|AMERICAN INDIAN OR ALASKA NATIVE|ASIAN|NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER|HISPANIC|\(ALL\)) - (NUMBER OF PRODUCERS|NUMBER OF OPERATIONS|ACRES OPERATED)$/;
  const rawKeys = new Set(); const found = new Map();
  for (const y of [2017, 2022]) {
    const rl = readline.createInterface({ input: fs.createReadStream(path.join(RAW, 'src', `qs.census${y}.txt.gz`)).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    let h = null, ix = {};
    for await (const line of rl) {
      if (!h) { h = line.split('\t'); h.forEach((c, i) => ix[c] = i); continue; }
      if (!line.includes('\tNE\t')) continue;
      const f = line.split('\t');
      if (f[ix.STATE_ALPHA] !== 'NE' || f[ix.DOMAIN_DESC] !== 'TOTAL') continue;
      const lvl = f[ix.AGG_LEVEL_DESC]; if (lvl !== 'COUNTY' && lvl !== 'STATE') continue;
      const sd = f[ix.SHORT_DESC];
      if (!(rx.test(sd) || sd === 'FARM OPERATIONS - NUMBER OF OPERATIONS' || sd === 'FARM OPERATIONS - ACRES OPERATED')) continue;
      const gid = lvl === 'COUNTY' ? '31' + f[ix.COUNTY_CODE] : '31';
      const k = key(f[ix.YEAR], gid, sd) + '|' + (lvl === 'COUNTY' ? 'county' : 'state');
      rawKeys.add(k);
      if (want.has(k)) found.set(k, { value: f[ix.VALUE].trim(), cv: f[ix['CV_%']].trim() });
    }
  }
  const bad = [];
  for (const [k, r] of want) {
    const f = found.get(k);
    if (!f) { bad.push({ k, issue: 'not in raw' }); continue; }
    const v = f.value === '(D)' || f.value === '(Z)' ? null : Number(f.value.replace(/,/g, ''));
    if ((v ?? null) !== (r.value ?? null) || (r.nass_value_raw !== f.value)) bad.push({ k, staged: r.value, raw: f.value });
    const cvn = Number(f.cv); if (!Number.isNaN(cvn) && f.cv !== '' && r.cv_pct !== cvn) bad.push({ k, cv_staged: r.cv_pct, cv_raw: f.cv });
  }
  rec('NASS Census of Ag: seeded random sample of staged cells vs raw bulk file (value + CV)', want.size, bad, { seed: SEED });
  const stagedKeys = new Set(staged.map((r) => key(r.year, r.geography_id === '31' ? '31' : r.geography_id, r.nass_short_desc) + '|' + r.geography_level));
  const missingInStaged = [...rawKeys].filter((k) => !stagedKeys.has(k)), extraInStaged = [...stagedKeys].filter((k) => !rawKeys.has(k));
  rec('NASS Census of Ag: completeness (raw Nebraska race/farm rows vs staged rows, both directions)', rawKeys.size, [...missingInStaged, ...extraInStaged], { raw_rows: rawKeys.size, staged_rows: stagedKeys.size });
}
// ---------------------------------------------------------------- USAspending via spending_by_geography
{
  const staged = readJson('geo_indicators_rural_usaspending_rd_county_2010_2025.json');
  const AG = { rhs: 'Rural Housing Service', rus: 'Rural Utilities Service', rbcs: 'Rural Business Cooperative Service' };
  const CL = { grants: ['02', '03', '04', '05'], loans: ['07', '08'] };
  const counties = readJson('geo_crosswalk.json').filter((e) => e.geography_type === 'county').map((e) => e.geography_id);
  const byInd = {}; for (const r of staged) (byInd[`${r.indicator_id}|${r.year}`] ??= new Map()).set(r.geography_id, r.value);
  const bad = []; let n = 0;
  for (const ag of Object.keys(AG)) for (const cl of Object.keys(CL)) for (let fy = 2010; fy <= 2025; fy++) {
    const body = { scope: 'place_of_performance', geo_layer: 'county', geo_layer_filters: counties, filters: { time_period: [{ start_date: `${fy - 1}-10-01`, end_date: `${fy}-09-30` }], award_type_codes: CL[cl],
      agencies: [{ type: 'awarding', tier: 'subtier', name: AG[ag], toptier_name: 'Department of Agriculture' }], place_of_performance_locations: [{ country: 'USA', state: 'NE' }] }, subawards: false };
    const j = await postCached('https://api.usaspending.gov/api/v2/search/spending_by_geography/', body, 'geo');
    const got = new Map((j.results ?? []).map((r) => [r.shape_code, r.aggregated_amount]));
    const st = byInd[`rural_usaspending_${ag}_${cl}|${fy}`] ?? new Map();
    for (const c of counties) {
      const a = st.get(c), b = got.get(c);
      if (a === undefined && (b === undefined || Math.abs(b) < 0.005)) continue;   // both absent / zero
      n++; if (a === undefined || b === undefined || Math.abs(a - b) > 0.011) bad.push({ ag, cl, fy, c, staged: a, other_endpoint: b });
    }
  }
  rec('USAspending RD county awards: every staged cell vs spending_by_geography (different endpoint)', n, bad);
}
// ---------------------------------------------------------------- ERS Atlas 2020 population counts vs Census DHC P2 (direct API)
{
  const staged = readJson('geo_indicators_rural_ers_atlas_county_2010_2021.json').filter((r) => r.indicator_id === 'rural_ers_population_2020');
  const fn = path.join(RAW, 'verify_dhc_p2.json'); if (fs.existsSync(fn)) fs.unlinkSync(fn);
  const j = await census('2020/dec/dhc?get=P5_001N,P5_003N,P5_004N,P5_005N,P5_006N,P5_009N,P5_010N,P5_017N&for=county:*&in=state:31', { cacheName: 'verify_dhc_p2.json' });
  const h = j[0]; const rows = j.slice(1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
  const MAP = { all: ['P5_001N'], hispanic: ['P5_010N'], white: ['P5_003N'], black: ['P5_004N'], aian: ['P5_005N'], asian: ['P5_006N'], multiracial: ['P5_009N', 'P5_017N'] };
  const byKey = new Map(staged.map((r) => [`${r.geography_id}|${r.race_group}`, r.value]));
  const bad = []; let n = 0;
  for (const r of rows) for (const [g, v] of Object.entries(MAP)) { n++; const s = byKey.get('31' + r.county + '|' + g); const cv = v.reduce((a, k) => a + Number(r[k]), 0); if (s !== cv) bad.push({ county: r.county, group: g, ers: s, census: cv }); }
  rec('ERS Atlas 2020 race counts (NH White/Black/AIAN/Asian, Hispanic, two-or-more any origin) vs Census DHC API table P5 direct', n, bad);
  if (fs.existsSync(fn)) fs.unlinkSync(fn);
}
fs.mkdirSync(path.join(ROOT, 'scripts/data-pull/rural/reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/rural/reports/sources-verify-node.json'), JSON.stringify({ verified_at: new Date().toISOString(), results }, null, 1));
process.exit(results.every((r) => r.disagreements === 0) ? 0 : 1);
