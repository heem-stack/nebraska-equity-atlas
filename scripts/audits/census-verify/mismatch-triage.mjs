#!/usr/bin/env node
/**
 * census-verify / mismatch-triage.mjs - for EVERY shown cell whose value differs from the Census API (the moe re-pull's "not patched" cells, stat-census-11):
 * is the id visible in the served registry, is the cell actually displayed (a superseded id's cell is dropped when its keeper has the same cell), and WHY it is wrong.
 *
 *   node scripts/audits/census-verify/mismatch-triage.mjs --phase=moe-all --out=<fix-reports dir>
 *
 * Root-cause tests (value equality at the served precision, never fuzzy):
 *   other_race_iteration   the served value equals the same formula on another Census race iteration (A..I) of the SAME vintage / geography
 *   stale_vintage          equals the declared race at ANOTHER ACS 5-year vintage (y-8 .. y+2)
 *   acs1_vs_acs5           equals the declared race in the ACS 1-year of the same year (state, county, place >= 65k)
 *   api_no_estimate        the API publishes no estimate for the cell (the served number has no source)
 *   no_hypothesis          none of the above; the ratio served/API and the API value are recorded
 * Reads the harness ledger + moe5 extract, the registry, the shard tree (keeper cells); every API response comes from / goes to the shared key-free cache.
 * Output: <out>/stat-census-11-triage.csv (one row per cell), <scratch>/out/stat-census-11/triage.json, and the fix-rule inputs (see stat-census-11-rules.mjs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, ROOT } from './lib/census-client.mjs';
import { loadAllSpecs, RACE_TO_LETTER } from './lib/specs.mjs';
import { pullGroup, groupLabels, resolveSpec, clearMem } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { shardIds, readShard } from './lib/served.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const PHASE = arg('phase', 'moe-all'); const OUTDIR = arg('out');
if (!OUTDIR) { console.error('--out=<dir> required'); process.exit(2); }
const O = path.join(SCRATCH, 'out', PHASE); const W = path.join(SCRATCH, 'out', 'stat-census-11'); fs.mkdirSync(W, { recursive: true });
const IDS = new Set(JSON.parse(fs.readFileSync(path.join(SCRATCH, 'moe-ids.json'), 'utf8')));
const LET = 'ABCDEFGHI'.split('');
const decimals = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const eq = (a, b) => b !== null && b !== undefined && Number.isFinite(b) && Math.abs(a - b) <= Math.pow(10, -decimals(a)) * 1.0001 + 1e-9;
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p.place_fips]));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;

// 1) the cells
const cells = [];
for (const line of fs.readFileSync(path.join(O, 'moe-notpatched.jsonl'), 'utf8').split('\n')) {
  if (!line) continue; const r = JSON.parse(line);
  if (!IDS.has(r.indicator_id)) continue;
  cells.push({ id: r.indicator_id, level: r.geo_level, gid: r.geo_id, year: Number(r.year_key), race: r.race, served: r.served_value, api: r.api_value, ledger_cause: r.root_cause, file: r.source_file, table: r.table });
}
console.log('mismatch cells', cells.length);

// 2) visibility: registry + keeper cells in the shard tree
const keeperOf = (id) => reg[id]?.supersededBy || null;
const keepers = new Set(cells.map((c) => keeperOf(c.id)).filter(Boolean));
const levelsNeeded = [...new Set(cells.map((c) => c.level))];
const keeperCells = new Set();   // `${keeper}|${level}|${gid}|${year}|${race}`
for (const level of levelsNeeded) {
  for (const sid of shardIds(level)) {
    const { gid, rows } = readShard(level, sid);
    for (const r of rows) if (keepers.has(r.id)) keeperCells.add(`${r.id}|${level}|${gid}|${r.year}|${r.race}`);
  }
}
console.log('keeper cells loaded', keeperCells.size);

// 3) hypothesis tests
const specs = await loadAllSpecs();
const specFor = (id, race) => { const a = specs.filter((s) => s.id === id && (s.survey || 'acs5') === 'acs5'); return (race === 'all' ? (a.find((s) => s.mode === 'all') || a.find((s) => s.mode === 'iter')) : a.find((s) => s.mode === 'iter')) || a[0] || null; };
const cache = new Map();
async function valueAt(spec0, survey, year, level, gid, letter) {
  const table = spec0.table;
  const grp = await pullGroup(year, survey, table + (letter || ''), level);
  if (grp.status !== 'ok') return null;
  const labels = (await groupLabels(year, survey, table + (letter ? 'H' : ''))) || (await groupLabels(year, survey, table)) || (await groupLabels(year, survey, table + 'B'));
  if (!labels) return null;
  const spec = resolveSpec(spec0, labels); if (!spec) return null;
  const rec = grp.rows.get(gid); if (!rec) return null;
  const e = evaluate(spec, rec.vars);
  return e && e.value !== undefined && e.value !== null ? e.value : null;
}
async function fullAt(spec0, survey, year, level, gid, letter) {
  const grp = await pullGroup(year, survey, spec0.table + (letter || ''), level);
  if (grp.status !== 'ok') return null;
  const labels = (await groupLabels(year, survey, spec0.table + (letter ? 'H' : ''))) || (await groupLabels(year, survey, spec0.table)) || (await groupLabels(year, survey, spec0.table + 'B'));
  if (!labels) return null; const spec = resolveSpec(spec0, labels); if (!spec) return null;
  const rec = grp.rows.get(gid); return rec ? evaluate(spec, rec.vars) : null;
}
const byLY = new Map();
for (const c of cells) { const k = `${c.level}|${c.year}`; (byLY.get(k) ?? byLY.set(k, []).get(k)).push(c); }
let done = 0;
for (const [k, cs] of byLY) {
  const [level, yearS] = k.split('|'); const year = Number(yearS);
  for (const c of cs) {
    const spec0 = specFor(c.id, c.race); c.hyp = []; c.apiCells = {};
    if (!spec0) { c.hyp.push('no_spec'); continue; }
    const gid = level === 'place' ? bridge.get(c.gid) : c.gid;
    if (!gid) { c.hyp.push('unmapped_geography'); continue; }
    const declared = (spec0.raceLetters && spec0.raceLetters[c.race]) || RACE_TO_LETTER[c.race] || (c.race === 'white_nh' ? 'H' : null);
    const survey = spec0.survey || 'acs5';
    // same vintage, every iteration + the all-race base table
    const sameYear = {};
    for (const L of LET) { if (spec0.mode !== 'iter') break; sameYear[L] = await valueAt(spec0, survey, year, level, gid, L); }
    sameYear.base = await valueAt(spec0, survey, year, level, gid, null);
    c.apiCells = sameYear;
    const hit = LET.filter((L) => eq(c.served, sameYear[L]));
    if (hit.length) c.hyp.push('other_race_iteration:' + hit.join(''));
    if (eq(c.served, sameYear.base) && c.race !== 'all') c.hyp.push('equals_all_race_table');
    const own = c.race === 'all' ? null : declared;
    const truthSame = c.race === 'all' ? sameYear.base : (own ? sameYear[own] : null);
    // other vintages (same declared race / all-race base)
    for (let y2 = Math.max(2010, year - 8); y2 <= Math.min(2024, year + 2); y2++) {
      if (y2 === year) continue;
      const letters = c.race === 'all' ? [null] : [own, ...(c.race === 'white' ? ['A', 'H'] : [])].filter((x, i, a) => x && a.indexOf(x) === i);
      for (const L of letters) { const v = await valueAt(spec0, survey, y2, level, gid, spec0.mode === 'iter' ? L : null); if (eq(c.served, v)) c.hyp.push(`stale_vintage:${y2}${L ? ':' + L : ''}`); }
    }
    if (['state', 'county', 'place'].includes(level)) {
      const v1 = await valueAt({ ...spec0 }, 'acs1', year, level, gid, c.race === 'all' || spec0.mode !== 'iter' ? null : own);
      if (eq(c.served, v1)) c.hyp.push('acs1_vs_acs5');
    }
    if (c.race === 'white_nh' && eq(c.served, sameYear.H)) c.hyp.unshift('consistent:white_nh_equals_iteration_H');
    if (c.race === 'people_of_color' && eq(c.served, sameYear.G)) c.hyp.unshift('people_of_color_holds_two_or_more_races_G');
    if (c.race === 'hispanic' && eq(c.served, sameYear.H) && !eq(c.served, sameYear.I)) c.hyp.unshift('hispanic_cell_holds_white_non_hispanic_H');
    if (c.race === 'people_of_color' && spec0.kind === 'rate' && spec0.mode === 'iter') {
      const eb = await fullAt(spec0, survey, year, level, gid, null); const eh = await fullAt(spec0, survey, year, level, gid, 'H');
      if (eb && eh && eb.den - eh.den > 0) c.pocCandidate = Math.round(10000 * (100 * (eb.num - eh.num) / (eb.den - eh.den))) / 10000;
    }
    if (truthSame === null || truthSame === undefined) c.hyp.push('api_no_estimate');
    c.truth = truthSame ?? c.api ?? null;
    c.ratio = c.truth && c.truth !== 0 ? c.served / c.truth : null;
    if (!c.hyp.length) c.hyp.push('no_hypothesis');
  }
  clearMem(); done += cs.length;
  if (done % 200 < cs.length) console.log('triaged', done, '/', cells.length);
}

// 4) classify + visibility
const cause = (c) => (c.hyp.find((h) => h.startsWith('consistent:') || h === 'people_of_color_holds_two_or_more_races_G' || h === 'hispanic_cell_holds_white_non_hispanic_H') || c.hyp.find((h) => h.startsWith('other_race_iteration')) || c.hyp.find((h) => h.startsWith('stale_vintage')) || c.hyp.find((h) => h === 'acs1_vs_acs5') || c.hyp.find((h) => h === 'equals_all_race_table') || c.hyp.find((h) => h === 'api_no_estimate') || c.hyp[0]);
const out = cells.map((c) => {
  const e = reg[c.id] || {}; const k = e.supersededBy || null;
  const keeperHas = k ? keeperCells.has(`${k}|${c.level}|${c.gid}|${c.year}|${c.race}`) : null;
  const idVisible = !!e && !e.hidden && !e.supersededBy;
  const displayed = !e.hidden && (!k || !keeperHas);
  const consistent = c.hyp.some((h) => h.startsWith('consistent:'));
  return { ...c, consistent, root_cause: cause(c), idVisible, hidden: !!e.hidden, supersededBy: k, keeperHasCell: keeperHas, displayed, ratio: c.ratio === null || c.ratio === undefined ? null : Math.round(c.ratio * 1000) / 1000 };
});
fs.writeFileSync(path.join(W, 'triage.json'), JSON.stringify(out));
const csvRows = [['indicator_id', 'geography_level', 'geography_id', 'year', 'race_group', 'served_value', 'census_value_declared_definition', 'ratio_served_to_census', 'registry_hidden', 'superseded_by', 'keeper_has_cell', 'displayed_on_site', 'root_cause', 'all_hypotheses_matched', 'candidate_people_of_color_value_all_minus_white_nh', 'source_file']];
for (const c of out) csvRows.push([c.id, c.level, c.gid, c.year, c.race, c.served, c.truth === null || c.truth === undefined ? '' : Math.round(c.truth * 1e4) / 1e4, c.ratio ?? '', c.hidden, c.supersededBy ?? '', c.keeperHasCell === null ? 'n/a' : c.keeperHasCell, c.displayed, c.root_cause, c.hyp.join(';'), c.pocCandidate ?? '', c.file]);
const csv = csvRows.map((r) => r.map((x) => (typeof x === 'string' && /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\n') + '\n';
fs.writeFileSync(path.join(OUTDIR, 'stat-census-11-triage.csv'), csv);
const sum = {}; for (const c of out) { const k = `${c.id}|${c.displayed ? 'DISPLAYED' : 'not_displayed'}|${c.root_cause.split(':')[0]}`; sum[k] = (sum[k] || 0) + 1; }
console.log(JSON.stringify({ cells: out.length, visibleIds: [...new Set(out.filter((c) => c.idVisible).map((c) => c.id))], displayedWrong: out.filter((c) => c.displayed && !c.consistent).length, consistent: out.filter((c) => c.consistent).length, displayed: out.filter((c) => c.displayed).length, notDisplayed: out.filter((c) => !c.displayed).length }));
for (const [k, v] of Object.entries(sum).sort((a, b) => b[1] - a[1])) console.log(v, k);

// 5) fix-engine rules for the cells that are WRONG and DISPLAYED (superseded id, keeper lacks the cell): retire them. A corrected value exists only where the Census publishes the group (hispanic H->I etc. have no estimate here),
//    and the 'people of color' aggregate has no Census table (all minus White non-Hispanic is derivable for a rate only); a retire is the safe, reversible fix (the saved original keeps the rows).
const wrong = out.filter((c) => c.displayed && !c.consistent);
const keyOf = (c) => { const pf = c.level === 'place' ? (bridge.get(c.gid) || null) : null; return `${c.level}:${c.level === 'place' && pf ? pf : c.gid}|${c.year}|${c.race}`; };
const keysByInd = {}; const ruleFiles = {};
for (const c of wrong) { (keysByInd[c.id] ??= new Set()).add(keyOf(c)); if (c.level === 'place') keysByInd[c.id].add(`place:${c.gid}|${c.year}|${c.race}`); (ruleFiles[c.file] ??= new Set()).add(c.id); }
const keysDoc = { _doc: 'stat-census-11: cells of SUPERSEDED legacy ids that are still displayed (the keeper has no cell for the same geography/year/race) and are wrong (value of another race group, or no Census estimate). Key = level:geo|year|race (place cells by place_fips and by City: id). Used by rules F-S11-* via match.cellKeys. Generated by scripts/audits/census-verify/mismatch-triage.mjs from the Census API (2026-12-25).' };
for (const [id, s] of Object.entries(keysByInd)) keysDoc[id] = [...s].sort();
const rules = []; let n = 0;
for (const [file, ids] of Object.entries(ruleFiles)) for (const id of ids) {
  const cs = wrong.filter((c) => c.file === file && c.id === id); const causes = [...new Set(cs.map((c) => c.root_cause.split(':')[0]))].join(', ');
  rules.push({ id: `F-S11-${++n}`, file, action: 'remove', match: { indicator_id: id, cellKeys: { file: 'fix-keys/stat-census-11-cells.json' } }, class: 'CONTAMINATION', reason: `${cs.length} displayed cell(s) of the superseded id ${id} that do not equal the Census value of the group they are labelled with (${causes}); the keeper ${reg[id]?.supersededBy} has no cell for them, so they are the only record shown. Removed (reversible: the saved original keeps the rows).`, evidence: 'CENSUS: stat-census-11-triage.csv (served value, the value of every race iteration A-I of the same table/geography/vintage from api.census.gov, and the matching letter)' });
}
fs.writeFileSync(path.join(OUTDIR, 'stat-census-11-cells.json'), JSON.stringify(keysDoc, null, 1));
fs.writeFileSync(path.join(OUTDIR, 'stat-census-11-fix-rules.json'), JSON.stringify({ _doc: 'Drop-in rules for scripts/data-quality/fixes.json (stat-datawriter owns it). Put stat-census-11-cells.json at scripts/data-quality/fix-keys/stat-census-11-cells.json.', rules }, null, 1));
console.log('rules', rules.length, 'wrong displayed cells', wrong.length);
