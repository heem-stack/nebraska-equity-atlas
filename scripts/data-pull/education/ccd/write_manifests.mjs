// Writes scripts/data-pull/manifests/education_ccd.json and education_ccd_indicator_metadata.json from the audit of the staged files, the id definitions and the verification evidence.
import fs from 'node:fs'; import path from 'node:path';
import { DATA, ENT, EVID, ROOT, readJson } from './engine.mjs'; import { IDS, SUB } from './ids.mjs';
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const audit = readJson(path.join(EVID, 'audit.json'));
const ev = (f) => { try { return readJson(path.join(EVID, f)); } catch { return null; } };
const vs = ev('verify_school.json'), vd = ev('verify_district.json'), vf = ev('verify_fte.json'), diff = ev('diff_enrollment_2010_2023.json'), recon = ev('recon_grade_vs_total.json');
const NEW = Object.values(IDS).filter((d) => d.id.startsWith('nea_edu_ccd_'));
const meta = {};
for (const d of NEW) {
  const a = audit.ids[d.id]; if (!a) continue; const ys = a.years; const missing = []; for (let y = ys[0]; y <= ys.at(-1); y++) if (!ys.includes(y)) missing.push(y);
  const { field, id, ...rest } = d;
  meta[d.id] = { label: d.label, ...Object.fromEntries(Object.entries(rest).filter(([k]) => k !== 'label')), first_year: ys[0], last_year: ys.at(-1), years_present: ys.length, years_missing_in_range: missing, geographies: Object.keys(a.geos), race_groups: a.races, rows: a.rows, suppressed_rows: a.suppressed,
    year_convention: d.id.includes('fin_') ? 'year = fall year of the school year = fiscal year minus 1; fiscal_year and period carry the fiscal-year text' : d.id.includes('saipe') ? 'year = SAIPE estimate year' : d.id.includes('pooled3yr') ? 'year = last collection of the 3-collection window (fall year); period shows the window' : 'year = fall year of the school year (2024 = 2024-25); period carries the school-year text' };
}
fs.writeFileSync(path.join(MAN, 'education_ccd_indicator_metadata.json'), JSON.stringify(meta, null, 1));
const SCRIPT = (f) => (/_(lea|f33|saipe)_/.test(f) ? 'scripts/data-pull/education/ccd/build_lea.mjs' : 'scripts/data-pull/education/ccd/build_school.mjs');
const files = {}, ents = {}; const byLevel = {};
for (const [f, o] of Object.entries(audit.files)) {
  const isEnt = !f.startsWith('geo_indicators_'); const rows = JSON.parse(fs.readFileSync(path.join(isEnt ? ENT : DATA, f), 'utf8')); const idset = new Set(rows.map((r) => r.indicator_id)); const sup = rows.filter((r) => r.suppressed).length;
  (isEnt ? ents : files)[f] = { rows: o.rows, indicator_ids: idset.size, suppressed_rows: sup, size_mb: o.mb, script: SCRIPT(f), ...(isEnt ? { path: 'public/data/education_entities/' + f } : {}) };
  if (!isEnt) { const lvl = rows[0].geography_level; byLevel[lvl] = (byLevel[lvl] || 0) + o.rows; }
}
for (const f of fs.readdirSync(ENT).filter((f) => /^ccd_directory_/.test(f))) { const rows = readJson(path.join(ENT, f)); ents[f] = { rows: rows.length, indicator_ids: 0, record_type: rows[0].record_type, size_mb: +(fs.statSync(path.join(ENT, f)).size / 1e6).toFixed(2), script: 'scripts/data-pull/education/ccd/build_directory.mjs', path: 'public/data/education_entities/' + f }; }
const gz = Object.fromEntries(Object.entries(byLevel).map(([k, v]) => [k, { rows: v, est_gz_kb_total_all_units: Math.round((v * 8) / 1024), est_gz_kb_per_unit: Math.round((v * 8) / 1024 / { state: 1, county: 93, place: 593, zcta: 600 }[k] * 10) / 10 }]));
const man = { domain: 'education', sub_topic: SUB, owner: 'topic-education (ccd)', pulled_at: new Date().toISOString(), note: 'Staged only; integration (registry, shards, id metadata) is for stat-datawriter. Entity files (district/school lookups, directory facts) are not geography shards and are deliberately not registered.',
  extends_existing_ids: { ccd_enrollment_students: 'adds year 2024 (2024-25) in geo_indicators_education_ccd_enrollment_{state,county,place,zcta}_2024.json; same definition; 2010-2023 reproduced 100% (diff_enrollment)', ccd_enrollment_share: 'adds year 2024; unit written as percent_0_100 (registry unit); numerator carried; registry vintage should read 2010-2024', reproduction_of_2010_2023: diff },
  files, entity_files: ents, shard_cost_estimate: { basis: 'rows x ~8 bytes gz', by_geography_level: gz },
  verification: { seed: 20261224, school_membership_lunch_counts_vs_nces_raw: vs && { comparable_cells: vs.total_comparable_cells, agree: vs.total_agree, rate: vs.overall_agreement_rate, families: vs.families, state_total_reconciliation: vs.state_total_reconciliation_enrollment }, enrollment_recompute_2010_2023_vs_staged: diff && { compared: diff.compared, agree: diff.agree, rate: diff.agreement_rate }, grade_sum_vs_grade99_total: recon && recon.every((r) => r.diff === 0) ? 'zero difference all 15 years' : recon, f33_vs_urban: vd && { staged_cells: vd.f33.staged_vs_urban_cells, rate: vd.f33.agreement_rate, raw_cells: vd.f33.raw_fields_nces_vs_urban.cells, raw_rate: vd.f33.raw_fields_nces_vs_urban.rate }, saipe_census_vs_urban: vd && { cells: vd.saipe.staged_vs_urban_cells, agree: vd.saipe.agree, rate: vd.saipe.agreement_rate }, fte_nces_vs_urban_floor: vf && { school_cells: vf.school.cmp, school_rate: vf.school.rate, lea_cells: vf.lea.cmp, lea_rate: vf.lea.rate } },
  per_id: Object.fromEntries(Object.entries(meta).map(([k, m]) => [k, { rows: m.rows, first_year: m.first_year, last_year: m.last_year, years_missing_in_range: m.years_missing_in_range, geographies: m.geographies, race_groups: m.race_groups.length }])) };
fs.writeFileSync(path.join(MAN, 'education_ccd.json'), JSON.stringify(man, null, 1));
console.log('ids', Object.keys(meta).length, 'geo files', Object.keys(files).length, 'entity files', Object.keys(ents).length, JSON.stringify(gz));
let tot = 0; for (const o of Object.values(ents)) tot += o.size_mb; console.log('entity MB', tot.toFixed(1), 'geo MB', Object.values(files).reduce((a, o) => a + o.size_mb, 0).toFixed(1));
