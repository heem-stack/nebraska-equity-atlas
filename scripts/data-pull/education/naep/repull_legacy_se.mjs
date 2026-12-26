// Re-pull the 4 legacy registered NAEP series that lack se in their rows and stage their precision.
//   education.naep_grade4_math_race, education.naep_grade4_reading_race,
//   education.naep_grade8_math_race, education.naep_grade8_reading_race   (Nebraska, 2024, six race groups each = 24 cells)
// Source: NAEP Data Service API GetAdhocData.aspx, QCData=true (stdError, cellN, StatCV, isStatDisplayable, errorFlag),
// fetched LIVE (cache bypassed, refresh:true), jurisdiction NE, stattype MN:MN, variables SDRACE and TOTAL (All students).
//
// Reconciliation on every cell, nothing is overwritten silently:
//   (1) the re-pulled value against the legacy registered value (public/data/geo_indicators_fold_education.json): exact to 1e-9, or equal after
//       rounding to 6 decimals (the legacy "all students" rows are stored at 6 decimals); every cell that needs the 6-decimal allowance is
//       flagged legacy_rounded_6dp in the report;
//   (2) the re-pulled value against the staged nea_edu_naep_*_score value (4 decimals), exact to 5e-5.
// A cell that does not match is reported and gets NO staged row (the legacy value stays as it is); the staged value is always
// the legacy value, so the companion file only ADDS se / moe / denominator and never changes an estimate.
//
// Writes (staging only, no registered file):
//   public/data/geo_indicators_education_legacy_naep_precision_state_2024.json   (rows keyed like the legacy rows + se, moe, moe_level, denominator)
//   C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/legacy_precision_reconcile.json
// Usage: node repull_legacy_se.mjs [--write]
import fs from 'node:fs';
import path from 'node:path';
import { naep, REPO } from './naep_api.mjs';

const PUB = path.join(REPO, 'public', 'data');
const OUTF = path.join(PUB, 'geo_indicators_education_legacy_naep_precision_state_2024.json');
const REP = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/legacy_precision_reconcile.json';
const WRITE = process.argv.includes('--write');

const SERIES = [
  { id: 'education.naep_grade4_math_race', subject: 'MAT', grade: 4, scale: 'MRPCM', staged: 'nea_edu_naep_math_g4_score' },
  { id: 'education.naep_grade4_reading_race', subject: 'RED', grade: 4, scale: 'RRPCM', staged: 'nea_edu_naep_reading_g4_score' },
  { id: 'education.naep_grade8_math_race', subject: 'MAT', grade: 8, scale: 'MRPCM', staged: 'nea_edu_naep_math_g8_score' },
  { id: 'education.naep_grade8_reading_race', subject: 'RED', grade: 8, scale: 'RRPCM', staged: 'nea_edu_naep_reading_g8_score' },
];
const RACE = { 'White': 'white', 'Black': 'black', 'Hispanic': 'hispanic', 'American Indian/Alaska Native': 'aian', 'Two or more races': 'multiracial', 'All students': 'all' };

const legacy = JSON.parse(fs.readFileSync(path.join(PUB, 'geo_indicators_fold_education.json'), 'utf8')).filter((r) => SERIES.some((s) => s.id === r.indicator_id));
const t1 = JSON.parse(fs.readFileSync(path.join(PUB, 'geo_indicators_education_naep_t1_state_1990_2024.json'), 'utf8'));

