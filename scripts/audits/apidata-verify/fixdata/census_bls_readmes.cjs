'use strict';
/** Writes README.md for each census_bls package from the generated rows + validation.json (counts are computed, text is per package). */
const fs = require('fs'); const path = require('path'); const X = require('./census_bls_common.cjs');
const OUT = X.OUT_ROOT;
const rd = (p, f) => { const fp = path.join(OUT, p, f); return fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, 'utf8')) : []; };
const uniq = (a, f) => [...new Set(a.map(f))].sort();
const kb = (rows) => X.kbEstimate(rows);
function stats(rows) { return { n: rows.length, sup: rows.filter((r) => r.suppressed).length, ids: X.summarize(rows), years: uniq(rows, (r) => r.year).join(', '), races: uniq(rows, (r) => r.race_group).join(', '), levels: uniq(rows, (r) => r.geography_level).join(', '), geos: new Set(rows.map((r) => r.geography_level + r.geography_id)).size }; }
function val(p) { const v = rd(p, 'validation.json'); return v && v.checked !== undefined ? `${v.ok} of ${v.checked} sampled/identity checks pass (details in \`validation.json\`)` : 'see validation.json'; }
function write(p, o) {
  const rows = rd(p, 'rows.json'); const s = stats(rows); const extra = o.files || {};
  const filesTbl = ['| File | Rows | Role |', '|---|---|---|', `| \`rows.json\` | ${s.n.toLocaleString('en-US')} | ${o.role || 'NEW cells (not in any served shard)'} |`, ...Object.entries(extra).map(([f, r]) => `| \`${f}\` | ${rd(p, f).length.toLocaleString('en-US')} | ${r} |`)].join('\n');
  const idl = Object.entries(s.ids).map(([k, v]) => `\`${k}\` ${v.toLocaleString('en-US')}`).join('; ');
  const md = `# ${p} (stat-apidata-fixdata, census_bls family, built 2026-12-24)

Generator: \`scripts/audits/apidata-verify/fixdata/${o.gen}\` (keys read in-process by \`lib/http.cjs\`; none printed or written). Rows use the pipeline row schema, \`pulled_by:'stat-apidata-fixdata'\`; newest year first.

## What this adds
${o.what}

## Source and endpoint
${o.source}

## Transform
${o.transform}

## Extends (same ids, units, definitions)
${o.ids}

## Coverage added
- Years: ${s.years}. Geography levels: ${s.levels}; geographies: ${s.geos}. Race groups: ${s.races}.
- Rows by id (rows.json): ${idl}. Suppressed (null + flag) rows: ${s.sup.toLocaleString('en-US')}.
${filesTbl}
- Estimated JSON size added to the shards (rows.json): about ${kb(rows).toLocaleString('en-US')} KB.${o.size ? ' ' + o.size : ''}

## Validation
- ${val(p)}. ${o.validation}

## Caveats
${o.caveats}
`;
  fs.writeFileSync(path.join(OUT, p, 'README.md'), md);
  console.log(p, s.n, 'KB', kb(rows));
}
write('saipe_2010_2014_2025', {
  gen: 'saipe_backfill.cjs', what: 'SAIPE (Small Area Income and Poverty Estimates) back-filled to 2010-2014 and extended to 2025, the newest year Census publishes (first released Dec 2026; the audit had served 2015-2024). State + all 93 counties, four series. SAIPE has no race detail (all races only).',
  source: '`https://api.census.gov/data/timeseries/poverty/saipe`, `get=NAME,SAEPOVALL_PT,SAEPOVRTALL_PT/_LB90/_UB90,SAEPOVRT0_17_PT/_LB90/_UB90,SAEMHI_PT/_LB90/_UB90`, `for=state:31` and `for=county:*&in=state:31`, `time=<year>`. SAIPE 2026 returns empty (not yet published).',
  transform: 'Identical to `scripts/data-pull/economics/saipe_poverty_income.py`: rates rounded to 2 dp (percent), median household income rounded to whole dollars, poverty count raw; `moe` = (UB90 - LB90) / 2 rounded to 2 dp (rates and income only, as served). Only cells absent from the served shards are emitted.',
  ids: '`saipe_poverty_rate`, `saipe_child_poverty_rate`, `saipe_median_household_income`, `saipe_poverty_count` (labels, unit and domain copied from the served rows).',
  validation: 'Every sampled value was re-pulled live with a single-geography query (state:31 or county:<fips>) bypassing the cache; all equal the package value.',
  caveats: '- SAIPE is a model estimate; the timeseries endpoint serves the current (revised) series, so 2010-2014 values are the 2025-release values (same basis as the 2015-2024 values already served and verified 100%).\n- 2010-2014 SAIPE uses the same ACS 1-year based model; no definition break found. Poverty count carries no MOE in the served series, so none is emitted.',
});
write('cbp_nonemployer_2010_2014', {
  gen: 'cbp_nonemp_backfill.cjs', what: 'County Business Patterns (establishments, employment, annual payroll) and Nonemployer Statistics (establishments, receipts), all sectors, back-filled to 2010-2014 for the state and all 93 counties (served 2015-2023 / 2015-2024). No race detail exists in either source.',
  source: '`https://api.census.gov/data/<yr>/cbp` (`ESTAB,EMP,PAYANN`) and `https://api.census.gov/data/<yr>/nonemp` (`NESTAB,NRCPTOT`), `NAICS2007=00` for 2010-2011 and `NAICS2012=00` for 2012-2014, `for=state:31` / `county:*`. CBP 2024 and Nonemployer 2025 return HTTP 404 (not published), so the served last years (2023 / 2024) are the latest.',
  transform: 'Identical to `cbp_nonemployer_business.py`: PAYANN and NRCPTOT are published in $1,000 and multiplied by 1,000 (usd). The 2010 and 2011 county responses include county code 999 (statewide unallocated); it is dropped (not a Nebraska county).',
  ids: '`cbp_establishments`, `cbp_employment`, `cbp_annual_payroll`, `nonemployer_establishments`, `nonemployer_receipts`.',
  validation: 'Re-pulled live per geography with the cache bypassed; all equal (payroll compared after the x1,000 scaling).',
  caveats: '- NAICS basis: 2010-2011 are NAICS 2007 totals, 2012-2014 NAICS 2012 totals; the all-sector total (code 00) is comparable across them. Flagged in `quality_flag` for 2010-2011.\n- Detail by NAICS sector is published but not built (see the gap ledger).',
});
write('bls_laus_2010_2014_2025', {
  gen: 'laus_official.cjs (+ laus_annual_extract.py)', role: 'NEW cells: 2010-2014 state + 93 counties',
  files: { 'rows_replace_served.json': 'REPLACES served cells: 188 rows = 2025 official annual averages for the cells now served as null (suppressed, "source month missing"), plus 21 cells in 2015-2024 whose served value differs from the official annual average (11 small-county rates by 0.2 pt; 10 state labor-force values by 3-155 persons)' },
  what: 'BLS Local Area Unemployment Statistics annual unemployment rate and labor force back-filled to 2010-2014 and extended to 2025 (the served 2025 values are null because the keyless API v1 omits the Oct 2025 month). State + 93 counties, all races (LAUS has no race detail).',
  source: 'OFFICIAL annual averages, not derived from months: county `https://www.bls.gov/lau/laucnty<YY>.xlsx` (YY = 10-14 and 25; Nebraska FIPS 31 rows), state `https://download.bls.gov/pub/time.series/la/la.data.2.AllStatesU` series `LAUST3100000000000{03,06}` period `M13` (annual average, not seasonally adjusted). Monthly API v1 (`api.bls.gov/publicAPI/v1`) was used as the independent cross-check.',
  transform: 'rate = BLS annual-average unemployment rate (1 dp); labor force = BLS annual-average labor force (integer); `numerator` = unemployed, `denominator` = labor force for the rate rows. The served pipeline (`bls_laus.py`) instead derives the annual value from the 12 monthly values (labor-force weighted); the two agree for labor force within 1 job in every county-year and for the rate within 0.1 pt except 11 small-county cells (0.2 pt), where monthly rounding accumulates. The official figure is used here because it is the published annual average.',
  ids: '`bls_laus_unemployment_rate` (percent), `bls_laus_labor_force` (count).',
  size: 'rows_replace_served.json is size-neutral (replaces existing keys).',
  validation: 'All values were re-read from freshly downloaded copies of the BLS files (new directory, parsed independently); cross-source check: 930 county cells of 2010-2014 compared with the monthly API values (cached from the first build) agree within the stated tolerance. The live BLS API v1 hit its 25-query/day limit shared across sessions, so the monthly cross-check uses the responses cached earlier today.',
  caveats: '- 2025: BLS did not publish the Oct 2025 monthly value, yet it published 2025 annual averages (county table and state M13). How BLS treated the missing month is not stated in the table; flag on the site as "BLS annual average (Oct 2025 not published)".\n- The served STATE series was built from the SEASONALLY ADJUSTED monthly series (LASST) while the counties are not seasonally adjusted; the official state annual average used here is NOT seasonally adjusted (LAUST M13). Rates are identical; labor force differs by 3-155 persons in 2015-2024 (see rows_replace_served.json). Apply that file or leave the 2015-2024 state values and accept the small inconsistency.\n- 2026 has monthly values only; the annual 2026 will be published in 2027.',
});
write('qwi_2010_2014', {
  gen: 'qwi_backfill.cjs', what: 'Quarterly Workforce Indicators by race x ethnicity back-filled to 2010-2014 (served 2015-2025). The five annual series, state + 93 counties, 8 race groups. 2025 is already complete (4 quarters); 2026-Q1 is partial and not annualised.',
  source: '`https://api.census.gov/data/timeseries/qwi/rh`, `get=Emp,EarnS,HirA,Sep,TurnOvrS`, `industry=00`, `ownercode=A05`, `year`/`quarter` 1-4, `race`/`ethnicity` per group, `for=state:31` and `county:*`. 320 live requests.',
  transform: 'Identical to `qwi_race_workforce.py`: annual value only when all four quarters are present and numeric: `qwi_avg_employment` = mean Emp, `qwi_avg_monthly_earnings` = mean EarnS (monthly earnings of stable jobs, usd), `qwi_hires` = sum HirA, `qwi_separations` = sum Sep, `qwi_turnover_rate` = 100 x mean TurnOvrS (percent, 2 dp). Race: white A1/E A1, black A2/A1, aian A3/A1, asian A4/A1, nhpi A5/A1, multiracial A7/A1 (all NON-Hispanic race alone), hispanic A0/A2 (any race), all A0/A0. When a county-race cell has data in some quarters but not all, the row is emitted as suppressed (null), exactly as the served series does.',
  ids: '`qwi_avg_employment`, `qwi_avg_monthly_earnings`, `qwi_hires`, `qwi_separations`, `qwi_turnover_rate`.',
  size: 'Largest package by values: consider loading state + the six largest counties first.',
  validation: 'Each sampled cell was rebuilt from four fresh single-quarter queries (`time=YYYY-Qn`, single geography), different from the build query shape; all equal.',
  caveats: '- QWI is a rolling-revision product: 2010-2014 values are the current release; the served 2015+ values were verified against the same release.\n- 2010-2011 county race cells are frequently missing quarters (small counties): those become suppressed rows (counted above).\n- Race basis is non-Hispanic race alone (hispanic any race): the registry basis rule must say so; never sum groups.',
});
write('sahie_2010_2014', {
  gen: 'sahie_backfill.cjs', what: 'SAHIE uninsured rate (model estimate) back-filled to 2010-2014: under 65 (state by race, counties all races) and under 19 (all races). Served 2015-2024; 2025 is empty at the source.',
  source: '`https://api.census.gov/data/timeseries/healthins/sahie`, `get=NAME,PCTUI_PT,PCTUI_MOE,NIPR_PT,NUI_PT,RACECAT`, `AGECAT` 0 (under 65) / 4 (under 19), `SEXCAT=0`, `IPRCAT=0`, `for=state:31` and `county:*`.',
  transform: 'Identical to `pull_sahie.py`: value = PCTUI_PT, `moe` = PCTUI_MOE (90% CI), numerator = NUI_PT, denominator = NIPR_PT. State race groups published for 2010-2014: all, white (alone, not Hispanic), black (alone, not Hispanic), hispanic (any race); under 19 only for all races (as served).',
  ids: '`sahie_uninsured_under65_pct`, `sahie_uninsured_under19_pct`.',
  validation: 'Re-pulled live per geography/race/age with the cache bypassed; value and MOE both equal.',
  caveats: '- AIAN, Asian, NHPI and multiracial state rows do NOT exist before 2021 (RACECAT 4-7 empty 2008-2020): not obtainable, listed in the ledger.\n- SAHIE also publishes 2005-2009 (state race from 2008); outside the 2010 window, not built.\n- The 96-category county age x sex x income grid (served for 2023 only) is not back-filled (see ledger).',
});
write('pep_2010_2019', {
  gen: 'pep_2010_2019_backfill.cjs', what: 'Population estimates (July 1) by race and Hispanic origin for 2010-2019, state + 93 counties, extending the 2020-2025 series (Vintage 2025) backward.',
  source: '`https://api.census.gov/data/2019/pep/charagegroups`, `get=POP,RACE,HISP`, `AGEGROUP=0` (all ages), `DATE_CODE` 3-12 (July 1 2010 - July 1 2019), `for=state:31` / `county:*`. Vintage 2020 and 2021 `charagegroups` are not in the API; the intercensal 2010-2019 files exist only as file downloads.',
  transform: 'Same group definitions as the served ids: all = RACE 0/HISP 0; white = RACE 1 (White alone) / HISP 1 (NOT Hispanic); black 2/0, aian 3/0, asian 4/0, nhpi 5/0, multiracial 6/0 (race alone, any ethnicity); hispanic = RACE 0 / HISP 2. Share = 100 x group / all, 2 dp (numerator/denominator carried), no share row for `all`.',
  ids: '`pep_v2025_population`, `pep_v2025_population_share` (the id name carries "v2025"; these rows are Vintage 2019, flagged in `quality_flag` and `source`).',
  validation: 'Population values re-pulled live per geography/race/date with the cache bypassed (equal); share identity checked for every row (share = 100 x race / all within rounding).',
  caveats: '- SERIES BREAK at 2019/2020: 2010-2019 are postcensal estimates based on the 2010 Census (Vintage 2019); 2020-2025 are Vintage 2025, rebased on the 2020 Census. Never compute a 2019-2020 change from these two vintages without a break marker; the site should draw a break or caption.\n- 2010 July 1 estimate (DATE_CODE 3) is used for 2010, not the April 1 census count (served separately in `dec_pl94171_population`).\n- Under-18 / 65+ by race for 2010-2019 is NOT built (age groups exist in `charagegroups`; see ledger).',
});
write('dec_tenure_2010', {
  gen: 'dec_tenure_2010.cjs', what: 'Decennial 2010 occupied housing units and homeownership rate by race of householder for the state and 93 counties, extending the 2020-only `dec_dhc2020_*` series to 2010.',
  source: '`https://api.census.gov/data/2010/dec/sf1`, table HCT1 "Tenure by Hispanic or Latino origin of householder by race of householder" (`HCT001001`, owner `HCT001002/004-011`, renter `HCT001019/021-028`), `for=state:31` / `county:*`.',
  transform: 'Same basis as the served 2020 rows (non-Hispanic race alone householder + Hispanic any race): households = owner + renter; homeownership rate = 100 x owner / households, 2 dp, null + suppressed (`low_n`) when households < 100 (the served 2020 rule). race slugs: white/black/aian/asian/nhpi/other (some other race)/multiracial NH; hispanic; all. Identity checked: the eight groups sum to the total in every geography.',
  ids: '`dec_dhc2020_households`, `dec_dhc2020_homeownership_rate`. NAMING: the ids and served labels contain "2020"/"2020 Census". The 2010 rows carry the vintage-neutral label "... Decennial Census"; the datawriter should rename the series label (and the registry) to the neutral form for both years, or alias the id.',
  validation: 'Re-pulled live per geography with the cache bypassed (values and rates equal) plus the sum-to-total identity.',
  caveats: '- Places, tracts and ZCTAs for 2010 are NOT built: their 2010 geographies differ from the 2020 ones (boundary change); a relationship-file crosswalk is needed.\n- 2010 SF1 tenure is from the 100% count, no sampling error; unchanged definition (occupied housing units).',
});
write('lodes_2010_2014', {
  gen: 'lodes_backfill.cjs', role: 'NEW cells, COUNTY level (93 counties x 8 groups x 2 files x 5 years)',
  files: { 'rows_tract.json': 'NEW cells, census tract (711 tracts in the crosswalk)', 'rows_place.json': 'NEW cells, places (622 places in the crosswalk; ids are crosswalk ids such as city_omaha, plus place_fips)', 'rows_zcta.json': 'NEW cells, ZCTA (611 in the crosswalk)' },
  what: 'LEHD LODES8 jobs by worker race back-filled to 2010-2014 (served 2015-2024): residence area (RAC) and workplace area (WAC), all jobs (S000, JT00), county, tract, place and ZCTA.',
  source: '`https://lehd.ces.census.gov/data/lodes/LODES8/ne/{rac,wac}/ne_{rac,wac}_S000_JT00_<YEAR>.csv.gz` for 2010-2014 and the block crosswalk `ne_xwalk.csv.gz` (blocks are 2020 census blocks for every year). Public files, no key.',
  transform: 'Identical to `lodes_jobs_by_race.py`: sum block counts to the geography through the crosswalk; all C000, white CR01 (White alone, ANY ethnicity), black CR02, aian CR03, asian CR04, nhpi CR05, multiracial CR07, hispanic CT02 (any race); geographies in the crosswalk with no jobs get 0 (LODES has no suppression; noise infused).',
  ids: '`lodes_jobs_by_residence`, `lodes_jobs_by_workplace`.',
  size: 'rows.json (county) is small; the three sub-county files are large (about 3.2 MB combined): load county first, and the others only if shard headroom allows (state shards are tight).',
  validation: 'County and tract values were recomputed from the raw LEHD files by a different path (block-id prefix: 5 digits = county, 11 digits = tract), without the crosswalk; all equal. Place/ZCTA rows depend on the crosswalk (identical to the pipeline), checked by tract-sum = county-sum for Douglas.',
  caveats: '- LODES `white` is White alone any ethnicity (not non-Hispanic) and overlaps `hispanic`; never sum.\n- 2010-2014 LODES counts use LODES8 (2020 blocks);\n- No `other` race is tabulated (not published).',
});
