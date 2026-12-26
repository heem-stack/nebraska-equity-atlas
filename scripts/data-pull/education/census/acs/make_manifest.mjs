// Writes scripts/data-pull/manifests/education_census.json and education_census_indicator_metadata.json from catalog.mjs + build_stats_all.json
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG, CATALOG_1YR, CATALOG_SD } from './catalog.mjs';
import { LETTERS } from './lib.mjs';
import { ROOT } from '../census_client.mjs';

const STATS = JSON.parse(fs.readFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/census/build_stats_all.json', 'utf8'));
const MAN = path.join(ROOT, 'scripts', 'data-pull', 'manifests');
const RACE_BASIS = 'Census ACS race-iteration tables A-I: white = White alone, not Hispanic or Latino (table H); black = Black or African American alone, any ethnicity (B); aian = American Indian and Alaska Native alone, any ethnicity (C); asian = Asian alone, any ethnicity (D); nhpi = Native Hawaiian and Other Pacific Islander alone, any ethnicity (E); other = Some Other Race alone, any ethnicity (F); multiracial = Two or More Races, any ethnicity (G); hispanic = Hispanic or Latino of any race (I); all = all persons (sum of tables A-G, or the all-persons table where the sum is incomplete). The groups overlap (Hispanic people are also counted in their race-alone group): never sum groups.';
const NO_RACE = 'all residents only: the Census Bureau publishes no race iteration (A-I) of this table, so no race split exists for this measure in ACS detailed tables';
const REL_RATE = 'ACS sample estimate: margin of error at the 90% level is carried (moe, percentage points); CV = (MOE/1.645)/estimate is carried as cv with reliability_band (reliable < 15%, caution 15-30%, unreliable 30-40%). The value is suppressed (null, suppressed true) when CV > 40% (reason high_moe), when the denominator (people in the universe) is below 100 (reason low_n), or when a percent of exactly 0 has a MOE above 9 points. numerator and denominator are the weighted estimates of the numerator group and of the universe. The MOE is derived with the ACS Handbook chapter 8 formulas (root-sum-of-squares for sums; proportion formula, ratio formula when its radicand is negative) from the published component MOEs; it can differ from the replicate-weight MOE the Census Bureau prints for the same percentage in its subject tables (S1401/S1501): on four state cells values agreed to 0.05 points while MOEs differed by factors 0.4x to 4x, see the report.';
const REL_COUNT = 'ACS sample estimate of a number of people: margin of error (90%) is carried as moe; CV = (MOE/1.645)/estimate is carried as cv with reliability_band; the value is suppressed (null) when CV > 40% (reason high_moe). An estimate of exactly 0 is kept (a true zero in an empty group is not information about coverage).';
const REL_MED = 'ACS sample estimate: median in inflation-adjusted dollars of the vintage end year; MOE (90%) carried; value suppressed when CV > 40% (high_moe) or when the median falls in an open-ended top/bottom interval (top_coded / bottom_coded).';

const meta = {}; const used = new Set(Object.keys(STATS.stats).map((k) => k.split('|')[0]));
const levelsOf = (id) => [...new Set(Object.keys(STATS.stats).filter((k) => k.startsWith(id + '|')).map((k) => k.split('|')[1]))];
const yearsOf = (id) => { const ys = new Set(); for (const [k, v] of Object.entries(STATS.stats)) if (k.startsWith(id + '|')) v.years.forEach((y) => ys.add(y)); return [...ys].sort(); };
function defText(spec, ind) {
  const parts = [];
  for (const v of spec.variants) {
    const s = ind.v[v.k]; if (!s) continue;
    const g = (n) => `${v.table}${spec.race ? 'A-I' : ''}_${String(n).padStart(3, '0')}`;
    const t = ind.type === 'rate' ? `100 x sum(${s.num.map(g).join(', ')}) / (sum(${s.den.plus.map(g).join(', ')})${s.den.minus.length ? ' - sum(' + s.den.minus.map(g).join(', ') + ')' : ''})`
      : ind.type === 'count' ? `sum(${s.vars.map(g).join(', ')})` : g(s.var);
    parts.push(`${v.years[0]}-${v.years[1]}: ${t} (table ${v.table}, estimates E and margins of error M)`);
  }
  return parts.join('; ');
}
function add(spec, ind, survey, extra = {}) {
  if (!used.has(ind.id)) return;
  const isRate = ind.type === 'rate';
  const first = yearsOf(ind.id);
  meta[ind.id] = {
    label: ind.label + extra.labelSuffix,
    unit: isRate ? 'percent_0_100' : ind.type === 'median' ? 'usd' : 'count',
    kind: isRate ? 'share' : ind.type === 'median' ? 'amount' : 'count',
    decimals: isRate ? 1 : 0,
    direction: ind.direction ?? 'neutral',
    comparableAcrossRaces: !!spec.race && ind.type !== 'count',
    definition: `${ind.label}. ${defText(spec, ind)}. ${extra.defNote ?? ''}`.trim(),
    source: `U.S. Census Bureau, American Community Survey ${survey === 'acs1' ? '1-year' : '5-year'} detailed tables ${spec.variants.map((v) => v.table + (spec.race ? 'A-I' : '')).join(' / ')} via the Census Data API (https://api.census.gov/data/<year>/acs/${survey})`,
    vintage: survey === 'acs1' ? `ACS 1-year ${first[0]}-${first[first.length - 1]} (no 2020 standard release)` : `ACS 5-year vintages ${first[0]}-${first[first.length - 1]} (year = END year of the 5-year window; 2025 vintage not published as of 2026-12-24)`,
    race_basis: spec.race ? RACE_BASIS : NO_RACE,
    pooled: !!extra.pooled || survey === 'acs5',
    pool_definition: extra.pool_definition ?? (survey === 'acs5' ? 'ACS 5-year period estimate: 60 months of interviews pooled by the Census Bureau (overlapping windows between consecutive vintages)' : undefined),
    sub_topic: 'education_census_acs',
    reliability_note: isRate ? REL_RATE : ind.type === 'median' ? REL_MED : REL_COUNT,
    per_denominator: isRate ? 'people (or households) in the universe of the table row used as denominator; carried per row as denominator' : undefined,
    domain: 'education',
    year_convention: survey === 'acs1' ? 'calendar year of the 1-year estimate; period = that year' : 'ACS 5-year vintage END year (2020-2024 window = 2024); period carries the window text',
    geography_levels: levelsOf(ind.id),
    first_year: first[0], last_year: first[first.length - 1],
    residents_not_schools: 'describes RESIDENTS of the area (where people live), not students enrolled in schools located there; use the CCD ids for schools located in the area',
    ...extra.more,
  };
  for (const k of Object.keys(meta[ind.id])) if (meta[ind.id][k] === undefined) delete meta[ind.id][k];
}
for (const spec of CATALOG) { if (spec.existingIds) continue; for (const ind of spec.indicators) { add(spec, ind, 'acs5', { labelSuffix: '', defNote: spec.race ? 'Rates for each race group use that group\'s own universe (e.g. Black adults 25+).' : '' }); if (spec.race) add(spec, { ...ind, id: ind.id + '_rural_pool' }, 'acs5', { labelSuffix: ' (pooled area)', pooled: true, pool_definition: 'Counts (numerator and universe) summed over the member counties of each rural/urban pool in geo_rural_classification.json, then the ratio is formed; MOE by root-sum-of-squares (largest zero-estimate MOE only); each county vintage is itself a 5-year pooled estimate', defNote: 'Pooled area (rural/urban pools of counties, topic-rural-data classification), not a place; geography_level region, id rural_pool:<pool_key>.' }); } }
for (const spec of CATALOG_1YR) for (const ind of spec.indicators) add(spec, ind, 'acs1', { labelSuffix: '', more: { pooled: false, note_geographies: 'ACS 1-year is published only for geographies of 65,000+ people: Nebraska state, the larger counties and the larger places' } });
for (const spec of CATALOG_SD) for (const ind of spec.indicators) add(spec, ind, 'acs5', { labelSuffix: '', more: { entity_level: 'school_district (unified school district geography of the Census Bureau; id = state FIPS + 5-digit district code = NCES LEAID); district boundaries are those of each ACS vintage', pooled: true } });

const files = {};
for (const o of STATS.outputs) files[o.file] = { rows: o.rows, size_mb: +(o.bytes / 1048576).toFixed(2), indicator_ids: o.indicator_ids.length, dir: o.dir, script: 'scripts/data-pull/education/census/acs/build.mjs', pull: 'scripts/data-pull/education/census/acs/pull.mjs', verify: 'scripts/data-pull/education/census/acs/verify_acs.py' };
const manifest = {
  domain: 'education_census_acs', pulled_at: STATS.built_at, owner: 'topic-education / census (scope A: ACS education tables; scope C: school-district geographies)',
  note: 'Staged only; integration (registry, shards) is done by stat-datawriter. Backfill files reuse the EXISTING acs5_b14007_* and acs5_b15003_* ids for 2010-2011 (same definitions, label-asserted); all other ids are new nea_edu_acs_* / nea_edu_acs1_* / nea_edu_acs_sd_*.',
  source: 'Census Data API https://api.census.gov/data/<year>/acs/acs5 and acs1 (group(<table>) pulls; key read in-process, never stored)',
  vintages_requested: 'acs5: state and county every vintage 2010-2024; place and tract 2010, 2014, 2019, 2024; ZCTA 2015, 2019, 2024; school districts 2010, 2014, 2019, 2024. acs1: 2010-2019 and 2021-2025 (no 2020 standard release). Not published as of 2026-12-24: acs5 2025, acs1 2020.',
  file: files, dropped: STATS.dropped, layout_failures: STATS.layoutFail, not_pulled: STATS.notPulled,
  indicator_ids: Object.keys(meta).length, unwritten_suppressed_small_area_race_cells: Object.values(STATS.unwritten ?? {}).reduce((a, b) => a + b.n, 0),
  stage_timings: STATS.timings, cache: STATS.cache,
};
fs.writeFileSync(path.join(MAN, 'education_census.json'), JSON.stringify(manifest, null, 1));
fs.writeFileSync(path.join(MAN, 'education_census_indicator_metadata.json'), JSON.stringify(meta, null, 1));
console.log('manifest files', Object.keys(files).length, 'ids', Object.keys(meta).length);
