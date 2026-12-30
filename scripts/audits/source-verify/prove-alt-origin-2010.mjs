#!/usr/bin/env node
/**
 * prove-alt-origin-2010.mjs -- Wave 1D lineage proof for the 54,663 cells that the verifier calls origin_not_published (Wave 1A, 2026-12-28):
 *   (1) acs5_b14007_{enrolled_students,college_students,enrolled_rate}, 2010 and 2011: the table B14007 is not published for those vintages, but the generator
 *       (education/census/acs/catalog.mjs B14007_BACKFILL) builds them from the race iterations C14007A-I (published for every vintage): enrolled = line 2, college or
 *       graduate school = line 6, rate = line 2 / line 1; race rows = iteration letters, 'all' = sum of iterations A-G.
 *   (2) acs_{unemployment_rate_v2,labor_force_participation_rate,employment_population_ratio}, all-race 2010: B23025 starts in 2011; the generator
 *       (workforce_jobs/acs/specs.py section 6) uses B23001 (same counts) for the all-race 2010 vintage.
 * Re-derives every served cell from the Census API (cached read-through, key read in-process only, never printed) and writes the result.
 *   node scripts/audits/source-verify/prove-alt-origin-2010.mjs [--offline] [--out <file>]
 * Read-only for public/data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pullGroup, groupLabels } from './lib/backends/acs.mjs';
import { setOffline } from './lib/cache.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const args = process.argv.slice(2);
if (args.includes('--offline')) setOffline(true);
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(ROOT, 'scripts', 'audits', 'source-verify', 'manifest', 'evidence', 'alt-origin-b14007-b23025-2010.json');
const rd = (f) => { const d = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, '')); return Array.isArray(d) ? d : d.rows ?? d.data; };
const LETTER = { white: 'H', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I' };
// place rows carry the 2010-vintage Census place code in vintage_place_code where it differs from the current place_fips (e.g. Inland 3124055 vs 3124005)
const gidOf = (r) => (r.geography_level === 'place' ? r.vintage_place_code ?? r.place_fips : r.geography_id);
const tol = (id) => (/_rate$|ratio$/.test(id) || /^acs_/.test(id) ? 0.0501 : 0.0001);

// one cell per (series, level, geography, race, year): the same cell can sit in more than one source file; the row that carries a value wins
const uniq = (rows) => { const m = new Map(); for (const r of rows) { const k = [r.indicator_id, r.geography_level, gidOf(r), r.race_group, r.year].join("|"); const cur = m.get(k); if (!cur || ((cur.suppressed || cur.value == null) && !(r.suppressed || r.value == null))) m.set(k, r); } return [...m.values()]; };
const stat = {};
const bump = (k, f, sample) => { const s = (stat[k] ??= { served: 0, compared: 0, match: 0, mismatch: 0, hiddenNotCompared: 0, noOriginRow: 0, samples: [] }); s[f]++; if (sample && s.samples.length < 5) s.samples.push(sample); };

// ---------------------------------------------------------------- (1) B14007 backfill from C14007A-I
const b14 = [];
for (const f of ['statecounty', 'place', 'tract']) for (const sfx of ['', '_suppressed']) b14.push(...rd(`geo_indicators_education_census_backfill_${f}_2010_2011${sfx}.json`));
const bySeries = uniq(b14.filter((r) => /^acs5_b14007_/.test(r.indicator_id)));
const need = new Set(bySeries.map((r) => `${r.year}|${r.geography_level}`));
const tables = new Map();   // year|level|letter -> rows Map
for (const k of need) { const [y, level] = k.split('|'); for (const L of 'ABCDEFGHI') tables.set(`${y}|${level}|${L}`, await pullGroup(Number(y), 'acs5', 'C14007' + L, level, null)); }
const ev = (y, level, L, gid, n) => { const t = tables.get(`${y}|${level}|${L}`); if (!t || t.status !== 'ok') return undefined; const row = t.rows.get(gid); if (!row) return undefined; const e = row.vars[n]?.E; return typeof e === 'number' ? e : null; };
function b14Origin(r) {
  const y = r.year, level = r.geography_level, gid = gidOf(r); const [n, d] = r.indicator_id.endsWith('enrolled_rate') ? [2, 1] : r.indicator_id.endsWith('enrolled_students') ? [2, null] : [6, null];
  const letters = r.race_group === 'all' ? 'ABCDEFG'.split('') : [LETTER[r.race_group]];
  let num = 0, den = 0;
  for (const L of letters) { const a = ev(y, level, L, gid, n); if (a === undefined) return undefined; if (a === null) return null; num += a; if (d) { const b = ev(y, level, L, gid, d); if (b === undefined) return undefined; if (b === null) return null; den += b; } }
  return d ? (den > 0 ? 100 * num / den : null) : num;
}
for (const r of bySeries) {
  const key = `${r.indicator_id}|${r.geography_level}|${r.year}`;
  bump(key, 'served');
  if (r.suppressed || r.value === null || r.value === undefined) { bump(key, 'hiddenNotCompared'); continue; }
  const o = b14Origin(r);
  if (o === undefined) { bump(key, 'noOriginRow', [r.geography_id, r.race_group]); continue; }
  if (o === null) { bump(key, 'noOriginRow', [r.geography_id, r.race_group, 'origin null']); continue; }
  bump(key, 'compared');
  if (Math.abs(o - r.value) <= tol(r.indicator_id)) bump(key, 'match'); else bump(key, 'mismatch', [r.geography_id, r.race_group, r.value, o]);
}

// ---------------------------------------------------------------- (2) labor series 2010: all-race from B23001, race rows from the C23002A-I iterations
// layout of each table, from its own line labels (the generator selects the same lines by label path): lf = '... In labor force' age lines, emp / unemp = 'Employed' / 'Unemployed' lines
async function layout(group) {
  const labels = await groupLabels(2010, 'acs5', group, null); const L = { lf: [], emp: [], unemp: [] };
  if (labels.status !== 'ok') return null;
  for (const [n, lab] of Object.entries(labels.labels)) { const segs = String(lab).split('|').map((s) => s.trim()); const last = segs[segs.length - 1]; if (last === 'In labor force') L.lf.push(Number(n)); else if (last === 'Employed') L.emp.push(Number(n)); else if (last === 'Unemployed') L.unemp.push(Number(n)); }
  return L;
}
const lay = { all: await layout('B23001') }; for (const L of 'ABCDEFGHI') lay[L] = await layout('C23002' + L);
const lines = { lf: lay.all?.lf ?? [], emp: lay.all?.emp ?? [], unemp: lay.all?.unemp ?? [] };
const labFiles = [];
for (const g of ['place', 'state_county', 'tract']) for (const s of ['', '_suppressed']) labFiles.push(`geo_indicators_workforce_acs_labor_acs5_${g}_2010${s}.json`, `geo_indicators_economics_acs5_labor_${g}_2010_2014${s}.json`);
const lab = []; for (const f of labFiles) { if (!fs.existsSync(path.join(DATA, f))) continue; for (const r of rd(f)) if (r.year === 2010 && /^acs_(unemployment_rate_v2|labor_force_participation_rate|employment_population_ratio)$/.test(r.indicator_id)) lab.push({ ...r, _file: f }); }
const tabs = new Map(); const tabOf = async (group, level) => { const k = group + '|' + level; if (!tabs.has(k)) tabs.set(k, await pullGroup(2010, 'acs5', group, level, null)); return tabs.get(k); };
const sumv = (row, ns) => { let s = 0; for (const n of ns) { const e = row.vars[n]?.E; if (typeof e !== 'number') return null; s += e; } return s; };
for (const r of uniq(lab)) {
  const race = r.race_group; const letter = race === 'all' ? 'all' : LETTER[race];
  const key = `${r.indicator_id}|${race === 'all' ? 'all-race (B23001)' : 'race rows (C23002A-I)'}|${r.geography_level}|2010`; bump(key, 'served');
  if (r.suppressed || r.value === null || r.value === undefined) { bump(key, 'hiddenNotCompared'); continue; }
  const lo = lay[letter]; if (!lo) { bump(key, 'noOriginRow', [r.geography_id, race, 'no layout']); continue; }
  const t = await tabOf(letter === 'all' ? 'B23001' : 'C23002' + letter, r.geography_level); const row = t?.status === 'ok' ? t.rows.get(gidOf(r)) : null;
  if (!row) { bump(key, 'noOriginRow', [r.geography_id, race]); continue; }
  const emp = sumv(row, lo.emp), un = sumv(row, lo.unemp), lf = sumv(row, lo.lf), tot = row.vars[1]?.E;
  let o = null;
  if (r.indicator_id === 'acs_unemployment_rate_v2') o = emp + un > 0 ? 100 * un / (emp + un) : null;
  else if (r.indicator_id === 'acs_labor_force_participation_rate') o = tot > 0 ? 100 * lf / tot : null;
  else o = tot > 0 ? 100 * emp / tot : null;
  if (o === null || Number.isNaN(o)) { bump(key, 'noOriginRow', [r.geography_id, race, 'origin null']); continue; }
  bump(key, 'compared'); if (Math.abs(o - r.value) <= tol(r.indicator_id)) bump(key, 'match'); else bump(key, 'mismatch', [r.geography_id, race, r.value, o, r._file]);
}

const tot = Object.values(stat).reduce((a, s) => { for (const k of ['served', 'compared', 'match', 'mismatch', 'hiddenNotCompared', 'noOriginRow']) a[k] += s[k]; return a; }, { served: 0, compared: 0, match: 0, mismatch: 0, hiddenNotCompared: 0, noOriginRow: 0 });
const result = { _doc: 'Wave 1D lineage proof (prove-alt-origin-2010.mjs): served cells vs the Census API tables the generators actually use: C14007A-I (acs5_b14007_* 2010-2011; all = sum of A-G) and B23001 (all-race 2010 labor series). B14007 and B23025 are not published for those vintages (HTTP 404), so the verifier rule named the wrong table, not the data.', b23001LineCounts: { lf: lines.lf.length, emp: lines.emp.length, unemp: lines.unemp.length }, total: tot, series: stat };
fs.writeFileSync(OUT, JSON.stringify(result, null, 1)); console.log(JSON.stringify({ total: tot, b23001: result.b23001LineCounts, keys: Object.keys(stat).length }, null, 1));
for (const [k, s] of Object.entries(stat)) if (s.mismatch || s.noOriginRow) console.log(k, JSON.stringify({ ...s, samples: s.samples.slice(0, 3) }));
