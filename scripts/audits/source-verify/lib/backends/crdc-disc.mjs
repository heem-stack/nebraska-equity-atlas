// source-verify / lib / backends / crdc-disc.mjs   (Wave 2B: ED CRDC, the 11 school-discipline / retention / harassment / gifted measures of the nea_edu_crdc_* family)
// Served ids nea_edu_crdc_<measure>_count and _pct (22 ids) for the collections 2011-12 ... 2023-24, levels state, county, place, ZCTA.
// Cell rule (documented in the series' own generator headers and in the project README, re-implemented here from the raw cells):
//   count = students of the race summed over the schools whose count cell is KNOWN and whose enrollment cell of the same race is KNOWN (reserve codes void the school for that race);
//   'without disability' + 'with disability (IDEA)' parts are added so the measure covers all students; male + female (+ non-binary) summed;
//   all-race = sum of the race cells that are known (a school can be known for some races only);
//   pct = 100 * count / enrollment of the same schools and race; enrollment < 100 is hidden (low_n), a share above 100 (events, not students) is hidden (high_moe).
// Skip patterns: where the school's own indicator says there were no such events (an instance count of 0, or corporal punishment indicator 'No') the race cells are coded -9 and count as 0 students.
// Retention: one column set per grade; a grade the school does not offer is -9, so unknown grade cells are skipped and the school is unknown only when no grade reports; a school
// whose retention indicator of any grade is Yes / No counts as 0 retained when every race cell is unknown (it offered the grade and retained nobody) and stays in the denominator.
import { merged2012, prefixes2012, DISC12, ENROLL12 } from './crdc-x12.mjs';
import { loadFile, known, raceSum, condMet, RACES, ccdDirectory, siteGeo, unitsOf, addTo, COLLECTIONS } from './crdc-core.mjs';

const GR = ['KG', ...Array.from({ length: 12 }, (_, i) => 'G' + String(i + 1).padStart(2, '0'))];
/** measure -> { file (member base name), prefixes, zero: { prefix: [[col, want]] } } ; 'file' is looked up per collection by fileSlug() */
export const DISC = {
  iss: { file: 'Suspensions', prefixes: ['SCH_DISCWODIS_ISS', 'SCH_DISCWDIS_ISS_IDEA'] },
  oos_single: { file: 'Suspensions', prefixes: ['SCH_DISCWODIS_SINGOOS', 'SCH_DISCWDIS_SINGOOS_IDEA'], zero: { SCH_DISCWODIS_SINGOOS: [['SCH_OOSINSTANCES_WODIS', 0]], SCH_DISCWDIS_SINGOOS_IDEA: [['SCH_OOSINSTANCES_IDEA', 0]] } },
  oos_multiple: { file: 'Suspensions', prefixes: ['SCH_DISCWODIS_MULTOOS', 'SCH_DISCWDIS_MULTOOS_IDEA'], zero: { SCH_DISCWODIS_MULTOOS: [['SCH_OOSINSTANCES_WODIS', 0]], SCH_DISCWDIS_MULTOOS_IDEA: [['SCH_OOSINSTANCES_IDEA', 0]] } },
  expulsion_with_services: { file: 'Expulsions', prefixes: ['SCH_DISCWODIS_EXPWE', 'SCH_DISCWDIS_EXPWE_IDEA'] },
  expulsion_without_services: { file: 'Expulsions', prefixes: ['SCH_DISCWODIS_EXPWOE', 'SCH_DISCWDIS_EXPWOE_IDEA'] },
  law_enforcement_referral: { file: 'Referrals and Arrests', prefixes: ['SCH_DISCWODIS_REF', 'SCH_DISCWDIS_REF_IDEA'], zero: { SCH_DISCWODIS_REF: [['SCH_REFINSTANCES_WODIS', 0]], SCH_DISCWDIS_REF_IDEA: [['SCH_REFINSTANCES_IDEA', 0]] } },
  school_arrest: { file: 'Referrals and Arrests', prefixes: ['SCH_DISCWODIS_ARR', 'SCH_DISCWDIS_ARR_IDEA'], zero: { SCH_DISCWODIS_ARR: [['SCH_ARRINSTANCES_WODIS', 0], ['SCH_REFINSTANCES_WODIS', 0]], SCH_DISCWDIS_ARR_IDEA: [['SCH_ARRINSTANCES_IDEA', 0], ['SCH_REFINSTANCES_IDEA', 0]] } },
  corporal_punishment: { file: 'Corporal Punishment', prefixes: ['SCH_DISCWODIS_CORP', 'SCH_DISCWDIS_CORP_IDEA'], zero: { SCH_DISCWODIS_CORP: [['SCH_CORP_IND', 'No']], SCH_DISCWDIS_CORP_IDEA: [['SCH_CORP_IND', 'No']] } },
  retention: { file: 'Retention', prefixes: GR.map((g) => `SCH_RET_${g}`), retention: true },
  harassment_race_reported: { file: 'Harassment and Bullying', prefixes: ['SCH_HBREPORTED_RAC'] },
  gifted_talented: { file: 'Gifted and Talented', prefixes: ['SCH_GTENR'] },
};
export const DISC_LABEL = {
  iss: 'Students receiving in-school suspension', oos_single: 'Students with one out-of-school suspension', oos_multiple: 'Students with multiple out-of-school suspensions',
  expulsion_with_services: 'Students expelled with educational services', expulsion_without_services: 'Students expelled without educational services',
  law_enforcement_referral: 'Students referred to law enforcement', school_arrest: 'Students arrested for a school-related incident', corporal_punishment: 'Students receiving corporal punishment',
  retention: 'Students retained in grade', harassment_race_reported: 'Students reported harassed or bullied on the basis of race', gifted_talented: 'Students enrolled in gifted and talented programs',
};
export const DISC_ID_RX = /^nea_edu_crdc_(iss|oos_single|oos_multiple|expulsion_with_services|expulsion_without_services|law_enforcement_referral|school_arrest|corporal_punishment|retention|harassment_race_reported|gifted_talented)_(count|pct)$/;

