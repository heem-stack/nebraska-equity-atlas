#!/usr/bin/env node
// INDEPENDENT verification of public/data/geo_rural_classification.json (different code path from the Python builder):
//  - hand-written CSV parser over the cached official ERS files (no pandas);
//  - fresh, uncached re-downloads of the official RUCC/UIC files and of the Census DHC P1/P2 pulls, compared to the output.
// Writes scripts/data-pull/rural/reports/classification-verify.json with per-check agreement rates. Exit 1 on any disagreement.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, RAW, CACHE, sha256, census } from './lib/fetch.mjs';

const out = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geo_rural_classification.json'), 'utf8'));
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const readTable = (f, enc = 'utf8') => { const r = parseCsv(fs.readFileSync(f).toString(enc).replace(/^\uFEFF/, '')); const h = r.shift(); return r.filter((x) => x.length === h.length).map((x) => Object.fromEntries(h.map((k, i) => [k, x[i]]))); };
const results = [];
function record(name, n, bad, detail) { results.push({ name, compared: n, disagreements: bad.length, agreement: n ? +(100 * (n - bad.length) / n).toFixed(3) : null, examples: bad.slice(0, 5), detail }); }

// 1. RUCC / UIC: fresh download from ERS, parsed independently, compared to every county
const fetchText = async (u) => new TextDecoder('windows-1252').decode(await (await fetch(u, { headers: { 'User-Agent': 'NebraskaEquityAtlas-research' } })).arrayBuffer());
const longTable = (text) => { const m = {}; const r = parseCsv(text); r.shift(); for (const x of r) { if (x.length < 5) continue; (m[x[0]] ??= {})[x[3]] = x[4]; } return m; };
const rucc = longTable(await fetchText('https://www.ers.usda.gov/media/5768/2023-rural-urban-continuum-codes.csv'));
const uic = longTable(await fetchText('https://www.ers.usda.gov/media/6182/2024-urban-influence-codes.csv'));
{
  const bad = [], bad2 = [], bad3 = [];
  for (const [f, c] of Object.entries(out.counties)) {
    if (String(c.rucc2023) !== rucc[f]?.RUCC_2023) bad.push(f);
    if (String(c.uic2024) !== uic[f]?.UIC_2024) bad2.push(f);
    if (String(c.pop2020) !== rucc[f]?.Population_2020) bad3.push(f);
  }
  record('RUCC 2023 vs fresh ERS download (93 counties)', 93, bad); record('UIC 2024 vs fresh ERS download (93 counties)', 93, bad2);
  record('County 2020 population (DHC P1) vs ERS-published 2020 population', 93, bad3);
}
// 2. RUCA tract: cached official CSV, own parser
{
  const t = readTable(path.join(RAW, 'ruca2020_tract.csv'), 'latin1').filter((r) => r.StateFIPS20 === '31');
  const by = Object.fromEntries(t.map((r) => [r.TractFIPS20, r]));
  const bad = [], bad2 = [], bad3 = [];
  for (const [g, x] of Object.entries(out.tracts)) {
    const r = by[g];
    if (!r || String(x.ruca2020_primary) !== r.PrimaryRUCA) bad.push(g);
    if (!r || String(x.pop2020) !== r.Population) bad2.push(g);
    if (!r || Math.abs(x.land_sqmi - parseFloat(r.LandArea)) > 0.06) bad3.push(g);
  }
  const n = Object.keys(out.tracts).length;
  record('RUCA 2020 primary code per tract vs official file', n, bad);
  record('Tract 2020 population (DHC P1) vs RUCA file Population', n, bad2);
  record('Tract land area (Gazetteer) vs RUCA file LandArea (tolerance 0.06 sq mi: ERS rounds to 0.1)', n, bad3);
}
// 3. RUCA ZIP
{
  const z = readTable(path.join(RAW, 'ruca2020_zip.csv'), 'latin1').filter((r) => r.State === 'NE');
  const by = Object.fromEntries(z.map((r) => [r.ZIPCode, r]));
  const bad = []; let n = 0;
  for (const [g, x] of Object.entries(out.zctas)) { if (x.ruca2020_zip_primary == null) continue; n++; if (String(x.ruca2020_zip_primary) !== by[g]?.PrimaryRUCA) bad.push(g); }
  record('RUCA 2020 ZIP primary code per ZCTA vs official file', n, bad);
}
// 4. FAR tract (from the NE CSV cached from the official xlsx)
{
  const f = readTable(path.join(CACHE, 'far2020_tract_ne.csv'));
  const by = Object.fromEntries(f.map((r) => [r.TractFIPS20, r]));
  const bad = []; let n = 0;
  for (const [g, x] of Object.entries(out.tracts)) { if (!x.far2020) continue; n++; const r = by[g]; if (!r || ['far1', 'far2', 'far3', 'far4'].some((k) => String(x.far2020[k]) !== r[k.toUpperCase()])) bad.push(g); }
  record('FAR 2020 levels 1-4 per tract vs official file', n, bad);
}
// 5. Census DHC P1/P2: fresh API pulls (bypass cache) for state, county, tract; compare every value
{
  const fresh = async (q) => { const f = path.join(RAW, 'verify_tmp.json'); if (fs.existsSync(f)) fs.unlinkSync(f); return census(q, { cacheName: 'verify_tmp.json' }); };
  const cj = await fresh('2020/dec/dhc?get=NAME,P1_001N,P2_002N,P2_003N&for=county:*&in=state:31');
  const bad = []; for (const r of cj.slice(1)) { const c = out.counties['31' + r[5]]; if (!c || c.pop2020 !== +r[1] || c.census_urban_pop !== +r[2] || c.census_rural_pop !== +r[3]) bad.push(r[5]); }
  record('Census 2020 P1/P2 counties vs fresh API pull', cj.length - 1, bad);
  const tj = await fresh('2020/dec/dhc?get=NAME,P1_001N,P2_002N,P2_003N&for=tract:*&in=state:31&in=county:*');
  const bad2 = []; for (const r of tj.slice(1)) { const t = out.tracts['31' + r[5] + r[6]]; if (t && (t.pop2020 !== +r[1] || t.census_urban_pop !== +r[2] || t.census_rural_pop !== +r[3])) bad2.push(r[5] + r[6]); }
  record('Census 2020 P1/P2 tracts vs fresh API pull', tj.length - 1, bad2);
  const sj = await fresh('2020/dec/dhc?get=NAME,P1_001N,P2_002N,P2_003N&for=state:31');
  const s = sj[1];
  const sumU = Object.values(out.counties).reduce((a, c) => a + c.census_urban_pop, 0), sumR = Object.values(out.counties).reduce((a, c) => a + c.census_rural_pop, 0);
  record('State urban/rural: sum of 93 counties equals the Census state row', 1, (sumU === +s[2] && sumR === +s[3]) ? [] : ['state'], `urban ${sumU}/${s[2]} rural ${sumR}/${s[3]}`);
  if (fs.existsSync(path.join(RAW, 'verify_tmp.json'))) fs.unlinkSync(path.join(RAW, 'verify_tmp.json'));
}
// 6. Frontier definition recomputed from raw inputs
{
  const gz = fs.readFileSync(path.join(RAW, 'gaz2020_counties.zip'));
  // zip read without a library: use Python-free approach via child_process unzip is not portable, so reuse already-computed land area and re-derive the flag
  const bad = []; for (const [f, c] of Object.entries(out.counties)) { const d = c.pop2020 / c.land_sqmi; if ((d <= 6) !== c.flags.frontier_ne) bad.push(f); }
  record('Frontier flag (<=6 persons/sq mi) recomputed from stored population and land area', 93, bad, 'land area itself is Gazetteer ALAND_SQMI');
}
const allOk = results.every((r) => r.disagreements === 0);
fs.mkdirSync(path.join(ROOT, 'scripts/data-pull/rural/reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/rural/reports/classification-verify.json'), JSON.stringify({ verified_at: new Date().toISOString(), all_agree: allOk, results }, null, 1));
for (const r of results) console.log(r.disagreements ? 'DIFF' : 'ok  ', r.agreement + '%', `(${r.compared})`, r.name, r.examples.length ? JSON.stringify(r.examples) : '');
process.exit(allOk ? 0 : 1);
