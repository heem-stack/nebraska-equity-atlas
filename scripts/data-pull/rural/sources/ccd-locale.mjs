#!/usr/bin/env node
// NCES Common Core of Data (via the Urban Institute Education Data Portal API, open, no key): school locale codes + county
// enrollment by race by locale group, Nebraska, 2010-2024. Writes ONLY:
//   public/data/geo_rural_school_locale.json                         (school -> locale lookup, labelled lookup, not indicators)
//   public/data/geo_indicators_rural_ccd_locale_county_2010_2024.json (county x locale group x race enrollment counts, exact admin counts)
// topic-education owns education indicators; these rows are labelled "by NCES locale" so they never replace theirs.
import fs from 'node:fs';
import path from 'node:path';
import { getJson, ROOT } from '../lib/fetch.mjs';

const YEARS = [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024];
const BASE = 'https://educationdata.urban.org/api/v1/schools/ccd';
const RACE = { 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial', 20: 'other', 99: 'all' };
// codes 8 (nonresident alien) and 9 (unknown) are not a race group the site shows; they are counted in 'all' only.
const RACE_LABEL = { white: 'White', black: 'Black or African American', hispanic: 'Hispanic', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: 'More than one race', other: 'Other', all: 'All' };
const LOCALE_GROUP = (c) => (c >= 11 && c <= 13 ? 'city' : c >= 21 && c <= 23 ? 'suburb' : c >= 31 && c <= 33 ? 'town' : c >= 41 && c <= 43 ? 'rural' : null);
const LOCALE_LABEL = { 11: 'City: Large', 12: 'City: Midsize', 13: 'City: Small', 21: 'Suburb: Large', 22: 'Suburb: Midsize', 23: 'Suburb: Small', 31: 'Town: Fringe', 32: 'Town: Distant', 33: 'Town: Remote', 41: 'Rural: Fringe', 42: 'Rural: Distant', 43: 'Rural: Remote' };

async function pages(url, cacheKey) {
  const all = []; let next = url, i = 0;
  while (next) { const j = await getJson(next, { cacheName: `ccd_${cacheKey}_p${i++}.json` }); all.push(...j.results); next = j.next; }
  return all;
}
const dir = {}, enr = {};
for (const y of YEARS) {
  dir[y] = await pages(`${BASE}/directory/${y}/?fips=31&per_page=1000`, `dir_${y}`);
  enr[y] = await pages(`${BASE}/enrollment/${y}/grade-99/race/?fips=31&per_page=1000`, `enr_${y}`);
  console.log(y, 'schools', dir[y].length, 'enrollment rows', enr[y].length);
}

// ---- lookup file
const schools = {};
for (const y of YEARS) for (const s of dir[y]) {
  const e = (schools[s.ncessch] ??= { ncessch: s.ncessch, name: s.school_name, leaid: s.leaid, district: s.lea_name, county_fips: s.county_code, locale_by_year: {}, status_by_year: {} });
  e.name = s.school_name; e.district = s.lea_name; e.county_fips = s.county_code || e.county_fips;
  e.locale_by_year[y] = s.urban_centric_locale; e.status_by_year[y] = s.school_status;
}
const lookup = {
  meta: { source: 'NCES Common Core of Data school directory via Urban Institute Education Data Portal API (https://educationdata.urban.org/api/v1/schools/ccd/directory/)', years: YEARS,
          locale_codes: LOCALE_LABEL, locale_groups: { city: '11-13', suburb: '21-23', town: '31-33', rural: '41-43' },
          note: 'urban_centric_locale: negative values (-1 missing, -2 not applicable, -3 suppressed) mean no locale published. A lookup, not an indicator. Locale is the school location per NCES EDGE geocoding.',
          generated_by: 'scripts/data-pull/rural/sources/ccd-locale.mjs' },
  schools: Object.values(schools).sort((a, b) => a.ncessch.localeCompare(b.ncessch)),
};
// locale codes are re-assigned by NCES when the Census urban-area definitions are updated: count schools whose valid code changed between consecutive years
const changes = {};
for (const sc of lookup.schools) for (let i = 0; i + 1 < YEARS.length; i++) { const x = sc.locale_by_year[YEARS[i]], z = sc.locale_by_year[YEARS[i + 1]]; if (x > 0 && z > 0 && x !== z) changes[`${YEARS[i]}->${YEARS[i + 1]}`] = (changes[`${YEARS[i]}->${YEARS[i + 1]}`] || 0) + 1; }
lookup.meta.schools_with_changed_locale_code_between_consecutive_years = changes;
lookup.meta.definition_changes = 'NCES urban-centric locale codes 11-43 (introduced with the 2005-06 CCD) are re-assigned when NCES applies updated Census urban-area boundaries: the counts above show step changes at 2011->2012 and 2022->2023 compared with a background of a handful of changes a year, so a locale change in those years reflects the new definition (2010 Census-based codes first appear in the 2012 CCD year; 2020 Census-based codes in 2023), not a school moving; compare locale-group series across those breaks with care. Race categories in CCD enrollment: the seven-category scheme (White, Black, Hispanic, Asian, American Indian/Alaska Native, Native Hawaiian/Pacific Islander, two or more races) is reported in every year 2010-2024 of this extract; Hispanic is a category of its own (any race), the other groups are non-Hispanic.';
fs.writeFileSync(path.join(ROOT, 'public/data/geo_rural_school_locale.json'), JSON.stringify(lookup));

// ---- county x locale group x race aggregates (sum of school counts; never averaging)
const countyName = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geo_crosswalk.json'), 'utf8')).filter((e) => e.geography_type === 'county').map((e) => [e.geography_id, e.name.replace(/, NE$/, '')]));
const rows = [];
for (const y of YEARS) {
  const loc = Object.fromEntries(dir[y].map((s) => [s.ncessch, s]));
  const agg = new Map(); // key county|group|race -> {sum, n, nMissing}
  for (const r of enr[y]) {
    const race = RACE[r.race]; if (!race || r.sex !== 99) continue;
    const s = loc[r.ncessch]; if (!s || !s.county_code) continue;
    const g = LOCALE_GROUP(s.urban_centric_locale); if (!g) continue;
    for (const grp of [g]) {
      const k = `${s.county_code}|${grp}|${race}`; const a = agg.get(k) ?? { sum: 0, n: 0, miss: 0 };
      a.n++; if (r.enrollment == null || r.enrollment < 0) a.miss++; else a.sum += r.enrollment; agg.set(k, a);
    }
  }
  for (const [k, a] of agg) {
    const [cf, grp, race] = k.split('|');
    const allMissing = a.miss === a.n;
    rows.push({
      indicator_id: `rural_ccd_enrollment_${grp}`, domain: 'education', race_group: race,
      value: allMissing ? null : a.sum, year: y, unit: 'count', suppressed: allMissing,
      ...(allMissing ? { suppression_reason: 'CCD reports no race-specific enrollment for any school in this county and locale group (missing or suppressed)' } : {}),
      source: 'NCES CCD (Urban Institute Education Data Portal)',
      label: grp === 'all_locales' ? 'Public school enrollment, all NCES locales (sum of schools)' : `Public school enrollment in ${grp} locale schools (NCES locale, sum of schools)`,
      raceth_label: RACE_LABEL[race], geography_level: 'county', geography_id: cf, geography_name: countyName[cf] ?? cf,
      n_schools: a.n, n_schools_missing: a.miss,
      caveat: a.miss && !allMissing ? 'incomplete: some schools have no reported race-specific count, so the sum is a lower bound' : undefined,
    });
  }
}
rows.sort((a, b) => (a.year - b.year) || a.geography_id.localeCompare(b.geography_id) || a.indicator_id.localeCompare(b.indicator_id) || a.race_group.localeCompare(b.race_group));
fs.writeFileSync(path.join(ROOT, 'public/data/geo_indicators_rural_ccd_locale_county_2010_2024.json'), JSON.stringify(rows.map((r) => JSON.parse(JSON.stringify(r)))));
console.log('school lookup', lookup.schools.length, 'indicator rows', rows.length);
