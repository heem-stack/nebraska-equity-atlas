// a5: margins of error for the legacy ACS-derived series that stat-census configured by table line (scripts/audits/census-verify/config/recovered-legacy.json,
// moe-repull.md) but whose staged files cover only part of the served cells that lack a margin (mostly zero or degenerate cells: value 0 or 100). Work package S1.
// For every missing cell this generator re-pulls the estimate E and margin M of the table lines from api.census.gov, rebuilds the SAME ratio, and keeps the cell
// only when it reproduces the served value (percent to 2 decimals, fraction to 6 decimals, counts exactly). Margin rule: _acs_engine.mjs (published M, controlled
// estimate = 0, ACS-handbook proportion formula; a zero numerator gives moe = M_numerator / denominator).
// Series: DEM001 (B03002 race line / total, fraction), SS003 (B22005 iteration line 2 / line 1; all = B22003), acs5_2023_b25014_overcrowded_pct (B25014), bachelor_degree_rate (C15002 lines 6+11 / 1; all = B15003),
//         owner_occupancy_rate (B25003 line 2 / 1), black_population (B01001B line 1), hs_graduation_rate (B15003 lines 17..25 / 1).
// Output: <stage>/acs-legacy/<series>.p2v1.json, acs-legacy-summary.csv, acs-legacy-not-staged.csv, acs-legacy-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { fetchGroup, sumVars, pulled as enginePulled } from './_acs_engine.mjs';
import { STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, PUBLIC_DATA } from './_lib.mjs';

