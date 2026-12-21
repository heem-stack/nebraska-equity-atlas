#!/usr/bin/env node
/**
 * sample-check.mjs -- random-sample accuracy check of SERVED values against the live source APIs (keys read from .env.local, never printed).
 *
 *   node scripts/data-quality/sample-check.mjs [--n=100] [--seed=20261220] [--domains=economics,housing,...]
 *
 * ACS-derived ids (registry.source_table = B/C table; the row carries `denominator`/`numerator`):
 *   1. UNIVERSE: row.denominator vs the Census API universe variable (<TABLE><race letter>_001E; race 'all' = the plain table), same year and geography.
 *   2. ARITHMETIC: percent value vs 100 * numerator / denominator (internal consistency of the published rate).
 *   3. BOUNDS: numerator <= denominator.
 * FBI CDE arrest counts (criminal_justice): nea_cj_fbi_arrests_count vs /arrest/state/NE/all?type=totals 'Arrestee Race' for the same year.
 * Result per domain: sampled, checked, passed, failed (+ worst rows) -> reports/sample-check.json. Domains with no live-API path say so.
 * Deterministic: a seeded PRNG, so a failing sample can be reproduced.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, __dirname, readJson, rowsOf, normRow } from './lib.mjs';
import { tableOf, filesByIndicator, datasetOf } from './coverage-lib.mjs';

const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).split('=').slice(1).join('=');
const N = Number(arg('n', 100));
let seed = Number(arg('seed', 20261220));
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const envTxt = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const envKey = (k) => (envTxt.match(new RegExp(`^${k}=(.+)$`, 'm')) ?? [])[1]?.trim().replace(/^["']|["']$/g, '');
const CENSUS = envKey('CENSUS_API_KEY'), DATAGOV = envKey('DATA_GOV_API_KEY');
const { reg, filesOf } = filesByIndicator();
const L = { white: 'H', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I' };
const GROUP = { economics: 'economics', workforce: 'economics', housing: 'housing', education: 'education', demographics: 'demographics', health: 'health', health_insurance: 'health', social_services: 'social_services', civic: 'civic' };
const wanted = arg('domains', '').split(',').filter(Boolean);

const cache = {};
async function census(p) {
  if (cache[p] !== undefined) return cache[p];
  for (let a = 0; a < 4; a++) {
    const r = await fetch(`https://api.census.gov/data/${p}&key=${CENSUS}`);
    if (r.status === 400 || r.status === 404 || r.status === 204) return (cache[p] = null);
    if (r.ok) return (cache[p] = await r.json());
    await new Promise((s) => setTimeout(s, 500 * (a + 1)));
  }
  return (cache[p] = null);
}
const GEOQ = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', zcta: 'for=zip%20code%20tabulation%20area:*', tract: 'for=tract:*&in=state:31&in=county:*' };
const idOf = (level, row, hdr) => { const g = (n) => row[hdr.indexOf(n)]; return level === 'state' ? g('state') : level === 'county' ? `31${g('county')}` : level === 'place' ? `31${g('place')}` : level === 'zcta' ? g('zip code tabulation area') : `31${g('county')}${g('tract')}`; };
async function universe(table, race, year, level, dataset = 'acs5') {
  const v = race === 'all' ? `${table}_001E` : L[race] ? `${table}${L[race]}_001E` : null;
  if (!v) return null;
  const j = await census(`${year}/acs/${dataset}?get=${v}&${GEOQ[level]}`);
  if (!j) return null;
  const hdr = j[0], m = new Map();
  for (const row of j.slice(1)) m.set(idOf(level, row, hdr), row[0] == null ? null : Number(row[0]));
  return m;
}

// ── ACS sampling: collect candidate rows per domain group from wired registry files ──
const byGroup = {};
for (const [id, e] of Object.entries(reg)) {
  const tb = tableOf(id, e);
  if (!tb || e.hidden) continue;
  const m = [null, tb];
  const g = GROUP[e.domain] ?? e.domain;
  if (wanted.length && !wanted.includes(g)) continue;
  (byGroup[g] ??= { ids: new Map() }).ids.set(id, { table: m[1], files: [...(filesOf.get(id) ?? [])], dataset: datasetOf(id, filesOf.get(id)) });
}
const report = { generatedAt: new Date().toISOString().slice(0, 10), nPerDomain: N, seed: Number(arg('seed', 20261220)), domains: {} };
for (const [g, { ids }] of Object.entries(byGroup)) {
  const cand = [];
  const files = new Set([...ids.values()].flatMap((x) => x.files));
  for (const f of files) {
    const p = path.join(DATA_DIR, f); if (!fs.existsSync(p)) continue;
    for (const raw of rowsOf(readJson(p).json) ?? []) {
      const meta = ids.get(raw.indicator_id); if (!meta) continue;
      if (typeof raw.value !== 'number' || raw.suppressed || typeof raw.denominator !== 'number') continue;
      const n = normRow(raw); if (!n.geo?.level || !n.race?.race || n.year == null) continue;
      cand.push({ id: raw.indicator_id, table: meta.table, dataset: meta.dataset, level: n.geo.level, geo: String(n.geo.level === 'place' && raw.place_fips ? raw.place_fips : n.geo.id), race: n.race.race, year: n.year, value: raw.value, num: raw.numerator, den: raw.denominator });
    }
  }
  const pick = [];
  const pool = cand.slice();
  while (pick.length < N && pool.length) pick.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  let checked = 0, exactU = 0, passU = 0, passA = 0, passB = 0, arith = 0, bounds = 0, noRef = 0; const bad = [];
  for (const c of pick) {
    const um = await universe(c.table, c.race, c.year, c.level, c.dataset);
    const ref = um?.get(c.geo);
    if (ref == null) { noRef++; continue; }
    checked++;
    // a rate's denominator is the table universe (exact match) or a sub-universe of it (renter households, children, workers...): it can never EXCEED the published universe
    const exact = Math.abs(c.den - ref) <= Math.max(1, 0.005 * ref);
    const okU = c.den <= ref * 1.005 + 1;
    if (exact) exactU++;
    if (okU) passU++; else if (bad.length < 6) bad.push(`${c.id} ${c.level}:${c.geo} ${c.race} ${c.year}: denominator ${c.den} EXCEEDS Census universe ${ref}`);
    if (typeof c.num === 'number' && c.den > 0 && /percent|rate|pct/.test(String(reg[c.id].unitLabel ?? reg[c.id].unit)) ) { arith++; if (Math.abs(100 * c.num / c.den - c.value) <= 0.1) passA++; else if (bad.length < 6) bad.push(`${c.id} ${c.geo} ${c.year}: value ${c.value} != 100*${c.num}/${c.den}`); }
    if (typeof c.num === 'number') { bounds++; if (c.num <= c.den + 0.5) passB++; }
  }
  report.domains[g] = { candidates: cand.length, sampled: pick.length, checkedAgainstCensus: checked, noCensusReference: noRef, universeExactMatch: exactU, universeWithinBound: passU, universeExceeds: checked - passU, arithmeticChecked: arith, arithmeticPass: passA, boundsChecked: bounds, boundsPass: passB, worst: bad };
  console.log(g, JSON.stringify(report.domains[g]).slice(0, 400));
}

// ── FBI CDE arrests (justice): counts by race vs the live API ──
if (DATAGOV && (!wanted.length || wanted.includes('justice'))) {
  const f = path.join(DATA_DIR, 'geo_indicators_criminal_justice_fbi_cde_state_2025.json');
  if (fs.existsSync(f)) {
    const rows = (rowsOf(readJson(f).json) ?? []).filter((r) => r.indicator_id === 'nea_cj_fbi_arrests_count' && typeof r.value === 'number' && r.race_group && r.race_group !== 'all');
    const pool = rows.slice(), pick = [];
    while (pick.length < N && pool.length) pick.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
    const byYear = {};
    for (const r of pick) (byYear[r.year] ??= []).push(r);
    const NAMES = { white: /^White$/i, black: /^Black or African American$/i, aian: /American Indian/i, asian: /^Asian$|Asian, Native|Asian$/i, nhpi: /Native Hawaiian/i };
    let checked = 0, pass = 0, noRef = 0; const bad = [];
    for (const [y, rs] of Object.entries(byYear)) {
      const u = `https://api.usa.gov/crime/fbi/cde/arrest/state/NE/all?type=totals&from=01-${y}&to=12-${y}&API_KEY=${DATAGOV}`;
      let t = null;
      for (let a = 0; a < 3 && !t; a++) { try { const r = await fetch(u); if (r.ok) t = await r.json(); else await new Promise((s) => setTimeout(s, 600)); } catch { /* retry */ } }
      const race = t?.['Arrestee Race']; const series = race ? Object.values(race)[0] ?? race : null;
      // API shape: { 'Arrestee Race': { 'Nebraska': { 'White': n, 'Black or African American': n, ... } } } (nested by location)
      const flat = {}; const walk = (o) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (typeof v === 'number') flat[k] = (flat[k] ?? 0) + v; else walk(v); } };
      walk(race);
      for (const r of rs) {
        const re = NAMES[r.race_group]; const key = re && Object.keys(flat).find((k) => re.test(k));
        if (!key) { noRef++; continue; }
        checked++;
        if (Math.abs(flat[key] - r.value) <= Math.max(1, 0.005 * flat[key])) pass++; else if (bad.length < 6) bad.push(`${y} ${r.race_group}: file ${r.value} vs FBI CDE ${flat[key]}`);
      }
    }
    report.domains.justice = { source: 'FBI CDE /arrest/state/NE/all?type=totals', sampled: pick.length, checkedAgainstFBI: checked, noReference: noRef, pass, fail: checked - pass, worst: bad };
    console.log('justice', JSON.stringify(report.domains.justice).slice(0, 400));
  }
}
fs.mkdirSync(path.join(__dirname, 'reports'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'reports', 'sample-check.json'), JSON.stringify(report, null, 1));
