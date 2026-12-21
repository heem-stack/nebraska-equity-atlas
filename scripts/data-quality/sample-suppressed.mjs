#!/usr/bin/env node
/**
 * sample-suppressed.mjs -- independent check of EXPLICIT SUPPRESSED rows (value null + suppression_reason + denominator) against the live Census API.
 *
 *   node scripts/data-quality/sample-suppressed.mjs [--n=100] [--seed=20261220] [--file=geo_indicators_health_acs5_tract_suppressed_2015_2024.json,...]
 *
 * Why: a suppressed row is an accounting claim ("this cell exists and was withheld because its own universe is < 100 / 0"). The coverage matrix trusts the
 * row's `denominator`; this recomputes the indicator's own universe from the published ACS variables (derived here from the table's variable labels, NOT
 * from the producer's code) and checks, per sampled row:
 *   DENOM     row.denominator == API universe (exact)
 *   NUMER     row.numerator   == API numerator (exact), when the id has a numerator definition
 *   REASON    low_n => 1 <= universe < 100; zero_population => universe == 0
 *   IN_SCOPE  the race-table total <TABLE><letter>_001E >= 100 (the cell is in the coverage universe)
 * Universes (from the Census variable labels, all via ACS variables.json group metadata):
 *   B18101 under18 / 18_64 / 65plus : both sexes, parent rows of the age bands (Under 5 + 5-17 | 18-34 + 35-64 | 65-74 + 75+); numerator = those bands' "With a disability"
 *   B17010 child_poverty            : families with related children under 18 (below + at/above poverty, all family types); numerator = below-poverty part
 *   B17010 single_mother            : female householder, no spouse, with related children (below + at/above); numerator = below-poverty part
 *   B08201 one_person_no_vehicle    : 1-person households (all vehicle counts); numerator = 1-person households with no vehicle
 *   B22003 snap_households_below_poverty : households that received SNAP (all income); numerator = SNAP & below poverty
 *   B22003 poor_households_receiving_snap: households below poverty (SNAP or not);      numerator = SNAP & below poverty
 * Deterministic seeded sample; writes reports/sample-suppressed.json. Keys come from .env.local and are never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, readJson, rowsOf } from './lib.mjs';

const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).split('=').slice(1).join('=');
const N = Number(arg('n', 100));
let seed = Number(arg('seed', 20261220));
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const envTxt = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const CENSUS = (envTxt.match(/^CENSUS_API_KEY=(.+)$/m) ?? [])[1]?.trim().replace(/^["']|["']$/g, '');
const FILES = (arg('file', '') || 'geo_indicators_health_acs5_place_suppressed_2015_2024.json,geo_indicators_health_acs5_tract_suppressed_2015_2024.json,geo_indicators_social_services_acs5_place_suppressed_2015_2024.json,geo_indicators_social_services_acs5_tract_suppressed_2015_2024.json').split(',');
const L = { white: 'H', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I' };

// ── variable sets from the group metadata labels ──
const metaCache = new Map();
async function labels(table, year) {
  const k = `${table}|${year}`;
  if (metaCache.has(k)) return metaCache.get(k);
  let out = null;
  for (let a = 0; a < 4 && !out; a++) {
    const r = await fetch(`https://api.census.gov/data/${year}/acs/acs5/groups/${table}.json`);
    if (r.ok) { const v = (await r.json()).variables; out = Object.fromEntries(Object.entries(v).filter(([k2]) => /E$/.test(k2) && k2 !== 'NAME').map(([k2, x]) => [k2.slice(table.length + 1, -1), x.label.replace(/^Estimate!!/, '').replace(/:/g, '')])); }
    else await new Promise((s) => setTimeout(s, 500 * (a + 1)));
  }
  metaCache.set(k, out); return out;
}
const pick = (lab, f) => Object.entries(lab).filter(([, l]) => f(l)).map(([k]) => k);
async function defs(id, table, year, letter) {
  const lab = await labels(`${table}${letter}`, year); if (!lab) return null;
  const RACE = letter !== '';  // race iterations of B18101 use Under 18 / 18 to 64 / 65 and over, not the finer age bands
  const isParent = (l, tail) => l.endsWith(tail);
  if (/b18101_disability_under18/.test(id)) { const bands = RACE ? ['Under 18 years'] : ['Under 5 years', '5 to 17 years']; return { den: pick(lab, (l) => bands.some((b) => l.endsWith(`!!${b}`))), num: pick(lab, (l) => bands.some((b) => l.includes(`!!${b}!!With a disability`))) }; }
  if (/b18101_disability_18_64/.test(id)) { const bands = RACE ? ['18 to 64 years'] : ['18 to 34 years', '35 to 64 years']; return { den: pick(lab, (l) => bands.some((b) => l.endsWith(`!!${b}`))), num: pick(lab, (l) => bands.some((b) => l.includes(`!!${b}!!With a disability`))) }; }
  if (/b18101_disability_65plus/.test(id)) { const bands = RACE ? ['65 years and over'] : ['65 to 74 years', '75 years and over']; return { den: pick(lab, (l) => bands.some((b) => l.endsWith(`!!${b}`))), num: pick(lab, (l) => bands.some((b) => l.includes(`!!${b}!!With a disability`))) }; }
  const KIDS = 'With related children of the householder under 18 years';
  if (/b17010_family_child_poverty/.test(id)) return { den: pick(lab, (l) => isParent(l, `!!${KIDS}`)), num: pick(lab, (l) => isParent(l, `!!${KIDS}`) && l.includes('below poverty level')) };
  if (/b17010_single_mother/.test(id)) { const isFem = (l) => /!!Female householder, no (spouse|husband) present!!With related children of the householder under 18 years$/.test(l); return { den: pick(lab, isFem), num: pick(lab, (l) => isFem(l) && l.includes('below poverty level')) }; }
  if (/b08201_one_person_no_vehicle/.test(id)) return { den: pick(lab, (l) => l === 'Total!!1-person household'), num: pick(lab, (l) => l === 'Total!!1-person household!!No vehicle available') };
  if (/b22003_snap_households_below_poverty/.test(id)) return { den: pick(lab, (l) => l === 'Total!!Household received Food Stamps/SNAP in the past 12 months'), num: pick(lab, (l) => l.startsWith('Total!!Household received') && l.endsWith('below poverty level')) };
  if (/b22003_poor_households_receiving_snap/.test(id)) return { den: pick(lab, (l) => l.endsWith('below poverty level')), num: pick(lab, (l) => l.startsWith('Total!!Household received') && l.endsWith('below poverty level')) };
  return null;
}

const apiCache = new Map();
async function fetchVars(year, vars, level) {
  const GEOQ = { place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*' };
  const out = new Map();
  for (let i = 0; i < vars.length; i += 45) { // API limit 50 variables per call
    const chunk = vars.slice(i, i + 45);
    const url = `https://api.census.gov/data/${year}/acs/acs5?get=${chunk.join(',')}&${GEOQ[level]}&key=${CENSUS}`;
    const ck = `${year}|${level}|${chunk.join(',')}`;
    let j = apiCache.get(ck);
    if (j === undefined) { j = null; for (let a = 0; a < 4 && !j; a++) { const r = await fetch(url); if (r.ok) j = await r.json(); else if (r.status === 400 || r.status === 404 || r.status === 204) { apiCache.set(`${ck}|status`, r.status); break; } else await new Promise((s) => setTimeout(s, 700 * (a + 1))); } apiCache.set(ck, j); }
    if (!j) return null;
    const h = j[0];
    for (const row of j.slice(1)) {
      const geo = level === 'tract' ? `31${row[h.indexOf('county')]}${row[h.indexOf('tract')]}` : `31${row[h.indexOf('place')]}`;
      const m = out.get(geo) ?? {}; chunk.forEach((v, ix) => { m[v] = row[h.indexOf(v)] == null ? null : Number(row[h.indexOf(v)]); }); out.set(geo, m);
    }
  }
  return out;
}

// ── sample ──
const pool = [];
for (const f of FILES) {
  const p = path.join(DATA_DIR, f);
  if (!fs.existsSync(p)) { console.warn(`missing ${f}`); continue; }
  for (const r of rowsOf(readJson(p).json) ?? []) pool.push({ r, f });
}
const byId = new Map();
for (const x of pool) { const k = `${x.r.indicator_id}|${x.r.geography_level}`; if (!byId.has(k)) byId.set(k, []); byId.get(k).push(x); }
const strata = [...byId.keys()].sort();
const picks = [];
for (let i = 0; i < N; i++) { const arr = byId.get(strata[i % strata.length]); picks.push(arr[Math.floor(rnd() * arr.length)]); }

const res = { sampled: picks.length, checked: 0, passed: 0, failed: [], skipped: [], byClass: { DENOM: 0, NUMER: 0, REASON: 0, IN_SCOPE: 0 }, strata: strata.length, seed: Number(arg('seed', 20261220)) };
for (const { r } of picks) {
  const id = r.indicator_id, level = r.geography_level, year = r.year;
  const table = String(r.table ?? '').replace(/[A-I]$/, '').replace(/^(B\d{5}).*$/, '$1');
  const letter = r.race_group === 'all' ? '' : L[r.race_group];
  if (letter === undefined) { res.skipped.push({ id, why: `race ${r.race_group}` }); continue; }
  const d = await defs(id, table, year, letter);
  if (!d || !d.den.length) { res.skipped.push({ id, why: 'no variable definition' }); continue; }
  const tv = `${table}${letter}`;
  const need = [...new Set([...d.den, ...d.num].map((x) => `${tv}_${x}E`).concat(`${tv}_001E`))];
  const m = await fetchVars(year, need, level);
  if (!m) { res.skipped.push({ id, why: `api ${year} ${level} ${tv} (${need.length} vars)` }); continue; }
  const key = level === 'place' ? String(r.place_fips ?? r.geography_id).replace(/^(?=\d{5}$)/, '31') : String(r.geography_id);
  const g = m.get(key) ?? m.get(String(r.geography_id)) ?? null;
  res.checked++;
  const fails = [];
  if (!g) fails.push({ cls: 'IN_SCOPE', why: `geo ${key} not in API` });
  else {
    const sum = (xs) => xs.reduce((a, x) => a + (g[`${tv}_${x}E`] ?? 0), 0);
    const den = sum(d.den), num = sum(d.num), tot = g[`${tv}_001E`];
    if (den !== r.denominator) fails.push({ cls: 'DENOM', why: `row ${r.denominator} vs API ${den}` });
    if (typeof r.numerator === 'number' && num !== r.numerator) fails.push({ cls: 'NUMER', why: `row ${r.numerator} vs API ${num}` });
    if (r.suppression_reason === 'low_n' && !(den >= 1 && den < 100)) fails.push({ cls: 'REASON', why: `low_n but API universe ${den}` });
    if (r.suppression_reason === 'zero_population' && den !== 0) fails.push({ cls: 'REASON', why: `zero_population but API universe ${den}` });
    if (!(tot >= 100)) fails.push({ cls: 'IN_SCOPE', why: `race-table total ${tot} < 100` });
  }
  if (fails.length) { for (const f of fails) res.byClass[f.cls]++; res.failed.push({ id, level, geo: r.geography_id, race: r.race_group, year, reason: r.suppression_reason, fails }); } else res.passed++;
}
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'reports', 'sample-suppressed.json'), JSON.stringify(res, null, 1));
console.log(JSON.stringify({ sampled: res.sampled, checked: res.checked, passed: res.passed, failed: res.failed.length, skipped: res.skipped.length, byClass: res.byClass }, null, 1));
for (const f of res.failed.slice(0, 8)) console.log('FAIL', JSON.stringify(f));
for (const s of res.skipped.slice(0, 5)) console.log('SKIP', JSON.stringify(s));
process.exit(res.failed.length ? 1 : 0);