const report = { generated: new Date().toISOString(), source: 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx (QCData=true, live)', cells: [], summary: {} };
const rows = [];
let service = null;
for (const s of SERIES) {
  const got = new Map(); // race -> record
  for (const variable of ['SDRACE', 'TOTAL']) {
    const params = { type: 'data', subject: s.subject, grade: s.grade, subscale: s.scale, jurisdiction: 'NE', Year: '2024', QCData: 'true', variable, stattype: 'MN:MN' };
    const body = await naep(params, { refresh: true });
    if (!Array.isArray(body.result)) throw new Error('no result for ' + JSON.stringify(params) + ' ' + JSON.stringify(body).slice(0, 200));
    service = body.serviceVersion ?? service;
    for (const x of body.result) {
      const rg = RACE[x.varValueLabel];
      if (!rg) continue;
      if (variable === 'TOTAL' && rg !== 'all') continue;
      if (variable === 'SDRACE' && rg === 'all') continue;
      got.set(rg, x);
    }
  }
  for (const l of legacy.filter((r) => r.indicator_id === s.id)) {
    const x = got.get(l.race_group);
    const st = t1.find((r) => r.indicator_id === s.staged && r.geography_id === '31' && r.race_group === l.race_group && r.year === 2024);
    const c = { id: s.id, race: l.race_group, year: 2024, legacy: l.value, repulled: x?.value ?? null, staged_value: st?.value ?? null,
      se: x?.stdError ?? null, cellN: x?.cellN ?? null, StatCV: x?.StatCV ?? null, isStatDisplayable: x?.isStatDisplayable ?? null, errorFlag: x?.errorFlag ?? null };
    const dLegacy = x && typeof x.value === 'number' ? Math.abs(x.value - l.value) : null;
    const dStaged = x && st && typeof x.value === 'number' && typeof st.value === 'number' ? Math.abs(x.value - st.value) : null;
    c.diff_vs_legacy = dLegacy; c.diff_vs_staged = dStaged;
    c.legacy_exact = dLegacy !== null && dLegacy < 1e-9;
    c.legacy_rounded_6dp = !c.legacy_exact && x && typeof x.value === 'number' && Math.round(x.value * 1e6) / 1e6 === l.value;
    c.legacy_match = c.legacy_exact || c.legacy_rounded_6dp;
    c.staged_match = dStaged !== null && dStaged < 5.0001e-5;
    c.has_se = !!x && x.isStatDisplayable === 1 && typeof x.stdError === 'number' && x.stdError >= 0 && x.value !== 999;
    c.status = !x ? 'MISSING_IN_API' : !c.has_se ? 'NO_SE' : !c.legacy_match ? 'VALUE_MISMATCH_LEGACY' : !c.staged_match ? 'VALUE_MISMATCH_STAGED' : 'OK';
    report.cells.push(c);
    if (c.status === 'OK') {
      rows.push({
        indicator_id: l.indicator_id, indicator: l.indicator, domain: 'education', geography_id: l.geography_id, geography_level: 'state', geography_name: 'Nebraska',
        race_group: l.race_group, raceth_label: l.raceth_label, year: 2024, period: '2023-24',
        value: l.value, unit: 'index',
        se: Math.round(x.stdError * 1e4) / 1e4, moe: Math.round(1.96 * x.stdError * 1e4) / 1e4, moe_level: 0.95, denominator: x.cellN,
        suppressed: false,
        source: 'NCES, National Assessment of Educational Progress (NAEP), NAEP Data Service API', vintage: '2024',
        quality_flag: `errorFlag=${x.errorFlag}; isStatDisplayable=${x.isStatDisplayable}; sample=R3; StatCV=${x.StatCV}`,
        sample: 'R3', precision_carry_only: true,
      });
    }
  }
}
const by = {};
for (const c of report.cells) by[c.status] = (by[c.status] ?? 0) + 1;
report.summary = { cells: report.cells.length, by_status: by, service_version: service,
  max_abs_diff_vs_legacy: Math.max(...report.cells.map((c) => c.diff_vs_legacy ?? 0)), max_abs_diff_vs_staged: Math.max(...report.cells.map((c) => c.diff_vs_staged ?? 0)), staged_rows: rows.length,
  legacy_exact: report.cells.filter((c) => c.legacy_exact).length, legacy_rounded_6dp: report.cells.filter((c) => c.legacy_rounded_6dp).map((c) => `${c.id}|${c.race}`) };
console.log(JSON.stringify(report.summary));
for (const c of report.cells) if (c.status !== 'OK') console.log('NOT OK', JSON.stringify(c));
if (WRITE) {
  fs.mkdirSync(path.dirname(REP), { recursive: true });
  fs.writeFileSync(REP, JSON.stringify(report, null, 1));
  if (rows.length) fs.writeFileSync(OUTF, JSON.stringify(rows));
  console.log('wrote', REP, rows.length ? OUTF : '(no staged rows)');
}
