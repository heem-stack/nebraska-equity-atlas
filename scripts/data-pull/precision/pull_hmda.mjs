// a2: HMDA numerators and denominators for the denial-rate series whose served rows lack them (work package S1).
// Route (CFPB / FFIEC HMDA Data Browser API, public, no key):
//   .../view/aggregations?states=NE&years=<y>&actions_taken=1,2,3&races=<race>      (count by action; at most TWO filter criteria)
//   .../view/csv?states=NE&years=<y>&races=<race>&loan_purposes=1                   (loan-level rows; race x home purchase needs this route because
//                                                                                    aggregations refuses three criteria: errorType provide-two-or-less-filter-criteria)
// Definitions (registry): cfpb_hmda_mortgage_denial_rate_ne_2024 = denied / (originated + approved-not-accepted + denied), all loan purposes;
//   economics.hmda_home_purchase_denial_race_<y> = denied / (originated + denied), loan_purposes=1 (home purchase), approved-not-accepted excluded.
// A cell is staged only when 100 x numerator / denominator reproduces the served value (to 1e-6 for the home-purchase file, 2 decimals for the cfpb file).
// HMDA is an administrative complete count: the numerator and denominator ARE the precision information (basis counts); no margin of error exists.
// Output: <stage>/hmda/<series>.p2v1.json, hmda-summary.csv, hmda-not-staged.csv, hmda-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { getCached, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl } from './_lib.mjs';

