// Builds __tests__/fixtures/education-ccd-fixture.json: raw school-level inputs (Urban cache + exact NCES FTE) for 3 counties in 2024 and the staged county cells the generator wrote for them.
import fs from 'node:fs'; import path from 'node:path';
import { DATA, ROOT, urbanAll, readJson } from './engine.mjs'; import { SRC } from './_lib.mjs';
const Y = 2024, COUNTIES = ['31001', '31023', '31081'];
const rows = async (r) => (await urbanAll(r)).results;
const dir = (await rows(`schools/ccd/directory/${Y}/?fips=31`)).filter((s) => COUNTIES.includes(s.county_code)); const ids = new Set(dir.map((s) => s.ncessch));
const staff = JSON.parse(fs.readFileSync(path.join(SRC, 'nces-ne-extract', 'nces_staff_ne.json'), 'utf8')).school[String(Y)];
const fx = { year: Y, counties: COUNTIES, source: 'Urban Institute Education Data Portal (cached responses) + NCES CCD school staff file 2024-25; expected = staged county cells', schools: dir.map((s) => ({ id: s.ncessch, county: s.county_code, status: s.school_status, level: s.school_level, enr: s.enrollment, frpl: s.free_or_reduced_price_lunch, fte: staff[s.ncessch] ?? null })) };
const pick = (a) => a.filter((r) => ids.has(r.ncessch));
fx.race = pick(await rows(`schools/ccd/enrollment/${Y}/grade-99/race/?fips=31`)).map((r) => [r.ncessch, r.race, r.enrollment]);
fx.sex = pick(await rows(`schools/ccd/enrollment/${Y}/grade-99/race/sex/?fips=31`)).filter((r) => r.race !== 9).map((r) => [r.ncessch, r.race, r.sex, r.enrollment]);
fx.grade = []; for (const g of ['pk', '0', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) for (const r of pick(await rows(`schools/ccd/enrollment/${Y}/grade-${g}/race/?fips=31`))) fx.grade.push([r.ncessch, r.race, r.grade, r.enrollment]);
const want = new Set(['ccd_enrollment_students', 'ccd_enrollment_share', 'nea_edu_ccd_female_students', 'nea_edu_ccd_male_students', 'nea_edu_ccd_female_share', 'nea_edu_ccd_prek_students', 'nea_edu_ccd_kindergarten_students', 'nea_edu_ccd_grades1_5_students', 'nea_edu_ccd_grades6_8_students', 'nea_edu_ccd_grades9_12_students', 'nea_edu_ccd_frpl_students', 'nea_edu_ccd_frpl_share', 'nea_edu_ccd_teachers_fte', 'nea_edu_ccd_student_teacher_ratio', 'nea_edu_ccd_schools_count']);
fx.expected = [];
for (const f of fs.readdirSync(DATA).filter((f) => /^geo_indicators_education_ccd_(enrollment|sex|grade|lunch|teachers|schools)_county_/.test(f))) for (const r of readJson(path.join(DATA, f))) if (r.year === Y && COUNTIES.includes(r.geography_id) && want.has(r.indicator_id)) fx.expected.push({ id: r.indicator_id, county: r.geography_id, race: r.race_group, value: r.value, numerator: r.numerator ?? null, denominator: r.denominator ?? null, suppressed: r.suppressed });
fs.writeFileSync(path.join(ROOT, '__tests__', 'fixtures', 'education-ccd-fixture.json'), JSON.stringify(fx));
console.log('schools', fx.schools.length, 'race', fx.race.length, 'sex', fx.sex.length, 'grade', fx.grade.length, 'expected', fx.expected.length, (JSON.stringify(fx).length / 1e3).toFixed(0) + ' KB');
