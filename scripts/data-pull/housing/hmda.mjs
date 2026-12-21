// CFPB / FFIEC HMDA Data Browser API (public, no key): mortgage decisions by applicant race for Nebraska (state + 93 counties), 2018-2025.
// https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations  - the API allows at most two filter criteria, so every request is
// (geography) x actions_taken=1,2,3 x (races=<7 values> | ethnicities=Hispanic or Latino | nothing).
// Decisions: action 1 = originated, 2 = approved but not accepted, 3 = denied. denial rate = denied / (1+2+3).
// Race basis: HMDA applicant race (first reported), ANY ethnicity: white = White, black = Black or African American, asian, aian, nhpi,
// multiracial = "2 or more minority races"; hispanic = applicant ethnicity Hispanic or Latino (any race). HMDA has no 'some other race'
// category and 'Joint' / 'Race Not Available' are excluded from the race groups (they are inside 'all').
// All loan purposes / occupancy / lien statuses (the API cannot combine those filters with race). Administrative complete counts: no MOE.
// Usage: node scripts/data-pull/housing/hmda.mjs [geo[,geo]] [year[,year]]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, PULL_LOG } from '../_shared-hde/census.mjs';
import { ROWS_DIR, r2 } from '../_shared-hde/engine.mjs';
import { META } from '../_shared-hde/meta.mjs';
import { LETTERS } from '../_shared-hde/catalog.mjs';

const BASE = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations';
const CACHE = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'hmda');
fs.mkdirSync(CACHE, { recursive: true });
const YEARS = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
const RACES = { white: 'White', black: 'Black or African American', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: '2 or more minority races' };
const LABEL = { all: 'All', ...Object.fromEntries(Object.values(LETTERS).map((l) => [l.group, l.label])) };
const counties = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')).filter((r) => r.geography_type === 'county').map((r) => ({ id: r.geography_id, name: String(r.name).replace(/, NE$/, ', Nebraska') }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;

async function get(qs) {
  const url = `${BASE}?${qs}`;
  const cf = path.join(CACHE, crypto.createHash('sha1').update(url).digest('hex') + '.json');
  if (fs.existsSync(cf)) { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: url, status: 200, rows: c.aggregations?.length ?? 0, cached: true }) + '\n'); return c; }
  let err;
  for (let a = 0; a < 5; a++) {
    const w = 150 - (Date.now() - last); if (w > 0) await sleep(w); last = Date.now();
    const t0 = Date.now();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'nea-data-pull/1.0', Accept: 'application/json' } });
      const txt = await res.text();
      fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: url, status: res.status, attempt: a, ms: Date.now() - t0, bytes: txt.length, cached: false }) + '\n');
      if (res.status === 200) { const j = JSON.parse(txt); fs.writeFileSync(cf, JSON.stringify(j)); return j; }
      if (res.status === 400) throw new Error('HTTP 400 ' + txt.slice(0, 200));
      err = new Error('HTTP ' + res.status);
    } catch (e) { err = e; if (String(e.message).startsWith('HTTP 400')) throw e; }
    await sleep(1000 * 2 ** a);
  }
  throw err;
}

// returns { group: { 1: {count, sum}, 2: ..., 3: ... } }
async function pullGeo(geoParam, year) {
  const out = {};
  const put = (group, a) => { const o = (out[group] ??= {}); o[a.actions_taken] = { count: a.count, sum: a.sum }; };
  const base = `${geoParam}&years=${year}&actions_taken=1,2,3`;
  for (const a of (await get(base)).aggregations) put('all', a);
  for (const a of (await get(`${base}&ethnicities=Hispanic%20or%20Latino`)).aggregations) put('hispanic', a);
  const rev = Object.fromEntries(Object.entries(RACES).map(([g, v]) => [v, g]));
  for (const a of (await get(`${base}&races=${Object.values(RACES).map(encodeURIComponent).join(',')}`)).aggregations) if (rev[a.races]) put(rev[a.races], a);
  return out;
}

async function run(geo, year) {
  const geos = geo === 'state' ? [{ id: '31', name: 'Nebraska', q: 'states=NE' }] : counties.map((c) => ({ id: c.id, name: c.name, q: `counties=${c.id}` }));
  const rows = []; const tally = {};
  const t = (id, race, st) => { const o = ((tally[id] ??= {})[race] ??= {}); o[st] = (o[st] || 0) + 1; };
  const IDS = ['hmda_loan_decisions', 'hmda_originations', 'hmda_denial_rate', 'hmda_avg_loan_amount'];
  for (const g of geos) {
    const data = await pullGeo(g.q, year);
    for (const race of ['all', 'hispanic', ...Object.keys(RACES)]) {
      const d = data[race] ?? {};
      const n1 = d[1]?.count ?? 0, n2 = d[2]?.count ?? 0, n3 = d[3]?.count ?? 0; const dec = n1 + n2 + n3;
      const base = { geography_id: g.id, geography_level: geo, geography_name: g.name, race_group: race, raceth_label: LABEL[race], year, domain: 'housing', moe: null };
      if (dec === 0) { for (const id of IDS) t(id, race, 'zero_population'); continue; }
      rows.push({ indicator_id: 'hmda_loan_decisions', indicator: META.hmda_loan_decisions.name, ...base, value: dec, unit: 'count', suppressed: false }); t('hmda_loan_decisions', race, 'ok');
      rows.push({ indicator_id: 'hmda_originations', indicator: META.hmda_originations.name, ...base, value: n1, unit: 'count', suppressed: false }); t('hmda_originations', race, 'ok');
      const sup = dec < 100;
      rows.push({ indicator_id: 'hmda_denial_rate', indicator: META.hmda_denial_rate.name, ...base, value: sup ? null : r2((100 * n3) / dec), unit: 'percent', denominator: dec, suppressed: sup, ...(sup ? { suppression_reason: 'low_n' } : {}) }); t('hmda_denial_rate', race, sup ? 'suppressed' : 'ok');
      if (n1 > 0 && d[1].sum) { const supA = n1 < 25; rows.push({ indicator_id: 'hmda_avg_loan_amount', indicator: META.hmda_avg_loan_amount.name, ...base, value: supA ? null : Math.round(d[1].sum / n1), unit: 'dollars', denominator: n1, suppressed: supA, ...(supA ? { suppression_reason: 'low_n' } : {}) }); t('hmda_avg_loan_amount', race, supA ? 'suppressed' : 'ok'); }
      else t('hmda_avg_loan_amount', race, 'no_estimate');
    }
  }
  fs.writeFileSync(path.join(ROWS_DIR, `HMDA_${geo}_${year}.json`), JSON.stringify(rows));
  fs.writeFileSync(path.join(ROWS_DIR, `HMDA_${geo}_${year}.cov.json`), JSON.stringify({ table: 'HMDA', geo, year, geos_in_source: geos.length, geo_ids: geos.map((x) => x.id), tally }));
  console.log(`HMDA ${geo} ${year}: ${rows.length} rows`);
}

const geosArg = (process.argv[2] ?? 'state,county').split(',');
const yearsArg = process.argv[3] ? process.argv[3].split(',').map(Number) : YEARS;
for (const geo of geosArg) for (const y of yearsArg) await run(geo, y);
