// Internal-consistency cross-checks of the staged rows against the EXISTING staged ACS ids (state + county), independent of the Census API.
// 1) C15002 partition: less_than_hs (existing) + hs_only (new) + some_college (new) + bachelors_or_higher (existing) = 100 per (geo, race, year)
// 2) B14007 identity: preschool_kindergarten + grades_1_8 + grades_9_12 + college_students (existing/backfill) = enrolled_students (existing/backfill)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../census_client.mjs';
const D = path.join(ROOT, 'public', 'data');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(D, f), 'utf8').replace(/^\uFEFF/, ''));
const mine = fs.readdirSync(D).filter((f) => /^geo_indicators_education_census_(acs5_statecounty|backfill_statecounty)/.test(f));
const existing = fs.readdirSync(D).filter((f) => /^geo_indicators_education_acs5_statecounty/.test(f));
const want = new Set(['acs5_c15002_less_than_hs_rate', 'acs5_c15002_bachelors_or_higher_rate', 'acs5_b14007_enrolled_students', 'acs5_b14007_college_students', 'nea_edu_acs_c15002_hs_diploma_only_rate', 'nea_edu_acs_c15002_some_college_or_associates_rate', 'nea_edu_acs_b14007_grades_1_8_students', 'nea_edu_acs_b14007_grades_9_12_students', 'nea_edu_acs_b14007_preschool_kindergarten_students']);
const cell = new Map();
for (const f of [...mine, ...existing]) for (const r of rd(f)) if (want.has(r.indicator_id)) { const k = `${r.geography_id}|${r.race_group}|${r.year}`; (cell.get(k) ?? cell.set(k, {}).get(k))[r.indicator_id] = r; }
let p1 = 0, p1bad = [], p2 = 0, p2bad = [];
for (const [k, c] of cell) {
  const a = [c.acs5_c15002_less_than_hs_rate, c.nea_edu_acs_c15002_hs_diploma_only_rate, c.nea_edu_acs_c15002_some_college_or_associates_rate, c.acs5_c15002_bachelors_or_higher_rate];
  if (a.every((r) => r && !r.suppressed && r.value !== null)) { p1++; const s = a.reduce((x, r) => x + r.value, 0); if (Math.abs(s - 100) > 0.05) p1bad.push([k, s.toFixed(2)]); }
  const b = [c.nea_edu_acs_b14007_preschool_kindergarten_students, c.nea_edu_acs_b14007_grades_1_8_students, c.nea_edu_acs_b14007_grades_9_12_students, c.acs5_b14007_college_students];
  const e = c.acs5_b14007_enrolled_students;
  if (e && !e.suppressed && b.every((r) => r && !r.suppressed && r.value !== null)) { p2++; const s = b.reduce((x, r) => x + r.value, 0); if (Math.abs(s - e.value) > 0.5) p2bad.push([k, s, e.value]); }
}
console.log(JSON.stringify({ partition_cells: p1, partition_bad: p1bad.length, partition_bad_sample: p1bad.slice(0, 6), identity_cells: p2, identity_bad: p2bad.length, identity_bad_sample: p2bad.slice(0, 6) }));

// 3) pooled-area partition: rural_nonmetro + urban_metro (93 counties) must equal the Nebraska state value (counts) or state numerator/denominator (rates)
{
  const pooled = JSON.parse(fs.readFileSync(path.join(D, 'geo_indicators_education_census_acs5_pooled_rural_2010_2024.json'), 'utf8'));
  const state = new Map();
  for (const f of fs.readdirSync(D).filter((x) => /^geo_indicators_education_census_acs5_statecounty/.test(x))) for (const r of rd(f)) if (r.geography_level === 'state') state.set(`${r.indicator_id}_rural_pool|${r.race_group}|${r.year}`, r);
  const by = new Map();
  for (const r of pooled) if (r.pool_key === 'rural_nonmetro' || r.pool_key === 'urban_metro') (by.get(`${r.indicator_id}|${r.race_group}|${r.year}`) ?? by.set(`${r.indicator_id}|${r.race_group}|${r.year}`, []).get(`${r.indicator_id}|${r.race_group}|${r.year}`)).push(r);
  let n = 0, badp = [];
  for (const [k, [a, b]] of [...by].map(([k, v]) => [k, v])) {
    const st = state.get(k); if (!st || !a || !b || by.get(k).length !== 2) continue;
    if (a.unit === 'count') { if (a.value === null || b.value === null || st.value === null) continue; n++; if (Math.abs(a.value + b.value - st.value) > 1.5) badp.push([k, a.value + b.value, st.value]); }
    else { n++; if (Math.abs(a.numerator + b.numerator - st.numerator) > 1.5 || Math.abs(a.denominator + b.denominator - st.denominator) > 1.5) badp.push([k, a.numerator + b.numerator, st.numerator]); }
  }
  console.log(JSON.stringify({ pool_partition_cells: n, pool_partition_bad: badp.length, sample: badp.slice(0, 5) }));
}