/** member base name -> cache slug of the collection (2015-16 has one wide file; 2023-24 renamed the harassment file) */
const WB2014 = { Enrollment: '03_Enrollment', Suspensions: '11-2_Suspensions_required_elements', Expulsions: '11-3_Expulsions', 'Referrals and Arrests': '12_Student_Referrals_and_Arrests', 'Corporal Punishment': '11-1_Corporal_Punishment', Retention: '09-2_Retention', 'Harassment and Bullying': '14_Harassment_and_Bullying', 'Gifted and Talented': '04-1_Gifted_and_Talented_Enrollment' };   // 2013-14 ships one workbook per question
export function fileSlug(year, base) {
  if (year === 2014) return WB2014[base];
  if (year === 2016) return 'CRDC_2015-16_School_Data';
  if (year === 2024 && base === 'Harassment and Bullying') base = 'Harassment or Bullying';
  return base.replace(/ /g, '_');
}

/** the pure aggregation: data / enr = Map(school -> record of the measure file / the enrollment file); unitsFor(school) = [[level, gid], ...] */
export function discCore({ spec, year, data, enr, unitsFor, sexes = ['M', 'F', 'X'], enrPrefix = 'SCH_ENR' }) {
  const agg = new Map(); let used = 0;
  const indCols = spec.retention ? GR.map((g) => `SCH_RET_${g}_IND`) : [];
  for (const [key, d] of data) {
    const e = enr.get(key);
    if (!e) continue;
    const units = unitsFor(key);
    let zset = null;
    if (spec.zero) { zset = new Set(); for (const [p, conds] of Object.entries(spec.zero)) if (conds.some((c) => condMet(d, c, year))) zset.add(p); }
    const retZero = spec.retention && indCols.some((c) => ['Yes', 'No'].includes(String(d[c] ?? '').trim()));
    for (const [R, slug] of Object.entries(RACES)) {
      let c = raceSum(d, spec.prefixes, R, { zero: zset, skipUnknown: !!spec.retention, sexes });
      if (c === null && retZero) c = 0;
      const n = raceSum(e, [enrPrefix], R, { sexes });
      if (c === null || n === null) continue;
      addTo(agg, units, slug, c, n, true);
      addTo(agg, units, 'all', c, n, false);
    }
    used++;
  }
  return { agg, used };
}

/** Map(`level|gid|slug` -> [count, enrollment, schools]) of one measure in one collection */
export function deriveDisc(year, mid, { sexes = ['M', 'F', 'X'] } = {}) {
  if (year === 2012) {   // 2011-12: one workbook per question (with / without disability pairs), cells renamed by adapt2012
    const d12 = DISC12[mid]; const data12 = merged2012(d12.files, { union: !!d12.union }); const enr12 = merged2012([ENROLL12]);
    if (!data12 || !enr12) return { agg: null, why: 'member_missing' };
    const dir = ccdDirectory(COLLECTIONS[year].ccd), geo = siteGeo();
    const sp = { ...DISC[mid], prefixes: prefixes2012(data12), zero: null };
    if (!sp.prefixes.length) return { agg: null, why: 'columns_not_in_collection' };
    return { ...discCore({ spec: sp, year, data: data12, enr: enr12, unitsFor: (k) => unitsOf(k, dir, geo), sexes, enrPrefix: 'X12_ENROL' }), schools: data12.size };
  }
  const spec = DISC[mid];
  const data = loadFile(year, fileSlug(year, spec.file));
  const enr = loadFile(year, fileSlug(year, 'Enrollment'));
  if (!data || !enr) return { agg: null, why: 'member_missing' };
  const first = spec.prefixes[0];
  if (![...data.cols].some((c) => c.startsWith(first + '_'))) return { agg: null, why: 'columns_not_in_collection' };
  const dir = ccdDirectory(COLLECTIONS[year].ccd), geo = siteGeo();
  const r = discCore({ spec, year, data: data.rows, enr: enr.rows, unitsFor: (k) => unitsOf(k, dir, geo), sexes });
  return { ...r, schools: data.rows.size };
}

/** served value of a derived cell: { count } or { pct } with the hide rules; null when the unit has no cell */
export function discValue(a, kind) {
  if (!a) return null;
  const [num, den] = a;
  if (kind === 'count') return { value: Math.trunc(num), num, den };
  if (den < 100) return { value: null, hidden: den ? 'low_n' : 'zero_population', num, den };
  const v = num / den * 100;
  if (Math.round(v * 100) / 100 > 100) return { value: null, hidden: 'high_moe', num, den };
  return { value: v, num, den };
}
export { known };
