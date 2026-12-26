#!/usr/bin/env node
/**
 * attest-spotcheck.mjs -- random sample of PUBLISHED (served) cells, read from the shards the site serves, recomputed from the original source API.
 *
 *   node scripts/data-quality/attest-spotcheck.mjs [--seed=20261221] [--per=1]
 *
 * Families (value formula recomputed independently from published variables, never from the producer's code):
 *   ACS 5-year (api.census.gov): homeownership B25003{L} owner/total, poverty B17001{L} below/total, median household income B19013{L}, per capita income
 *     B19301{L}, population B01001{L}_001E, unemployment (C23002{L}: unemployed / (employed+unemployed), civilian; B23025 for All) -- race letters H B C D E F G I
 *   Census SAIPE (timeseries/poverty/saipe): saipe_poverty_rate (SAEPOVRTALL_PT), saipe_median_household_income (SAEMHI_PT)
 *   BLS LAUS (api.bls.gov v1, no key): bls_laus_unemployment_rate (annual average, series M13)
 * Levels: state, county, place, zcta, tract (ACS); state, county (SAIPE, LAUS). Seeded, so a failing sample reproduces. Keys come from .env.local, never printed.
 * Output: per-sample line + summary, and reports/attest-spotcheck.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR } from './lib.mjs';

const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).split('=').slice(1).join('=');
let seed = Number(arg('seed', 20261221));
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const env = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const KEY = (env.match(/^CENSUS_API_KEY=(.+)$/m) ?? [])[1]?.trim().replace(/^["']|["']$/g, '');
const LET = { white: 'H', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I', all: '' };
const cache = new Map();
async function jget(url, withKey = true) { if (cache.has(url)) return cache.get(url); for (let a = 0; a < 4; a++) { const r = await fetch(withKey ? `${url}${url.includes('?') ? '&' : '?'}key=${KEY}` : url); if ([204, 400, 404].includes(r.status)) { cache.set(url, null); return null; } if (r.ok) { const j = await r.json(); cache.set(url, j); return j; } await new Promise((s) => setTimeout(s, 400 * (a + 1))); } cache.set(url, null); return null; }
const SH = path.join(DATA_DIR, 'geo_shards');
const shardFiles = (lv) => fs.readdirSync(path.join(SH, lv)).filter((f) => f !== 'index.json' && !/^(\d{5}|\d{11}|31)\.[a-z_]+\.json$/.test(f)); // geography parts (31055.economy.json) are not geographies
const readShard = (lv, f) => JSON.parse(fs.readFileSync(path.join(SH, lv, f), 'utf8'));
// place name -> FIPS from one pipeline place file (rows carry geography_id 'City:Name' and place_fips)
let placeFips = null;
function loadPlaceFips() {
  if (placeFips) return placeFips; placeFips = new Map();
  const f = fs.readdirSync(DATA_DIR).find((x) => /^geo_indicators_housing_acs5_place_2024\.json$/.test(x)) ?? fs.readdirSync(DATA_DIR).find((x) => /acs5_place_2023\.json$/.test(x));
  const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); const rows = Array.isArray(j) ? j : (j.data ?? j.rows ?? []);
  for (const r of rows) if (r.place_fips && r.geography_id) placeFips.set(r.geography_id, String(r.place_fips));
  return placeFips;
}
const geoQ = (level, gid) => level === 'state' ? 'for=state:31' : level === 'county' ? `for=county:${gid.slice(2)}&in=state:31` : level === 'place' ? (() => { const f = loadPlaceFips().get(gid); return f ? `for=place:${f.slice(2)}&in=state:31` : null; })() : level === 'zcta' ? `for=zip%20code%20tabulation%20area:${gid}&in=state:31` : level === 'tract' ? `for=tract:${gid.slice(5)}&in=state:31%20county:${gid.slice(2, 5)}` : null;
const labelsCache = new Map();
async function labels(year, g) { const k = `${year}${g}`; if (labelsCache.has(k)) return labelsCache.get(k); const r = await fetch(`https://api.census.gov/data/${year}/acs/acs5/groups/${g}.json`); const v = r.ok ? (await r.json()).variables : {}; labelsCache.set(k, v); return v; }

const ACS = {
  acs5_b25003_homeownership_rate: { src: 'ACS B25003', f: async (y, q, L) => { const g = `B25003${L}`; const j = await jget(`https://api.census.gov/data/${y}/acs/acs5?get=${g}_001E,${g}_002E&${q}`); return j ? 100 * j[1][1] / j[1][0] : null; }, tol: 0.51 },
  acs_poverty_rate_v2: { src: 'ACS B17001', f: async (y, q, L) => { const g = `B17001${L}`; const j = await jget(`https://api.census.gov/data/${y}/acs/acs5?get=${g}_001E,${g}_002E&${q}`); return j ? 100 * j[1][1] / j[1][0] : null; }, tol: 0.51 },
  acs_median_household_income_v2: { src: 'ACS B19013', f: async (y, q, L) => { const g = `B19013${L}`; const j = await jget(`https://api.census.gov/data/${y}/acs/acs5?get=${g}_001E&${q}`); return j ? Number(j[1][0]) : null; }, tol: 1 },
  acs_per_capita_income_v2: { src: 'ACS B19301', f: async (y, q, L) => { const g = `B19301${L}`; const j = await jget(`https://api.census.gov/data/${y}/acs/acs5?get=${g}_001E&${q}`); return j ? Number(j[1][0]) : null; }, tol: 1 },
  acs5_b01001_population: { src: 'ACS B01001', f: async (y, q, L) => { const g = `B01001${L}`; const j = await jget(`https://api.census.gov/data/${y}/acs/acs5?get=${g}_001E&${q}`); return j ? Number(j[1][0]) : null; }, tol: 0.5 },
  acs_unemployment_rate_v2: { src: 'ACS C23002/B23025', f: async (y, q, L) => {
    if (!L) { const j = await jget(`https://api.census.gov/data/${y}/acs/acs5?get=B23025_003E,B23025_005E&${q}`); return j ? 100 * j[1][1] / j[1][0] : null; }
    const g = `C23002${L}`; const v = await labels(y, g); const j = await jget(`https://api.census.gov/data/${y}/acs/acs5?get=group(${g})&${q}`); if (!j) return null;
    let u = 0, e = 0; j[0].forEach((k, i) => { if (!/E$/.test(k) || !v[k]) return; const lab = v[k].label; if (/Unemployed$/.test(lab)) u += Number(j[1][i]); else if (/Employed$/.test(lab) && !/Armed/.test(lab)) e += Number(j[1][i]); }); return u + e > 0 ? 100 * u / (u + e) : null; }, tol: 0.51 },
};
const out = [];
const LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
async function sampleShard(level, id) {
  for (let tries = 0; tries < 60; tries++) {
    const f = pick(shardFiles(level)); const j = readShard(level, f); const ixs = new Set(j.ind.map((x, k) => (x[0] === id ? k : -1)).filter((k) => k >= 0)); if (!ixs.size) continue; // an id can appear several times in `ind` (one entry per source group)
    const rows = j.rows.filter((r) => ixs.has(r[0]) && r[3] != null && r[4] === 0 && r[2] >= 2010 && j.race[r[1]]);
    if (!rows.length) continue; const r = pick(rows); return { gid: j.gid, race: j.race[r[1]][0], year: r[2], value: r[3], extra: r[6] };
  }
  return null;
}
const per = Number(arg('per', 1));
for (const [id, spec] of Object.entries(ACS)) for (const level of LEVELS) for (let n = 0; n < per; n++) {
  const s = await sampleShard(level, id); if (!s) { out.push({ id, level, status: 'NO_SAMPLE' }); continue; }
  const L = LET[s.race]; if (L == null) { out.push({ id, level, ...s, status: 'RACE_UNMAPPED' }); continue; }
  let q = geoQ(level, s.gid); if (!q) { out.push({ id, level, ...s, status: 'GEO_UNMAPPED' }); continue; }
  if (level === 'zcta' && s.year >= 2020) q = q.replace('&in=state:31', ''); // ZCTA is a national geography from the 2020 vintage on; earlier vintages need the state parent
  const t = await spec.f(s.year, q, L);
  const ok = t != null && Math.abs(s.value - t) <= spec.tol;
  out.push({ id, level, gid: s.gid, race: s.race, year: s.year, served: s.value, source: t == null ? null : Number(t.toFixed(4)), via: spec.src, status: t == null ? 'NO_API' : ok ? 'MATCH' : 'MISMATCH' });
}
// SAIPE (state/county) and BLS LAUS (county/state annual average)
async function saipe(level, id, varName) {
  const s = await sampleShard(level, id); if (!s) return out.push({ id, level, status: 'NO_SAMPLE' });
  const q = level === 'state' ? 'for=state:31' : `for=county:${s.gid.slice(2)}&in=state:31`;
  const j = await jget(`https://api.census.gov/data/timeseries/poverty/saipe?get=${varName}&${q}&YEAR=${s.year}`); const t = j ? Number(j[1][0]) : null;
  const tol = varName === 'SAEMHI_PT' ? 1 : 0.051;
  out.push({ id, level, gid: s.gid, race: s.race, year: s.year, served: s.value, source: t, via: `SAIPE ${varName}`, status: t == null ? 'NO_API' : Math.abs(s.value - t) <= tol ? 'MATCH' : 'MISMATCH' });
}
for (const level of ['state', 'county']) for (let n = 0; n < 3; n++) { await saipe(level, 'saipe_poverty_rate', 'SAEPOVRTALL_PT'); await saipe(level, 'saipe_median_household_income', 'SAEMHI_PT'); }
async function laus(level) {
  const s = await sampleShard(level, 'bls_laus_unemployment_rate'); if (!s) return out.push({ id: 'bls_laus_unemployment_rate', level, status: 'NO_SAMPLE' });
  const series = level === 'state' ? 'LASST310000000000003' : `LAUCN31${s.gid.slice(2)}0000000003`;
  const r = await fetch('https://api.bls.gov/publicAPI/v1/timeseries/data/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seriesid: [series], startyear: String(s.year), endyear: String(s.year) }) });
  const j = r.ok ? await r.json() : null; const mm = (j?.Results?.series?.[0]?.data ?? []).filter((x) => /^M(0[1-9]|1[0-2])$/.test(x.period)).map((x) => Number(x.value)); const t = mm.length === 12 ? Number((mm.reduce((a, b) => a + b, 0) / 12).toFixed(2)) : null; // v1 has no annual-average row: mean of the 12 monthly NSA rates (published annual average differs by <= 0.1)
  out.push({ id: 'bls_laus_unemployment_rate', level, gid: s.gid, race: s.race, year: s.year, served: s.value, source: t, via: `BLS ${series} annual avg`, status: t == null ? 'NO_API' : Math.abs(s.value - t) <= 0.15 ? 'MATCH' : 'MISMATCH' });
}
for (let n = 0; n < 2; n++) { await laus('county'); await laus('state'); }
// CDC PLACES (county, crude prevalence) via data.cdc.gov (Socrata swc5-untb): measureid from the id places_<measure>_crude_pct
async function places() {
  const ids = [...new Set(readShard('county', '31055.json').ind.map((x) => x[0]).filter((i) => /^places_.+_crude_pct$/.test(i)))];
  const id = pick(ids); const s = await sampleShard('county', id); if (!s) return out.push({ id, level: 'county', status: 'NO_SAMPLE' });
  const measure = id.replace(/^places_/, '').replace(/_crude_pct$/, '').toUpperCase();
  const r = await fetch(`https://data.cdc.gov/resource/swc5-untb.json?locationid=${s.gid}&measureid=${measure}&datavaluetypeid=CrdPrv&$limit=50`);
  const j = r.ok ? await r.json() : null; const hit = j?.find((x) => Number(x.year) === s.year) ?? null; const t = hit ? Number(hit.data_value) : null;
  out.push({ id, level: 'county', gid: s.gid, race: s.race, year: s.year, served: s.value, source: t, via: 'CDC PLACES swc5-untb', status: t == null ? 'NO_API' : Math.abs(s.value - t) <= 0.051 ? 'MATCH' : 'MISMATCH' });
}
for (let n = 0; n < 4; n++) await places();
const tally = out.reduce((a, o) => (a[o.status] = (a[o.status] ?? 0) + 1, a), {});
for (const o of out) console.log(o.status.padEnd(10), o.id.padEnd(34), o.level.padEnd(7), String(o.gid ?? '').padEnd(16), String(o.race ?? '').padEnd(12), o.year ?? '', 'served', o.served, 'source', o.source ?? '', o.via ?? '');
console.log(JSON.stringify(tally));
const checked = (tally.MATCH ?? 0) + (tally.MISMATCH ?? 0);
console.log(`checked ${checked}, match ${tally.MATCH ?? 0} (${checked ? (100 * (tally.MATCH ?? 0) / checked).toFixed(1) : 0}%), mismatch ${tally.MISMATCH ?? 0}`);
fs.mkdirSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), 'reports'), { recursive: true });
fs.writeFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), 'reports', 'attest-spotcheck.json'), JSON.stringify({ seed: arg('seed', 20261221), tally, samples: out }, null, 1));
