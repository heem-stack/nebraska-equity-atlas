#!/usr/bin/env node
/**
 * census-verify / stat-census-12.mjs - triage of the staged cells that no candidate formula reproduced (main's list, 2026-12-25):
 *   (a) nea_sj_acs_pct_elder_poverty   (b) DEM001   (c) acs_racial_composition_zcta   (d) acs5_2024.moved_in_past_year   (e) broadband Hispanic   (f) deep poverty, PM2.5
 *
 *   node scripts/audits/census-verify/stat-census-12.mjs --out=<fix-reports dir>
 *
 * Findings it produces (all read-only; the API key is used in-process only):
 *  - PUMS ROUTE: deep poverty and elder poverty by race are NOT table values: they reproduce EXACTLY from the Census PUMS API (microdata, person weights): race alone NOT Hispanic
 *    (White, Black, AIAN, Asian), Hispanic of any race; elder = age 65+ below 100 percent of poverty, deep = below 50 percent. Margins from the 80 replicate weights
 *    (ACS rule SE = sqrt(4/80 * sum (X_r - X)^2), moe90 = 1.645 SE). Written as a staged phase (moe-pums) for moe-stage.mjs.
 *  - moved_in_past_year 'all': the served 86.800696 is the SAME-HOUSE share (B07003_004/_001), not the movers share; correct value and margin from B07003.
 *  - PM2.5 by race (derived series): recomputed from the API tract race counts and the staged tract PM2.5 values.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, ROOT, censusGet, API } from './lib/census-client.mjs';
import { pullGroup, clearMem } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const OUTDIR = arg('out'); if (!OUTDIR) { console.error('--out required'); process.exit(2); }
const PH = path.join(SCRATCH, 'out', 'moe-pums'); fs.mkdirSync(PH, { recursive: true });
const decimals = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const eqv = (served, api) => api !== null && Number.isFinite(api) && (decimals(served) >= 8 ? Math.abs(served - api) <= 1e-9 * Math.max(1, Math.abs(served)) : Math.abs(served - api) <= 0.5 * Math.pow(10, -decimals(served)) * 1.0001 + 1e-9);
const result = { generatedAt: new Date().toISOString() };

// ---------- PUMS: elder + deep poverty by race, state 31, ACS 5-year 2024, with replicate-weight margins ----------
const R = (n, a, b) => Array.from({ length: b - a + 1 }, (_, i) => `PWGTP${a + i}`).slice(0, n);
const base = await censusGet(`${API}/2024/acs/acs5/pums?get=SERIALNO,SPORDER,PWGTP,POVPIP,RAC1P,HISP,AGEP&for=state:31`);
const hdr = base[0]; const ix = Object.fromEntries(hdr.map((h, i) => [h, i]));
const P = base.slice(1).map((x) => ({ k: x[ix.SERIALNO] + '|' + x[ix.SPORDER], w: +x[ix.PWGTP], pov: x[ix.POVPIP] === '' || x[ix.POVPIP] === null || +x[ix.POVPIP] < 0 ? null : +x[ix.POVPIP], rac: +x[ix.RAC1P], hisp: +x[ix.HISP], age: +x[ix.AGEP], rw: new Float32Array(80) }));
const byKey = new Map(P.map((p, i) => [p.k, i]));
for (const [a, b] of [[1, 40], [41, 80]]) {
  const r = await censusGet(`${API}/2024/acs/acs5/pums?get=SERIALNO,SPORDER,${R(40, a, b).join(',')}&for=state:31`);
  const h = r[0]; const k1 = h.indexOf('SERIALNO'), k2 = h.indexOf('SPORDER');
  for (const x of r.slice(1)) { const i = byKey.get(x[k1] + '|' + x[k2]); if (i === undefined) continue; for (let j = 0; j < h.length; j++) { const m = /^PWGTP(\d+)$/.exec(h[j]); if (m) P[i].rw[+m[1] - 1] = +x[j]; } }
}
const GROUP = { aian: (p) => [3, 4, 5].includes(p.rac) && p.hisp === 1, asian: (p) => p.rac === 6 && p.hisp === 1, black: (p) => p.rac === 2 && p.hisp === 1, hispanic: (p) => p.hisp !== 1, white: (p) => p.rac === 1 && p.hisp === 1 };
const rateOf = (f, thr, ageOk, wf) => { let n = 0, d = 0; for (const p of P) if (p.pov !== null && ageOk(p) && f(p)) { const w = wf(p); d += w; if (p.pov < thr) n += w; } return d ? { v: 100 * n / d, n, d } : null; };
function est(f, thr, ageOk) {
  const pt = rateOf(f, thr, ageOk, (p) => p.w); if (!pt) return null;
  let s = 0; for (let r = 0; r < 80; r++) { const e = rateOf(f, thr, ageOk, (p) => p.rw[r]); s += (e.v - pt.v) ** 2; }
  const se = Math.sqrt(4 / 80 * s); return { value: pt.v, moe: 1.645 * se, num: pt.n, den: pt.d };
}
const served = {};   // from the shard-independent staged rows (extract tag moe5)
const exRows = fs.readFileSync(path.join(SCRATCH, 'extract', 'moe5', 'state__2024.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
const SER = { nea_sj_acs_pct_elder_poverty: [100, (p) => p.age >= 65], nea_sj_acs_pct_deep_poverty: [50, () => true] };
const patches = []; const formulas = {};
for (const [id, [thr, ageOk]] of Object.entries(SER)) {
  const rows = exRows.filter((r) => r[0] === id && r[3] !== null); const seen = new Set(); let ok = 0;
  for (const r of rows) {
    const k = r[2]; if (seen.has(k)) continue; seen.add(k);
    const f = GROUP[k]; if (!f) continue;
    const e = est(f, thr, ageOk);
    if (e && eqv(r[3], e.value)) { ok++; patches.push({ series: id, level: 'state', gid: r[1], year: '2024', year_key: '2024', race: k, measure: r[8]?.m ?? null, value: r[3], api_value: e.value, moe: e.moe, moe_level: 90, num: e.num, den: e.den, moe_basis: 'replicate_weights', white_definition: null, formula: `PUMS API 2024 acs5: ${id === 'nea_sj_acs_pct_elder_poverty' ? 'age 65+' : 'all ages'} below ${thr} percent of poverty; race alone not Hispanic (Hispanic = any race); SE from 80 replicate weights, moe90 = 1.645 SE`, src: r[7] }); }
  }
  formulas[id] = { candidates: [{ name: 'PUMS person weights, replicate-weight SE', cellsReproduced: ok }], shown: seen.size, shownNoMoe: seen.size, already: 0, patched: ok, notReproduced: seen.size - ok };
}
fs.writeFileSync(path.join(PH, 'moe-patch.jsonl'), patches.map((p) => JSON.stringify(p)).join('\n') + '\n');
fs.writeFileSync(path.join(PH, 'formulas.json'), JSON.stringify(formulas, null, 1));
result.pums = formulas; console.log('PUMS', JSON.stringify(Object.fromEntries(Object.entries(formulas).map(([k, v]) => [k, `${v.patched}/${v.shown}`]))));

// ---------- moved_in_past_year 'all' (state 2024): B07003 ----------
{
  const g = await pullGroup(2024, 'acs5', 'B07003', 'state'); const v = g.rows.get('31').vars;
  const same = evaluate({ kind: 'rate', num: [4], den: [1], scale: 100 }, v); const movers = evaluate({ kind: 'rate', num: [7, 10, 13, 16], den: [1], scale: 100 }, v);
  result.moved_all = { served: 86.800696, sameHouseShare: same.value, sameHouseMatches: eqv(86.800696, same.value), moversShare: movers.value, moversMoe: movers.moe, check_100_minus_same: 100 - same.value, num: movers.num, den: movers.den };
  console.log('moved all', JSON.stringify(result.moved_all));
}

// ---------- PM2.5 by race: recompute from the API tract counts and the staged tract PM2.5 ----------
const DATA = path.join(ROOT, 'public', 'data');
const tractPm = new Map();   // year -> Map(tract -> pm)
for (const f of ['geo_indicators_environment_cdc_air_tract_2001_2008.json', 'geo_indicators_environment_cdc_air_tract_2009_2015.json', 'geo_indicators_environment_cdc_air_tract_2016_2022.json']) {
  const j = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, '')); const rows = Array.isArray(j) ? j : j.rows;
  for (const r of rows) if (r.indicator_id === 'nea_env_pm25_annual_mean' && r.value !== null && !r.suppressed) { const y = String(r.year); (tractPm.get(y) ?? tractPm.set(y, new Map()).get(y)).set(String(r.geography_id), r.value); }
}
const derived = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_indicators_environment_derived_race_exposure_county.json'), 'utf8').replace(/^\uFEFF/, '')); const dRows = Array.isArray(derived) ? derived : derived.rows;
const LET = { all: [null], white: ['H', 'A'], black: ['B'], aian: ['C'], asian: ['D'], nhpi: ['E'], other: ['F'], multiracial: ['G'], hispanic: ['I'] };
const pm = { exposure: { n: 0, ok: 0, byYear: {}, bad: [] }, quintile: { n: 0, ok: 0, byYear: {}, bad: [] } };
for (const year of ['2012', '2016', '2019', '2022']) {
  const pmY = tractPm.get(year); if (!pmY) continue;
  const pops = {};
  for (const [race, ls] of Object.entries(LET)) for (const L of ls) { const g = await pullGroup(Number(year), 'acs5', 'B01001' + (L || ''), 'tract'); if (g.status === 'ok') (pops[race] ??= {})[L || 'all'] = g.rows; }
  const vals = [...pmY.values()].sort((a, b) => a - b); const rank = Math.ceil(0.8 * vals.length); const p80 = vals[rank - 1];
  const exp = (race, L, county) => { const rows = pops[race]?.[L || 'all']; if (!rows) return null; let n = 0, d = 0, q = 0, tr = 0; for (const [t, rec] of rows) { if (!t.startsWith(county) || !pmY.has(t)) continue; const w = rec.vars[1]?.E; if (!(w > 0)) continue; tr++; n += w * pmY.get(t); d += w; if (pmY.get(t) >= p80) q += w; } return d ? { v: n / d, d, q, tr } : null; };
  for (const r of dRows) {
    if (String(r.year) !== year || r.suppressed || r.value === null || r.geography_level !== 'county') continue;
    const isExp = r.indicator_id === 'nea_env_pm25_exposure_by_race', isQ = r.indicator_id === 'nea_env_pm25_top_quintile_tract_share_by_race'; if (!isExp && !isQ) continue;
    const T = isExp ? pm.exposure : pm.quintile; T.n++; T.byYear[year] ??= { n: 0, ok: 0 }; T.byYear[year].n++;
    let hit = false; for (const L of LET[r.race_group] || []) { const e = exp(r.race_group, L, String(r.geography_id)); if (!e) continue; const v = isExp ? e.v : 100 * e.q / e.d; if (eqv(r.value, isExp ? v : v)) { hit = true; break; } }
    if (hit) { T.ok++; T.byYear[year].ok++; } else if (T.bad.length < 12) T.bad.push([r.geography_id, r.race_group, year, r.value]);
  }
  clearMem();
}
result.pm25 = pm; console.log('PM2.5 exposure', pm.exposure.ok + '/' + pm.exposure.n, JSON.stringify(pm.exposure.byYear), '| top-quintile', pm.quintile.ok + '/' + pm.quintile.n, JSON.stringify(pm.quintile.byYear));
fs.writeFileSync(path.join(OUTDIR, 'stat-census-12-evidence.json'), JSON.stringify(result, null, 1));
