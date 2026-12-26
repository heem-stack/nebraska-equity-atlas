#!/usr/bin/env node
/**
 * build-aian-place-corrections.mjs -- stat-datawriter (stat-census-5, critical). The legacy place files mapped ACS race-iteration letter A (White ALONE) to
 * race 'aian' for place-level 2022 bachelor_degree_rate (C15002) and owner_occupancy_rate (B25003). This script
 *   1. pulls the REAL AIAN iteration (C15002C, B25003C; ACS 5-year 2022, every Nebraska place) from api.census.gov (key read from .env.local in-process,
 *      never printed or stored; raw public responses cached key-free under gate-scratch/source-cache/census),
 *   2. VALIDATES the formula by reproducing the served (wrong) A values from the ORIGINAL file (C15002A / B25003A must match 100%),
 *   3. writes scripts/data-quality/fix-keys/aian-place-2022-corrections.json: one correction per served 'aian' cell
 *      ([ind, level, geoId, race, year, measure, {set}]), applied by the fix-engine action apply_corrections (reversible).
 * Formulas (verified by stat-census against the served values): bachelor_degree_rate = (C15002_006 + C15002_011) / C15002_001 x 100;
 *                                                               owner_occupancy_rate = B25003_002 / B25003_001 x 100. Rounded to 2 decimals like the served rows.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CACHE = 'C:/Users/meeha/gate-scratch/source-cache/census/acs5_2022_place';
fs.mkdirSync(CACHE, { recursive: true });
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/).map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]));
const KEY = env.CENSUS_API_KEY;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pull(table) {
  const f = path.join(CACHE, `${table}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const url = `https://api.census.gov/data/2022/acs/acs5?get=NAME,group(${table})&for=place:*&in=state:31${KEY ? `&key=${KEY}` : ''}`;
  for (let a = 0; a < 5; a++) {
    const r = await fetch(url);
    if (r.ok) { const j = await r.json(); fs.writeFileSync(f, JSON.stringify(j)); return j; }
    if (r.status === 429 || r.status >= 500) { await sleep(2000 * (a + 1)); continue; }
    throw new Error(`census ${table}: HTTP ${r.status}`);
  }
  throw new Error(`census ${table}: failed`);
}
const toObjs = (j) => { const h = j[0]; return j.slice(1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
const num = (v) => { const n = Number(v); return v == null || v === '' || !Number.isFinite(n) || n <= -555555555 ? null : n; };
const cleanName = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

// the served rows round half to even (5.625 -> 5.62), like the pipeline that wrote them
const round2 = (x) => { const y = x * 100; const f = Math.floor(y); const d = y - f; return (Math.abs(d - 0.5) < 1e-9 ? (f % 2 === 0 ? f : f + 1) : Math.round(y)) / 100; };
const SPEC = {
  bachelor_degree_rate: { file: 'geo_indicators_fold_education.json', table: 'C15002', numVars: [6, 11], denVar: 1 },
  owner_occupancy_rate: { file: 'geo_indicators_fold_housing.json', table: 'B25003', numVars: [2], denVar: 1 },
  // same letter bug in the legacy city file: C23002A (White alone) served as 'aian'. C23002 lines 7/20 civilian employed and 8/21 unemployed, ages 16-64, male + female (formula reproduces the served White-alone cells 478/478)
  unemployment_rate: { file: 'geo_indicators_city.json', table: 'C23002', numVars: [8, 21], denVars: [7, 8, 20, 21] },
};
const v = (o, t, i, L) => num(o[`${t}${L}_${String(i).padStart(3, '0')}E`]);
const libUrl = 'file:///' + path.join(ROOT, 'scripts/data-quality/lib.mjs').replace(/\\/g, '/');
const { normRow } = await import(libUrl);
const readOriginal = (file) => { const p = path.join('C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/dq-originals', file); return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); };

const out = []; const report = {};
for (const [ind, s] of Object.entries(SPEC)) {
  const A = new Map(); const C = new Map();
  for (const o of toObjs(await pull(`${s.table}A`))) A.set(cleanName(o.NAME), o);
  for (const o of toObjs(await pull(`${s.table}C`))) C.set(cleanName(o.NAME), o);
  const rate = (o, L) => { const dens = (s.denVars ?? [s.denVar]).map((i) => v(o, s.table, i, L)); const den = dens.some((x) => x == null) ? null : dens.reduce((a, b) => a + b, 0); const ns = s.numVars.map((i) => v(o, s.table, i, L)); if (den == null || ns.some((x) => x == null)) return null; const nm = ns.reduce((a, b) => a + b, 0); return { num: nm, den, value: den > 0 ? round2(nm / den * 100) : null }; };
  const orig = readOriginal(s.file).filter((r) => r.indicator_id === ind && (r.geography_level === 'place' || r.geography_level === 'City') && String(r.year) === '2022' && r.race_group === 'aian');
  let aMatch = 0, aTotal = 0, noName = 0, made = 0, nul = 0;
  for (const r of orig) {
    // the legacy city file keeps the 'CDP' word in a CDP's name and truncates 'Boys Town' to 'Boys'
    const nm = [r.geography_name, String(r.geography_name).replace(/ CDP$/, ''), r.geography_name === 'Boys' ? 'Boys Town' : null].find((x) => x && A.has(x)) ?? r.geography_name; const a = A.get(nm); const c = C.get(nm);
    if (!a) { noName++; }
    else { const x = rate(a, 'A'); aTotal++; if (x && x.value != null && r.value != null && Math.abs(x.value - Number(r.value)) < 0.006) aMatch++; else if (r.value != null) (report._mismatch ??= []).push(`${ind} ${r.geography_name}: served ${r.value} vs A ${x ? x.value : 'n/a'}`); }
    const n = normRow(r);
    const key = [n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure];
    const x = c ? rate(c, 'C') : null;
    if (x && x.den > 0 && x.value != null && (x.value === 0 || x.value === 100)) {
      // same rule the engine applies to the other race rows of these series: an exact 0 / 100 rate in a small place-level group is a small-cell artifact
      out.push([...key, { value: null, numerator: x.num, denominator: x.den, suppressed: true, suppression_reason: 'exact 0/100 rate in a small geography/group (small-cell artifact)', source: `acs5_2022_${s.table}C`, raceth_label: 'American Indian/Alaska Native' }]); nul++;
    } else if (x && x.den > 0 && x.value != null) {
      out.push([...key, { value: x.value, numerator: x.num, denominator: x.den, suppressed: false, suppression_reason: null, source: `acs5_2022_${s.table}C`, raceth_label: 'American Indian/Alaska Native' }]); made++;
    } else {
      out.push([...key, { value: null, suppressed: true, suppression_reason: c ? 'no_estimate_zero_aian_population' : 'no_estimate_not_published_for_aian', source: `acs5_2022_${s.table}C`, raceth_label: 'American Indian/Alaska Native' }]); nul++;
    }
  }
  report[ind] = { ...(report[ind] ?? {}), servedAianCells: orig.length, formulaReproducesServedA: `${aMatch}/${aTotal}`, noNameMatch: noName, refilled: made, noEstimate: nul };
}
fs.writeFileSync(path.join(ROOT, 'scripts/data-quality/fix-keys/aian-place-2022-corrections.json'), JSON.stringify({ _doc: 'stat-census-5: real AIAN (iteration C) place 2022 cells replacing White-alone values; generated by scripts/data-pull/wiring/build-aian-place-corrections.mjs; applied by fix action apply_corrections. Row = [indicator_id, level, geo id, race, year, measure, {fields to set}].', report, rows: out }));
console.log(JSON.stringify(report, null, 1));