const a = parseArgs();
const LETTER_OF = { black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', white: 'H', hispanic: 'I' };
const SPEC = {
  SS003: { survey: 'acs5', scale: 1, table: 'B22005', num: [2], den: [1], all: { table: 'B22003', num: [2], den: [1] }, kind: 'rate' },
  acs5_2023_b25014_overcrowded_pct: { survey: 'acs5', table: 'B25014', num: [3], den: [1], all: { table: 'B25014', num: [5, 6, 7, 11, 12, 13], den: [1] }, kind: 'rate', whiteLetter: 'A' },
  bachelor_degree_rate: { survey: 'acs5', table: 'C15002', num: [6, 11], den: [1], all: { table: 'B15003', num: [22, 23, 24, 25], den: [1] }, kind: 'rate' },
  owner_occupancy_rate: { survey: 'acs5', table: 'B25003', num: [2], den: [1], all: { table: 'B25003', num: [2], den: [1] }, kind: 'rate' },
  black_population: { survey: 'acs5', table: 'B01001', vars: [1], kind: 'count' },
  DEM001: { survey: 'acs5', scale: 1, table: 'B03002', den: [1], raceLines: { white: [3], black: [4], aian: [5], asian: [6], nhpi: [7], other: [8], multiracial: [9], hispanic: [12] }, kind: 'rate' }, // share of the population by race and Hispanic origin (B03002 partition), fraction
  hs_graduation_rate: { survey: 'acs5', all: { table: 'B15003', num: [17, 18, 19, 20, 21, 22, 23, 24, 25], den: [1] }, kind: 'rate' },
};
const ids = Object.keys(SPEC);
const files = Object.fromEntries(ids.map((i) => [i, JSON.parse(fs.readFileSync(path.join(STAGE_ROOT, 'inventory', i + '.cells.json'), 'utf8')).files]));
const inv = inventoryBatch(Object.fromEntries(ids.map((i) => [i, 'moe'])), files);
const bridge = new Map(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((b) => [b.city_id, b]));
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const r2 = (x) => Math.round(x * 100) / 100;

function findRec(map, c) {
  if (!map) return null;
  if (c.level !== 'place') return map.get(c.gid) ?? null;
  const b = bridge.get(c.gid);
  if (b) return map.get('31' + String(b.place_fips).slice(2)) ?? null;
  if (c.gid.startsWith('City:')) { for (const [, rec] of map) if (shortPlace(rec.name) === c.gid.slice(5)) return rec; }
  return null;
}
function evalRatio(vars, num, den) {
  const N = sumVars(vars, num), D = sumVars(vars, den);
  if (!N || !D || !(D.e > 0)) return null;
  const ctl = (N.ctrl || N.allCtrl ? ['numerator'] : []).concat(D.ctrl || D.allCtrl ? ['denominator'] : []);
  if ((N.allCtrl && D.allCtrl) || N.na || D.na) return { num: N.e, den: D.e, moe: null, reason: N.na || D.na ? 'm_unavailable' : 'controlled_estimate_no_moe', controlled: ctl };
  const Nm = N.allCtrl ? 0 : N.m, Dm = D.allCtrl ? 0 : D.m, p = N.e / D.e;
  const rad = Nm ** 2 - p ** 2 * Dm ** 2;
  return { num: N.e, den: D.e, moe: (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(Nm ** 2 + p ** 2 * Dm ** 2)) / D.e, controlled: ctl };
}
const summary = [['series', 'cells_missing', 'staged_with_moe', 'controlled_no_moe', 'value_not_reproduced', 'no_api_cell', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'race_group', 'reason', 'served_value', 'recomputed']];
for (const id of ids) {
  const S = SPEC[id]; const rows = []; const cnt = { miss: inv[id].missing.length, ok: 0, ctl: 0, nr: 0, na: 0 };
  for (const c of inv[id].missing) {
    // candidate (table, letter) combinations for this cell
    const cands = [];
    if (S.kind === 'count') { if (LETTER_OF[c.race]) cands.push({ table: S.table + LETTER_OF[c.race], count: S.vars, tag: LETTER_OF[c.race] }); }
    else if (S.raceLines) { if (S.raceLines[c.race]) cands.push({ table: S.table, num: S.raceLines[c.race], den: S.den, tag: 'B03002' }); }
    else if (c.race === 'all') { if (S.all) cands.push({ table: S.all.table, num: S.all.num, den: S.all.den, tag: 'base' }); }
    else if (S.table && LETTER_OF[c.race]) {
      const letters = c.race === 'white' ? [S.whiteLetter ?? 'H', ...((S.whiteLetter ?? 'H') === 'H' ? ['A'] : ['H'])] : [LETTER_OF[c.race]];
      for (const L of letters) cands.push({ table: S.table + L, num: S.num, den: S.den, tag: L });
    }
    if (!cands.length) { cnt.na++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'no_definition_for_this_race_group', c.value, '']); continue; }
    let done = false, lastWhy = 'no_api_cell', lastVal = '';
    for (const cd of cands) {
      const grp = await fetchGroup(S.survey, c.year, c.level, cd.table);
      const rec = findRec(grp, c);
      if (!rec) { lastWhy = 'no_api_cell'; continue; }
      let moe = null, value, num = null, den = null, controlled = [], reason = null;
      if (cd.count) {
        const s = sumVars(rec.vars, cd.count); if (!s) continue;
        value = s.e; moe = s.allCtrl || s.na ? null : s.m; reason = s.allCtrl ? 'controlled_estimate_no_moe' : s.na ? 'm_unavailable' : null;
        if (value !== c.value) { lastWhy = 'value_not_reproduced'; lastVal = value; continue; }
      } else {
        const r = evalRatio(rec.vars, cd.num, cd.den); if (!r) { lastWhy = 'zero_or_missing_denominator'; continue; }
        const v100 = 100 * r.num / r.den, v1 = r.num / r.den;
        // the scale is fixed per series (SS003 = fraction as configured by stat-census; the others percent): a zero or 100 cell must not pick it by value
        const scale = S.scale ?? 100;
        const ok = scale === 100 ? Math.abs(r2(v100) - c.value) <= 0.0051 : Math.abs(v1 - c.value) <= 5.1e-7;
        if (!ok) { lastWhy = 'value_not_reproduced'; lastVal = scale === 100 ? r2(v100) : v1; continue; }
        value = c.value; num = r.num; den = r.den; moe = r.moe === null ? null : r.moe * scale; // r.moe is a proportion (0-1) controlled = r.controlled; reason = r.reason ?? null;
      }
      if (moe === null) { cnt.ctl++; notStaged.push([id, c.level, c.gid, c.year, c.race, reason ?? 'm_unavailable', c.value, '']); done = true; break; }
      rows.push([c.level, c.gid, c.year, c.race, c.value, Math.round(moe * 1e6) / 1e6, num, den, cd.count ? 'published' : 'handbook_derived', cd.tag, controlled.join('+') || null]);
      cnt.ok++; done = true; break;
    }
    if (!done) { if (lastWhy === 'value_not_reproduced') cnt.nr++; else cnt.na++; notStaged.push([id, c.level, c.gid, c.year, c.race, lastWhy, c.value, lastVal]); }
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' moe is the ACS margin of error at the 90 percent level (value as served: percent, fraction for SS003, count for black_population). table_letter = the race iteration (A..I) or base used; controlled_components = table lines the Census publishes as controlled estimates (no sampling error, contribute 0).',
      series: id, version: 'p2v1', moe_level: 90, source: 'api.census.gov', survey: 'acs5',
      source_url_template: `https://api.census.gov/data/<year>/acs/acs5?get=NAME,group(${[S.table, S.all?.table].filter(Boolean).join('|')}[A-I])&for=<geography>&in=state:31`,
      vintages: [...new Set(rows.map((x) => x[2]))].sort(), pulled_at_min: enginePulled.min, pulled_at_max: enginePulled.max, staged_at: nowIso(), fills: { series: id, field: 'moe', cells: rows.length },
      generated_by: 'scripts/data-pull/precision/pull_acs_legacy_cfg.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'moe', 'numerator', 'denominator', 'moe_basis', 'table_letter', 'controlled_components'], rows, { sub: 'acs-legacy' });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.miss, cnt.ok, cnt.ctl, cnt.nr, cnt.na, file, sha]);
}
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'acs-legacy'), { recursive: true });
  fs.writeFileSync(path.join(STAGE_ROOT, 'acs-legacy', 'acs-legacy-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, 'acs-legacy', 'acs-legacy-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'acs-legacy', 'acs-legacy-requests.txt'), [...enginePulled.urls].map((u) => u.replace(/([?&])key=[^&]*/g, '$1').replace(/[?&]$/, '')).sort().join('\n') + '\n');
}
console.log(summary.map((r) => r.slice(0, 6).join(' | ')).join('\n'));
console.log('requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
