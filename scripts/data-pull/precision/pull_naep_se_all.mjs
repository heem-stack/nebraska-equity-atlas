// p2 follow-up (b): NAEP standard errors for EVERY value cell of the 10 achievement-level series in the two served files
// (geo_indicators_education_naep_t1/t2_state_1990_2024.json), not only the 35 that the served rows leave without `se`.
// Why: the shards built from these files carry `moe` but not `se`, so every one of the 369 value cells of these 10 series reads as "lacking se" there.
// The served source files already hold se / moe / denominator on 334 of them; this re-pulls those from the NAEP Data Service API (QCData=true) and
// stages a cell only when (1) the API value equals the served value (4 decimals), (2) the API stdError equals the served se (4 decimals) and
// (3) the API cellN equals the served denominator. Nothing is invented: a cell the API does not reproduce, or whose stdError the API withholds, is listed, not staged.
// Output (staging only): <stage>/naep/<series>.p2v1.json (same shape as every p2 file), naep-all-summary.csv, naep-all-not-staged.csv, naep-all-requests.txt
import fs from 'node:fs';
import path from 'node:path';
import { readRows, hasNum } from './inventory.mjs';
import { getCached, STAGE_ROOT, writeStaged, STAGE_NOTE, nowIso, parseArgs, stats, sanitizeUrl, PUBLIC_DATA } from './_lib.mjs';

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
const csv = (rows) => rows.map((r) => r.map((x) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n') + '\n';
const q = (o) => 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx?' + Object.entries(o).map(([k, v]) => `${k}=${v}`).join('&');
const r4 = (x) => Math.round(x * 1e4) / 1e4;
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

// every value cell of each series in the served files (a cell present in both files is one cell)
const cells = Object.fromEntries(ids.map((i) => [i, new Map()]));
for (const f of FILES) {
  for (const r of readRows(path.join(PUBLIC_DATA, f))) {
    const id = r.indicator_id; if (!cells[id] || !hasNum(r.value)) continue;
    const k = [r.geography_level, r.geography_id, r.year, r.race_group ?? 'all'].join('|');
    if (!cells[id].has(k)) cells[id].set(k, { level: r.geography_level, gid: String(r.geography_id), year: Number(r.year), race: r.race_group ?? 'all', value: Number(r.value), se: hasNum(r.se) ? Number(r.se) : null, moe: hasNum(r.moe) ? Number(r.moe) : null, den: hasNum(r.denominator) ? Number(r.denominator) : null, sample: r.sample ?? null, file: f });
  }
}

const summary = [['series', 'value_cells_served', 'served_with_se', 'served_without_se', 'staged_se_reproduced', 'api_withholds_se', 'value_not_reproduced', 'se_or_n_differs', 'staged_file', 'sha1']];
const notStaged = [['series', 'geography_level', 'geography_id', 'year', 'race_group', 'reason', 'served_value', 'served_se', 'served_denominator', 'api_value', 'api_stdError', 'api_cellN', 'isStatDisplayable', 'errorFlag']];
const tot = { cells: 0, withSe: 0, withoutSe: 0, ok: 0, wh: 0, mm: 0, diff: 0 };
for (const id of ids) {
  const [subject, grade, scale, stat] = SERIES[id];
  const rows = []; const cnt = { n: 0, withSe: 0, withoutSe: 0, ok: 0, wh: 0, mm: 0, diff: 0 };
  const memo = new Map();
  for (const c of [...cells[id].values()].sort((x, y) => x.year - y.year || x.race.localeCompare(y.race))) {
    cnt.n++; if (c.se !== null) cnt.withSe++; else cnt.withoutSe++;
    const variable = c.race === 'all' ? 'TOTAL' : 'SDRACE';
    const order = c.sample ? [`${c.year}${c.sample === 'R2' ? 'R2' : c.sample}`, String(c.year), `${c.year}R3`, `${c.year}R2`] : [String(c.year), `${c.year}R3`, `${c.year}R2`];
    let hit = null; const tried = [];
    for (const ys of [...new Set(order)]) {
      const mk = `${ys}|${variable}`;
      if (!memo.has(mk)) memo.set(mk, await call(subject, grade, scale, ys, variable, stat));
      const res = memo.get(mk); tried.push(ys);
      if (!res) continue;
      const m = res.find((x) => RACE[x.varValueLabel] === c.race && typeof x.value === 'number' && Math.abs(x.value - c.value) < 5.1e-5);
      if (m) { hit = { x: m, ys }; break; }
    }
    if (!hit) { cnt.mm++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'value_not_reproduced_by_api(' + tried.join('/') + ')', c.value, c.se, c.den, '', '', '', '', '']); continue; }
    const x = hit.x;
    const se = typeof x.stdError === 'number' && x.stdError >= 0 && x.isStatDisplayable === 1 ? x.stdError : null;
    if (se === null) { cnt.wh++; notStaged.push([id, c.level, c.gid, c.year, c.race, `source_publishes_none: NAEP stdError=${x.stdError} errorFlag=${x.errorFlag}`, c.value, c.se, c.den, x.value, x.stdError, x.cellN, x.isStatDisplayable, x.errorFlag]); continue; }
    if (c.se !== null && (Math.abs(r4(se) - c.se) > 1.1e-4 || (c.den !== null && c.den !== x.cellN))) {
      cnt.diff++; notStaged.push([id, c.level, c.gid, c.year, c.race, 'served_se_or_denominator_differs_from_api', c.value, c.se, c.den, x.value, x.stdError, x.cellN, x.isStatDisplayable, x.errorFlag]); continue;
    }
    rows.push([c.level, c.gid, c.year, c.race, c.value, r4(se), r4(1.96 * se), x.cellN, hit.ys, x.errorFlag, x.StatCV, c.se === null ? 'fills_missing' : 'verifies_served']);
    cnt.ok++;
  }
  let file = '', sha = '';
  if (rows.length && !a.dry) {
    const w = writeStaged(`${id}.p2v1.json`, {
      _doc: STAGE_NOTE + ' se = NAEP stdError (QCData=true); moe = 1.96 x se at moe_level 0.95; denominator = cellN (unweighted assessed students). Every row here reproduces the served value, and where the served row already had se/denominator, those too (column `role` = verifies_served); `fills_missing` rows are cells the served file left without se (none exist in this file: the API withholds those).',
      series: id, version: 'p2v1', moe_level: 95, source: 'NAEP Data Service API (nationsreportcard.gov)', service_version: serviceVersion,
      source_url_template: `https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx?type=data&subject=${subject}&grade=${grade}&subscale=${scale}&jurisdiction=NE&Year=<year>&QCData=true&variable=<SDRACE|TOTAL>&stattype=${stat}`,
      vintages: [...new Set(rows.map((x) => x[2]))].sort(), pulled_at_min: pulled.min, pulled_at_max: pulled.max, staged_at: nowIso(), fills: { series: id, field: 'se', cells: rows.length },
      generated_by: 'scripts/data-pull/precision/pull_naep_se_all.mjs', key: ['geography_level', 'geography_id', 'year', 'race_group'],
    }, ['geography_level', 'geography_id', 'year', 'race_group', 'value', 'se', 'moe', 'denominator', 'api_year_id', 'errorFlag', 'StatCV', 'role'], rows, { sub: 'naep' });
    file = w.file; sha = w.sha1;
  }
  summary.push([id, cnt.n, cnt.withSe, cnt.withoutSe, cnt.ok, cnt.wh, cnt.mm, cnt.diff, file, sha]);
  for (const k of Object.keys(tot)) tot[k] += { cells: cnt.n, withSe: cnt.withSe, withoutSe: cnt.withoutSe, ok: cnt.ok, wh: cnt.wh, mm: cnt.mm, diff: cnt.diff }[k];
}
summary.push(['TOTAL', tot.cells, tot.withSe, tot.withoutSe, tot.ok, tot.wh, tot.mm, tot.diff, '', '']);
if (!a.dry) {
  fs.mkdirSync(path.join(STAGE_ROOT, 'naep'), { recursive: true });
  fs.writeFileSync(path.join(STAGE_ROOT, 'naep', 'naep-all-summary.csv'), csv(summary));
  fs.writeFileSync(path.join(STAGE_ROOT, 'naep', 'naep-all-not-staged.csv'), csv(notStaged));
  fs.writeFileSync(path.join(STAGE_ROOT, 'naep', 'naep-all-requests.txt'), [...urls].sort().join('\n') + '\n');
}
console.log(summary.map((r) => r.slice(0, 8).join(' | ')).join('\n'));
console.log('requests', stats.requests, 'cached', stats.cached, 'blocked', stats.blocked);
