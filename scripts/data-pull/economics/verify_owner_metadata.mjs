#!/usr/bin/env node
// Read-only evidence pull for the owner-metadata close-out (no public/data writes).
// 1) per_capita_income (geo_indicators_county_allrace.json, county, 2022) vs ACS 5-year B19301 race iterations
// 2) nea_economics_snap_takeup rows vs ACS B22005 / S2201 candidates (only prints a comparison)
// 3) Census API `concept` strings for the iteration groups used (the race-basis evidence)
// Key is read from .env.local and never printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const envTxt = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
const KEY = (envTxt.match(/^\s*CENSUS_API_KEY\s*=\s*(.+?)\s*$/m) || [])[1]?.replace(/^["']|["']$/g, '');
if (!KEY) { console.error('CENSUS_API_KEY missing in .env.local — stop'); process.exit(2); }

const OUT = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let a = 0; a < 4; a++) {
    const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'key=' + KEY);
    if (r.ok) return r.json();
    if (r.status === 204) return [];
    await sleep(800 * (a + 1));
  }
  throw new Error('fetch failed ' + url.split('?')[0]);
}
const L = (f) => { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data', f), 'utf8')); return Array.isArray(j) ? j : (j.rows || Object.values(j).find(Array.isArray)); };

const res = { generated: new Date().toISOString(), concepts: {}, per_capita_income: {}, snap: {} };

// ---- 3) concept strings
for (const g of ['B19301', 'B19301B', 'B19301C', 'B19301D', 'B19301E', 'B19301F', 'B19301G', 'B19301H', 'B19301I', 'B22005B', 'B22005H', 'B22005I']) {
  try {
    const j = await get(`https://api.census.gov/data/2022/acs/acs5/groups/${g}.json`);
    res.concepts[g] = j.variables?.[`${g}_001E`]?.concept ?? null;
  } catch (e) { res.concepts[g] = 'ERR ' + e.message; }
  await sleep(120);
}

// ---- 1) per_capita_income
const rows = L('geo_indicators_county_allrace.json').filter((r) => r.indicator_id === 'per_capita_income' && r.geo_type === 'county');
res.per_capita_income.labels = [...new Set(rows.map((r) => `${r.raceth}=${r.raceth_label}`))];
const ITER = { White: 'H', Black: 'B', 'Black/African American': 'B', 'American Indian/Alaska Native': 'C', 'Native American': 'C', Asian: 'D', 'Native Hawaiian/Pacific Islander': 'E', NHPI: 'E', Other: 'F', 'Mixed/other': 'F', Multiracial: 'G', Latino: 'I', 'Hispanic/Latino': 'I', Hispanic: 'I' };
const api = {};
for (const L2 of ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']) {
  const j = await get(`https://api.census.gov/data/2022/acs/acs5?get=B19301${L2}_001E&for=county:*&in=state:31`);
  const m = {}; for (const r of j.slice(1)) m['31' + r[2]] = Number(r[0]);
  api[L2] = m; await sleep(150);
}
let cmp = 0, same = 0; const diffs = []; const byLabel = {};
for (const r of rows) {
  const it = ITER[r.raceth_label]; if (!it) { byLabel[r.raceth_label] = byLabel[r.raceth_label] ?? { n: 0, same: 0, note: 'no iteration mapped' }; continue; }
  const a = api[it]?.[r.geo_code_long]; const v = Number(r.value);
  if (a == null || a < 0 || !Number.isFinite(v)) continue;
  cmp++; const ok = Math.abs(a - v) <= 1; if (ok) same++; else if (diffs.length < 8) diffs.push({ geo: r.geo_code_long, label: r.raceth_label, file: v, api: a, iter: it });
  const b = byLabel[r.raceth_label] = byLabel[r.raceth_label] ?? { n: 0, same: 0, iter: it }; b.n++; if (ok) b.same++;
}
res.per_capita_income.compared = cmp; res.per_capita_income.within1dollar = same; res.per_capita_income.byLabel = byLabel; res.per_capita_income.diffs = diffs;

// ---- 2) SNAP take-up candidates
const sn = L('geo_indicators_economics__snap_takeup.json');
res.snap.rows = sn.map((r) => ({ y: r.year, race: r.raceth_label, geo: r.geo_code_long, m: r.measure, v: r.value }));
const cand = {};
for (const [yr, ds] of [[2024, 'acs5'], [2024, 'acs1'], [2023, 'acs5'], [2023, 'acs1']]) {
  for (const it of ['B', 'H', 'I']) {
    try {
      const j = await get(`https://api.census.gov/data/${yr}/acs/${ds}?get=B22005${it}_001E,B22005${it}_002E&for=state:31`);
      const t = Number(j[1][0]), s = Number(j[1][1]);
      cand[`${yr}_${ds}_${it}`] = { total: t, snap: s, pct: +(100 * s / t).toFixed(2) };
    } catch (e) { cand[`${yr}_${ds}_${it}`] = 'ERR'; }
    await sleep(120);
  }
}
res.snap.api_state_B22005 = cand;

if (OUT) fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
console.log(JSON.stringify({ concepts: res.concepts, pci: { compared: cmp, within1dollar: same, byLabel, diffs }, snap: { rows: res.snap.rows, api: cand } }, null, 1));
