#!/usr/bin/env node
/**
 * census-verify / coverage-gaps.mjs - which Census years and levels does the API publish for each served table that the site does NOT serve?
 *   1. level windows: probe one reference table (B01001) for every level x vintage (ACS 5-year 2009-2024, ACS 1-year 2005-2025) -> first/last published year per level
 *   2. table windows: probe each served table (base) and, for race-iterated tables, iteration H, at state level for every vintage
 *   3. served years per indicator and level: from the served extract (tag v5/v3)
 *   4. gap = published years within the level window and the table window, minus served years  (+ the unserved race iteration letters)
 * Output: <reports>/stat-census-coverage-gaps.csv  (indicator_id, family, table, survey, level, served_years, published_years, missing_years, note)
 *   node scripts/audits/census-verify/coverage-gaps.mjs [--tag=v5]
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, API, censusGet } from './lib/census-client.mjs';
import { loadAllSpecs } from './lib/specs.mjs';
import { EXTRACT_DIR, dirFor } from './lib/served.mjs';
import readline from 'node:readline';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const TAG = arg('tag', 'v5');
const REPORTS = arg('reports', 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports');
const Y5 = Array.from({ length: 16 }, (_, i) => 2009 + i); const Y1 = Array.from({ length: 21 }, (_, i) => 2005 + i).filter((y) => y !== 2020);
const LEVELS = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*', zcta: null };
const zq = (y) => (y <= 2019 ? 'for=zip%20code%20tabulation%20area:*&in=state:31' : 'for=zip%20code%20tabulation%20area:68001,68002,68003,68004,68005');
const probe = async (y, sv, tbl, geoq) => { const r = await censusGet(`${API}/${y}/acs/${sv}?get=NAME,${tbl}_001E&${geoq}`); return !!r && r.length > 1; };

// 1. level windows
const win = {};
for (const [sv, YS] of [['acs5', Y5], ['acs1', Y1]]) {
  win[sv] = {};
  for (const lv of Object.keys(LEVELS)) {
    if (sv === 'acs1' && (lv === 'tract' || lv === 'zcta')) { win[sv][lv] = []; continue; }
    win[sv][lv] = [];
    for (const y of YS) if (await probe(y, sv, 'B01001', lv === 'zcta' ? zq(y) : LEVELS[lv])) win[sv][lv].push(y);
  }
}
// 2. table windows (state level)
const specs = (await loadAllSpecs()).filter((s) => !s._config || true);
const tables = new Map();
for (const s of specs) { const k = `${s.survey || 'acs5'}|${s.table}`; if (!tables.has(k)) tables.set(k, { survey: s.survey || 'acs5', table: s.table, iter: false, ids: new Set() }); const t = tables.get(k); if (s.mode === 'iter') t.iter = true; t.ids.add(s.id); }
for (const t of tables.values()) {
  const YS = t.survey === 'acs1' ? Y1 : Y5;
  t.base = []; t.race = [];
  for (const y of YS) {
    if (await probe(y, t.survey, t.table, LEVELS.state)) t.base.push(y);
    if (t.iter && (await probe(y, t.survey, t.table + 'H', LEVELS.state))) t.race.push(y);
  }
}
// 3. served years per id per level (from the extract directory)
const served = {};
const dir = dirFor(TAG);
for (const f of fs.readdirSync(dir)) {
  const m = f.match(/^(state|county|place|zcta|tract)__(\d{4})\.jsonl$/); if (!m) continue;
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, f), { encoding: 'utf8' }), crlfDelay: Infinity });
  const seen = new Set();
  for await (const line of rl) { if (!line) continue; const id = line.slice(2, line.indexOf('"', 2)); if (seen.has(id)) continue; seen.add(id); ((served[id] ??= {})[m[1]] ??= new Set()).add(Number(m[2])); }
}
// 4. gaps
const rows = [];
for (const s of specs) {
  const sv = s.survey || 'acs5'; const t = tables.get(`${sv}|${s.table}`);
  const tableYears = new Set(s.mode === 'iter' ? t.race.length ? t.race : t.base : t.base);
  for (const lv of Object.keys(LEVELS)) {
    const lw = win[sv][lv]; if (!lw.length) continue;
    const pub = lw.filter((y) => tableYears.has(y) && (!s.years || (y >= s.years[0] && y <= s.years[1])) && (!s.levels || s.levels.includes(lv)));
    const have = served[s.id]?.[lv] ? [...served[s.id][lv]].sort() : [];
    const missing = pub.filter((y) => !have.includes(y));
    if (!pub.length && !have.length) continue;
    rows.push({ id: s.id, family: s.family, table: s.table, survey: sv, level: lv, served: have.join(' '), published: pub.join(' '), missing: missing.join(' '), n_missing: missing.length, note: have.length ? '' : 'series not served at this level at all' });
  }
}
const esc = (v) => { const x = String(v ?? ''); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
const cols = ['id', 'family', 'table', 'survey', 'level', 'served', 'published', 'missing', 'n_missing', 'note'];
const uniq = new Map(); for (const r of rows) uniq.set(`${r.id}|${r.table}|${r.level}|${r.survey}`, r);
const out = [...uniq.values()].sort((a, b) => b.n_missing - a.n_missing);
fs.writeFileSync(path.join(REPORTS, 'stat-census-coverage-gaps.csv'), cols.join(',') + '\n' + out.map((r) => cols.map((c) => esc(r[c])).join(',')).join('\n') + '\n');
fs.writeFileSync(path.join(SCRATCH, 'level-windows.json'), JSON.stringify({ win, tables: [...tables.values()].map((t) => ({ survey: t.survey, table: t.table, iter: t.iter, base: t.base, race: t.race })) }));
console.log('windows', JSON.stringify(Object.fromEntries(Object.entries(win).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([l, ys]) => [l, ys.length ? `${ys[0]}-${ys[ys.length - 1]}(${ys.length})` : '-']))]))));
console.log('gap rows', out.length, 'with missing years', out.filter((r) => r.n_missing).length, 'total missing id-level-years', out.reduce((a, r) => a + r.n_missing, 0));
