#!/usr/bin/env node
/**
 * census-verify / race-code-sweep.mjs - CLASS sweep behind stat-census-13 (the legacy economics R1 file labels race code 06 "Mixed/other" but holds NHPI values).
 * For every file the site serves OUTSIDE the shard tree (results_file_geo_index.json files that are not shard sources) plus every file that carries numeric race codes
 * or non-slug race labels, group the cells by (raw code, raw label, raw race_group) -> the race the fix engine gives them (normRow), take a stratified sample (one cell
 * per geography and id, spread over years, up to --cap per group) of cells whose indicator has an iterated Census formula, recompute the value on every race iteration A..I
 * of the same table / geography / vintage and report which iteration(s) the group really carries.
 *
 *   node scripts/audits/census-verify/race-code-sweep.mjs --out=<fix-reports dir> [--cap=100]
 * Output: <out>/stat-census-13-race-code-sweep.csv (file, code, label, race_group, engine_race, expected_iteration, matches_which_iteration, cells_checked, cells_matching_expected, share, visible_ids, verdict)
 * Read-only on public/data; every API response comes from / goes to the shared key-free cache.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, ROOT } from './lib/census-client.mjs';
import { loadAllSpecs } from './lib/specs.mjs';
import { pullGroup, groupLabels, resolveSpec, clearMem } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { normRow } from '../../data-quality/lib.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const OUT = arg('out'); const CAP = Number(arg('cap', 100)); if (!OUT) { console.error('--out required'); process.exit(2); }
const DATA = path.join(ROOT, 'public', 'data');
const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
const shardSources = new Set(JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'index.json'), 'utf8')).sources.map((s) => s.file || s));
const fileIndex = JSON.parse(fs.readFileSync(path.join(DATA, 'results_file_geo_index.json'), 'utf8')); const direct = Object.keys(fileIndex.files || fileIndex).filter((f) => !shardSources.has(f));
const classes = JSON.parse(fs.readFileSync(path.join(SCRATCH, 'sweep-classes.json'), 'utf8'));
const targets = [...new Set([...direct, ...classes.A_code.map((x) => x.f), ...classes.B_labelOnly.map((x) => x.f), ...classes.C_nonSlugGroup.map((x) => x.f)])].filter((f) => fs.existsSync(path.join(DATA, f)));
console.log('files to sweep', targets.length, '(served outside shards:', direct.length, ')');
const specs = await loadAllSpecs();
const specOf = (id) => specs.find((s) => s.id === id && s.mode === 'iter' && (s.survey || 'acs5') === 'acs5' && !s.years?.length ? true : s.id === id && s.mode === 'iter' && (s.survey || 'acs5') === 'acs5');
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips]));
const decimals = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const eq = (a, b) => b !== null && b !== undefined && Number.isFinite(b) && Math.abs(a - b) <= 0.5 * Math.pow(10, -decimals(a)) * 1.0001 + 1e-9;
const EXPECT = { white: ['H', 'A'], black: ['B'], aian: ['C'], asian: ['D'], nhpi: ['E'], other: ['F'], multiracial: ['G'], hispanic: ['I'] };
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const LET = 'ABCDEFGHI'.split('');
const rows = [];
async function valueAt(spec0, year, level, gid, letter) {
  const grp = await pullGroup(year, 'acs5', spec0.table + (letter || ''), level); if (grp.status !== 'ok') return null;
  const labels = (await groupLabels(year, 'acs5', spec0.table + (letter ? 'H' : ''))) || (await groupLabels(year, 'acs5', spec0.table)) || (await groupLabels(year, 'acs5', spec0.table + 'B')); if (!labels) return null;
  const spec = resolveSpec(spec0, labels); if (!spec) return null; const rec = grp.rows.get(gid); if (!rec) return null;
  const e = evaluate(spec, rec.vars); return e && e.value !== undefined && e.value !== null ? e.value : null;
}
const groups = new Map();   // key -> { file, code, label, rg, race, cells: Map(geoId|id -> cell[]), total, noSpec:Set }
for (const f of targets) {
  let raw; try { raw = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
  const rs = Array.isArray(raw) ? raw : raw.rows || raw.data || [];
  for (const r of rs) {
    const code = r.raceth ?? ''; const label = r.raceth_label ?? r.race_name ?? r.race_label ?? ''; const rg = r.race_group ?? '';
    const key = [f, code, label, rg].join('|'); let g = groups.get(key);
    if (!g) { let race = null; try { race = normRow(r).race.race ?? null; } catch { /* unmapped */ } g = { file: f, code, label, rg, race, cells: new Map(), total: 0, noSpec: new Set(), ids: new Set() }; groups.set(key, g); }
    g.total++; const id = r.indicator_id ?? r.indicator; if (id) g.ids.add(id);
    if (r.value === null || r.value === undefined || r.value === '' || r.suppressed === true || r.suppressed === 1) continue;
    const sp = specOf(id); if (!sp) { g.noSpec.add(id); continue; }
    const n = normRow(r); const level = n.geo.level; const gidS = String(n.geo.id ?? r.geography_id ?? r.geo_id); const year = Number(n.year); if (!level || !year || !Number.isFinite(Number(r.value))) continue;
    const gk = `${level}|${gidS}|${id}`; (g.cells.get(gk) ?? g.cells.set(gk, []).get(gk)).push({ id, level, gid: gidS, year, value: Number(r.value), sp });
  }
}
console.log('race groups', groups.size);
for (const g of groups.values()) {
  const all = [...g.cells.values()].map((a) => a.sort((x, y) => hash(`${x.gid}|${x.id}|${x.year}`) - hash(`${y.gid}|${y.id}|${y.year}`))[0]);
  // one cell per (level, geography) first (spread over all 93 counties / places), then the rest by hash
  const perGeo = new Map(); for (const c of all.sort((a, b) => hash(`${a.gid}|${a.id}|${a.year}`) - hash(`${b.gid}|${b.id}|${b.year}`))) { const k = `${c.level}|${c.gid}`; if (!perGeo.has(k)) perGeo.set(k, c); }
  const sample = [...perGeo.values()].slice(0, CAP);
  const exp = g.race ? EXPECT[g.race] : null; const tally = {}; let checked = 0, expHit = 0;
  for (const c of sample) {
    const gid = c.level === 'place' ? bridge.get(c.gid) : c.gid; if (!gid) continue;
    let any = false; const hit = [];
    if (g.race === 'all' || g.race === null || g.race === 'people_of_color' || !exp) { const v = await valueAt(c.sp, c.year, c.level, gid, null); if (v === null) continue; checked++; if (eq(c.value, v)) { hit.push('base'); expHit += g.race === 'all' ? 1 : 0; } for (const L of LET) { const x = await valueAt(c.sp, c.year, c.level, gid, L); if (eq(c.value, x)) hit.push(L); } }
    else { for (const L of LET) { const x = await valueAt(c.sp, c.year, c.level, gid, L); if (x !== null) any = true; if (eq(c.value, x)) hit.push(L); } if (!any) continue; checked++; if (exp.some((L) => hit.includes(L))) expHit++; }
    for (const L of hit) tally[L] = (tally[L] || 0) + 1;
  }
  const which = Object.entries(tally).sort((a, b) => b[1] - a[1]).filter(([, n]) => checked && n / checked >= 0.5).map(([L, n]) => `${L}:${n}`).join('+');
  const vis = [...g.ids].filter((i) => reg[i] && !reg[i].hidden && !reg[i].supersededBy).length;
  const share = checked ? expHit / checked : null;
  const verdict = !checked ? (g.noSpec.size ? 'not verifiable here (no Census formula for its ids)' : 'no cells to check') : g.race === 'people_of_color' || g.race === null ? (which ? `engine race ${g.race} but values equal ${which}` : 'no iteration matches') : share >= 0.8 ? 'OK' : share >= 0.4 ? 'MIXED: check' : `WRONG GROUP: values equal ${which || 'no single iteration'}`;
  rows.push([g.file, g.code, g.label, g.rg, g.race ?? '(unmapped)', exp ? exp.join('/') : g.race === 'all' ? 'base table' : '', which, checked, expHit, share === null ? '' : share.toFixed(2), vis + ' of ' + g.ids.size, verdict, g.total]);
  clearMem();
}
rows.sort((a, b) => (a[11] === 'OK') - (b[11] === 'OK') || a[0].localeCompare(b[0]));
const H = ['file', 'raw_code', 'raw_label', 'raw_race_group', 'engine_race', 'expected_iteration', 'matches_which_iteration', 'cells_checked', 'cells_matching_expected', 'share', 'visible_ids_of_ids', 'verdict', 'rows_in_group'];
const csv = [H, ...rows].map((r) => r.map((x) => (typeof x === 'string' && /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\n') + '\n';
fs.writeFileSync(path.join(OUT, 'stat-census-13-race-code-sweep.csv'), csv);
const bad = rows.filter((r) => /WRONG|MIXED|equal/.test(r[11]));
console.log('groups', rows.length, 'OK', rows.filter((r) => r[11] === 'OK').length, 'not verifiable', rows.filter((r) => /not verifiable|no cells/.test(r[11])).length, 'suspect', bad.length);
for (const r of bad) console.log(r.slice(0, 12).join(' | '));
