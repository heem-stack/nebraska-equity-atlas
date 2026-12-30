// a2: NAEP standard errors for the achievement-level series whose served rows carry no `se` (work package S1).
// Route (documented, public, no key): NAEP Data Service API  https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx
//   with QCData=true -> stdError, cellN, StatCV, isStatDisplayable, errorFlag per (jurisdiction, year, variable value, statistic).
//   moe(95%) = 1.96 x stdError (same convention as scripts/data-pull/education/naep/build_naep.mjs).
// A cell is staged only when the API value equals the served value (4 decimals). Where the API itself withholds the standard error
// (stdError null / isStatDisplayable 0 / errorFlag "SE not applicable") the cell stays flagged: the source publishes no precision for it.
// Output: <stage>/naep/<series>.p2v1.json, naep-summary.csv, naep-not-staged.csv
import fs from 'node:fs';
import path from 'node:path';
import { inventoryBatch } from './inventory.mjs';
import { getCached, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl } from './_lib.mjs';

const a = parseArgs();
const SERIES = {
  nea_edu_naep_math_g8_pct_advanced: ['MAT', 8, 'MRPCM', 'ALC:AD'], nea_edu_naep_reading_g8_pct_advanced: ['RED', 8, 'RRPCM', 'ALC:AD'],
  nea_edu_naep_math_g4_pct_advanced: ['MAT', 4, 'MRPCM', 'ALC:AD'], nea_edu_naep_reading_g4_pct_advanced: ['RED', 4, 'RRPCM', 'ALC:AD'],
  nea_edu_naep_math_g8_pct_at_proficient: ['MAT', 8, 'MRPCM', 'ALD:PR'], nea_edu_naep_math_g4_pct_at_or_above_proficient: ['MAT', 4, 'MRPCM', 'ALC:AP'],
  nea_edu_naep_math_g4_pct_at_proficient: ['MAT', 4, 'MRPCM', 'ALD:PR'], nea_edu_naep_science_g8_pct_advanced: ['SCI', 8, 'SRPCM', 'ALC:AD'],
  nea_edu_naep_science2009_g8_pct_advanced: ['SCI', 8, 'SRPUV', 'ALC:AD'], nea_edu_naep_writing_g4_pct_advanced: ['WRI', 4, 'WRIRP', 'ALC:AD'],
};
const RACE = { 'White': 'white', 'Black': 'black', 'Hispanic': 'hispanic', 'Asian/Pacific Islander': 'asian', 'Asian': 'asian', 'American Indian/Alaska Native': 'aian', 'Native Hawaiian/Other Pacific Islander': 'nhpi', 'Two or more races': 'multiracial', 'Unclassified': 'other', 'Other': 'other', 'All students': 'all' };
const FILES = ['geo_indicators_education_naep_t1_state_1990_2024.json', 'geo_indicators_education_naep_t2_state_1990_2024.json'];
const ids = Object.keys(SERIES);
const inv = inventoryBatch(Object.fromEntries(ids.map((i) => [i, 'se'])), Object.fromEntries(ids.map((i) => [i, FILES])));
const csv = (rows) => rows.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const q = (o) => 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx?' + Object.entries(o).map(([k, v]) => `${k}=${String(v).replace(/,/g, ',')}`).join('&');
let pulled = { min: null, max: null }; const urls = new Set(); let serviceVersion = null;
async function call(subject, grade, scale, year, variable, stat) {
  const u = q({ type: 'data', subject, grade, subscale: scale, jurisdiction: 'NE', Year: year, QCData: 'true', variable, stattype: stat });
  const r = await getCached(u, { family: 'naep', allow404: true });
  if (!r) return null;
  if (r.fetched_at) { if (!pulled.min || r.fetched_at < pulled.min) pulled.min = r.fetched_at; if (!pulled.max || r.fetched_at > pulled.max) pulled.max = r.fetched_at; }
  urls.add(sanitizeUrl(u));
  serviceVersion = r.body?.serviceVersion ?? serviceVersion;
  return Array.isArray(r.body?.result) ? r.body.result : null;
}
const summary = [['series', 'cells_missing', 'staged_with_se', 'api_withholds_se', 'value_mismatch_or_absent', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'race_group', 'reason', 'served_value', 'api_value', 'isStatDisplayable', 'errorFlag', 'cellN']];
for (const id of ids) {
  const [subject, grade, scale, stat] = SERIES[id];
  const rows = []; const cnt = { miss: inv[id].missing.length, ok: 0, wh: 0, mm: 0 };
  for (const c of inv[id].missing) {
    let hit = null; const tried = [];
    for (const ys of [String(c.year), `${c.year}R3`, `${c.year}R2`]) {
      const variable = c.race === 'all' ? 'TOTAL' : 'SDRACE';
      const res = await call(subject, grade, scale, ys, variable, stat);
      tried.push(ys);
      if (!res) continue;
      const m = res.find((x) => RACE[x.varValueLabel] === c.race && typeof x.value === 'number' && Math.abs(x.value - c.value) < 5.1e-5);
      if (m) { hit = { x: m, ys }; break; }
    }
    if (!hit) { cnt.mm++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'value_not_reproduced_by_api(' + tried.join('/') + ')', c.value, '', '', '', '']); continue; }
    const x = hit.x;
    const se = typeof x.stdError === 'number' && x.stdError >= 0 && x.isStatDisplayable === 1 ? x.stdError : null;
    if (se === null) { cnt.wh++; notStaged.push([id, c.level, c.gid, c.year, c.race, `source_publishes_none: NAEP stdError=${x.stdError}${(x.errorFlag & 256) ? ' (errorFlag bit 256 = SE not applicable' + ((x.errorFlag & 2) ? ', bit 2 = extreme p' : '') + ')' : ''}`, c.value, x.value, x.isStatDisplayable, x.errorFlag, x.cellN]); continue; }
    rows.push([c.level, c.gid, c.year, c.race, c.value, Math.round(se * 1e4) / 1e4, Math.round(1.96 * se * 1e4) / 1e4, x.cellN, hit.ys, x.errorFlag, x.StatCV]);
    cnt.ok++;
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' se = NAEP stdError (QCData=true); moe = 1.96 x se at moe_level 0.95; denominator = cellN (unweighted assessed students).',
      series: id, version: 'p2v1', moe_level: 95, source: 'NAEP Data Service API (nationsreportcard.gov)', service_version: serviceVersion,
      source_url_template: `https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx?type=data&subject=${subject}&grade=${grade}&subscale=${scale}&jurisdiction=NE&Year=<year>&QCData=true&variable=<SDRACE|TOTAL>&stattype=${stat}`,
      vintages: [...new Set(rows.map((x) => x[2]))].sort(), pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: id, field: 'se', cells: rows.length },
      generated_by: 'scripts/data-pull/precision/pull_naep_se.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'se', 'moe', 'denominator', 'api_year_id', 'errorFlag', 'StatCV'], rows, { sub: 'naep' });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.miss, cnt.ok, cnt.wh, cnt.mm, file, sha]);
}
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'naep'), { recursive: true });
  fs.writeFileSync(path.join(STAGE_ROOT, 'naep', 'naep-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, 'naep', 'naep-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'naep', 'naep-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(summary.map((r) => r.slice(0, 5).join(' | ')).join('\n'));
console.log('requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