const a = parseArgs();
const BASE = 'https://ffiec.cfpb.gov/v2/data-browser-api/view';
const RACES = { white: 'White', black: 'Black or African American', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: '2 or more minority races' };
const SERIES = {
  cfpb_hmda_mortgage_denial_rate_ne_2024: { year: 2024, mode: 'agg_all_purposes' },
  'economics.hmda_home_purchase_denial_race_2024': { year: 2024, mode: 'home_purchase' },
  'economics.hmda_home_purchase_denial_race_2025': { year: 2025, mode: 'home_purchase' },
  hmda_denial_rate: { year: null, mode: 'agg_cell' }, // state + 93 counties x 2018-2025: numerator (denied) missing from the served rows
};
const ids = Object.keys(SERIES);
const FILES = { cfpb_hmda_mortgage_denial_rate_ne_2024: ['geo_indicators_fold_housing.json'], 'economics.hmda_home_purchase_denial_race_2024': ['geo_indicators_fold_housing.json', 'geo_indicators_housing_hmda_state_additions_2018_2025.json'], 'economics.hmda_home_purchase_denial_race_2025': ['geo_indicators_fold_housing.json', 'geo_indicators_housing_hmda_state_additions_2018_2025.json'], hmda_denial_rate: ['geo_indicators_housing_hmda_mortgage_2018_2025.json'] };
const inv = inventoryBatch(Object.fromEntries(ids.map((i) => [i, 'numerator+denominator'])), FILES);
const urls = new Set(); const pulled = { min: null, max: null };
const track = (r, u) => { if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; } urls.add(sanitizeUrl(u)); };
const enc = (s) => encodeURIComponent(s);
async function agg(qs) {
  const u = `${BASE}/aggregations?${qs}`;
  const r = await getCached(u, { family: 'hmda', allow404: true });
  if (!r) return null;
  track(r, u);
  const by = {}; for (const x of r.body.aggregations ?? []) by[x.actions_taken] = (by[x.actions_taken] ?? 0) + x.count;
  return by;
}
function csvLine(l) { const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { c += '"'; i++; } else q = !q; } else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o; }
async function csvCounts(qs) {
  const u = `${BASE}/csv?${qs}`;
  const r = await getCached(u, { family: 'hmda', allow404: true, json: false });
  if (!r) return null;
  track(r, u);
  const lines = String(r.body).split(/\r?\n/).filter(Boolean);
  const hdr = csvLine(lines[0]); const ia = hdr.indexOf('action_taken'), ip = hdr.indexOf('loan_purpose'), ir = hdr.indexOf('derived_race');
  if (ia < 0) throw new Error('csv has no action_taken column');
  const by = {}; let n = 0;
  for (let i = 1; i < lines.length; i++) { const f = csvLine(lines[i]); by[f[ia]] = (by[f[ia]] ?? 0) + 1; n++; }
  return { by, n, hasPurposeCol: ip >= 0, hasRaceCol: ir >= 0 };
}
const csv = (rs) => rs.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const summary = [['series', 'cells_missing', 'staged_pair', 'not_reproduced', 'no_api_cell', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'race_group', 'reason', 'served_value', 'api_num', 'api_den']];
for (const id of ids) {
  const S = SERIES[id]; const rows = []; const cnt = { miss: inv[id].missing.length, ok: 0, nr: 0, na: 0 };
  for (const c of inv[id].missing) {
    let n = null, d = null, why = '';
    if (S.mode === 'agg_cell') {
      const geoq = c.level === 'state' ? 'states=NE' : `counties=${c.gid}`;
      const filt = c.race === 'all' ? '' : c.race === 'hispanic' ? `&ethnicities=${enc('Hispanic or Latino')}` : `&races=${enc(RACES[c.race])}`;
      const by = await agg(`${geoq}&years=${c.year}&actions_taken=1,2,3${filt}`);
      if (!by) { cnt.na++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'no_aggregation', c.value, '', '']); continue; }
      n = by['3'] ?? 0; d = (by['1'] ?? 0) + (by['2'] ?? 0) + (by['3'] ?? 0);
      if (c.denominator !== null && c.denominator !== d) { cnt.nr++; notStaged.push([id, c.level, c.gid, c.year, c.race, `denominator_differs_from_served(${c.denominator})`, c.value, n, d]); continue; }
    } else if (S.mode === 'agg_all_purposes') {
      const q = c.race === 'all' ? null : `states=NE&years=${S.year}&actions_taken=1,2,3&races=${enc(RACES[c.race])}`;
      const by = q ? await agg(q) : await agg(`states=NE&years=${S.year}&actions_taken=1,2,3`);
      if (!by) { cnt.na++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'no_aggregation_for_race', c.value, '', '']); continue; }
      n = by['3'] ?? 0; d = (by['1'] ?? 0) + (by['2'] ?? 0) + (by['3'] ?? 0);
    } else if (c.race === 'all') {
      const by = await agg(`states=NE&years=${S.year}&actions_taken=1,3&loan_purposes=1`);
      if (!by) { cnt.na++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'no_aggregation', c.value, '', '']); continue; }
      n = by['3'] ?? 0; d = (by['1'] ?? 0) + (by['3'] ?? 0);
    } else {
      const r = await csvCounts(`states=NE&years=${S.year}&races=${enc(RACES[c.race])}&loan_purposes=1`);
      if (!r) { cnt.na++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'no_csv_for_race', c.value, '', '']); continue; }
      n = r.by['3'] ?? 0; d = (r.by['1'] ?? 0) + (r.by['3'] ?? 0);
    }
    if (!(d > 0)) { cnt.nr++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'zero_denominator', c.value, n, d]); continue; }
    const rate = 100 * n / d;
    const tol = (S.mode === 'agg_all_purposes' || S.mode === 'agg_cell') ? 0.0051 : 1e-6;
    if (Math.abs(rate - c.value) > tol) { cnt.nr++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'rate_not_reproduced_by_api_counts', c.value, n, d]); continue; }
    rows.push([c.level, c.gid, c.year, c.race, c.value, n, d]); cnt.ok++;
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' numerator = denied applications; denominator = decided applications in the percentage base of the series definition (administrative complete count: no sampling error).',
      series: id, version: 'p2v1', source: 'CFPB / FFIEC HMDA Data Browser API (ffiec.cfpb.gov/v2/data-browser-api/view/aggregations and /view/csv)',
      source_url_template: S.mode === 'agg_cell' ? `${BASE}/aggregations?<states=NE|counties=<fips>>&years=<year>&actions_taken=1,2,3[&races=<race>|&ethnicities=Hispanic or Latino]` : S.mode === 'agg_all_purposes' ? `${BASE}/aggregations?states=NE&years=${S.year}&actions_taken=1,2,3&races=<race>` : `${BASE}/csv?states=NE&years=${S.year}&races=<race>&loan_purposes=1 ; ${BASE}/aggregations?states=NE&years=${S.year}&actions_taken=1,3&loan_purposes=1`,
      vintages: [...new Set(rows.map((x) => x[2]))].sort(), pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: id, field: 'numerator+denominator', cells: rows.length },
      generated_by: 'scripts/data-pull/precision/pull_hmda.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'numerator', 'denominator'], rows, { sub: 'hmda' });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.miss, cnt.ok, cnt.nr, cnt.na, file, sha]);
}
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'hmda'), { recursive: true });
  fs.writeFileSync(path.join(STAGE_ROOT, 'hmda', 'hmda-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, 'hmda', 'hmda-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'hmda', 'hmda-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(summary.map((r) => r.slice(0, 5).join(' | ')).join('\n'));
console.log('requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
