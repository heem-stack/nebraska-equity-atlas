// Directory-facts entity lookups (not indicator rows): one record per school / school district per CCD collection 2010-2024. Not run through the geography LEVEL gate.
import fs from 'node:fs'; import path from 'node:path';
import { ENT, YEARS, period, urbanAll, writeParts, localeBySchool, stage } from './engine.mjs'; import { SRC } from './_lib.mjs';
const STAFF = JSON.parse(fs.readFileSync(path.join(SRC, 'nces-ne-extract', 'nces_staff_ne.json'), 'utf8'));
const rowsOf = async (r) => { const x = await urbanAll(r); return x.status === 200 ? x.results : []; };
const v = (x) => (x === undefined || x === null || x < 0 ? null : x);
await stage('directory_entities', async () => {
  const S = [], D = [];
  for (const y of YEARS) {
    for (const s of await rowsOf(`schools/ccd/directory/${y}/?fips=31`)) S.push({ record_type: 'school_directory', geography_level: 'school', geography_id: s.ncessch, geography_name: s.school_name, leaid: s.leaid, lea_name: s.lea_name, year: y, period: period(y), county_fips: s.county_code, city: s.city_location, zip: String(s.zip_location ?? '').slice(0, 5), latitude: s.latitude, longitude: s.longitude, locale: localeBySchool.get(s.ncessch)?.[String(y)] ?? null, locale_ccd: v(s.urban_centric_locale), school_level: s.school_level, school_type: s.school_type, school_status: s.school_status, lowest_grade_offered: s.lowest_grade_offered, highest_grade_offered: s.highest_grade_offered, virtual: s.virtual, title_i_schoolwide: s.title_i_schoolwide, enrollment: v(s.enrollment), teachers_fte: STAFF.school[String(y)]?.[s.ncessch] ?? null, source: 'NCES CCD school universe via Urban Institute Education Data Portal; teachers_fte from NCES staff files', vintage: `CCD ${period(y)}`, quality_flag: 'directory_fact; negative CCD codes shown as null' });
    for (const l of await rowsOf(`school-districts/ccd/directory/${y}/?fips=31`)) D.push({ record_type: 'district_directory', geography_level: 'school_district', geography_id: l.leaid, geography_name: l.lea_name, year: y, period: period(y), county_fips: l.county_code, city: l.city_location, zip: String(l.zip_location ?? '').slice(0, 5), latitude: l.latitude, longitude: l.longitude, locale: v(l.urban_centric_locale), agency_type: l.agency_type, agency_level: l.agency_level, lowest_grade_offered: l.lowest_grade_offered, highest_grade_offered: l.highest_grade_offered, number_of_schools: v(l.number_of_schools), enrollment: v(l.enrollment), source: 'NCES CCD local education agency universe via Urban Institute Education Data Portal', vintage: `CCD ${period(y)}`, quality_flag: 'directory_fact; negative CCD codes shown as null' });
  }
  const a = writeParts(ENT, 'ccd_directory_school', S), b = writeParts(ENT, 'ccd_directory_district', D); console.log(a, b); return S.length + D.length;
});
