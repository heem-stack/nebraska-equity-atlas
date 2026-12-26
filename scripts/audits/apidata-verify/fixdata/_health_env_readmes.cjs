'use strict';
/** Writes README.md for each health_env package (numbers read from rows.json / _validation.json / _health_env_sizes.json) and INDEX-health_env.md. */
const fs = require('fs'); const path = require('path'); const { OUT_ROOT } = require('./_common.cjs');
const sizes = JSON.parse(fs.readFileSync(path.join(OUT_ROOT, '_health_env_sizes.json'), 'utf8'));
const rd = (p, f) => { try { return JSON.parse(fs.readFileSync(path.join(OUT_ROOT, p, f), 'utf8')); } catch (e) { return null; } };
const fmt = (n) => Number(n).toLocaleString('en-US');
const head = (p, title) => { const s = sizes[p]; return `# Package ${p}\n\n${title}\n\n**Rows: ${fmt(s.rows)}** (pipeline-row JSON ${fmt(s.compact_kb)} KB compact; estimated shard cost about ${fmt(s.shard_est_kb)} KB at about 45 bytes per shard row). Levels: ${JSON.stringify(s.levels)}. Years: ${s.years}. Indicator ids extended: ${s.ids}. Suppressed rows: ${fmt(s.suppressed)}. pulled_by \`stat-apidata-fixdata\`. All rows are ADDs (no existing served cell is replaced) unless stated.\n`; };
const validation = (p, extra) => { const v = rd(p, '_validation.json'); return `\n## Validation\n${v ? '```json\n' + JSON.stringify(v) + '\n```\n' : ''}${extra || ''}`; };
const W = (p, body) => fs.writeFileSync(path.join(OUT_ROOT, p, 'README.md'), body);

const PLACES_COMMON = `
## Source
data.cdc.gov Socrata (no key, not api.data.gov-fronted), "PLACES: Local Data for Better Health" earlier releases. The site serves only the **2025 release** (swc5-untb county, eav7-hnsx place, cwsq-ngmh tract, qnzd-25i4 ZCTA; BRFSS data years 2022/2023). This package pulls the 2024, 2023, 2022, 2021 and 2020 releases (BRFSS data years 2022, 2021, 2020, 2019, 2018, 2017 and, where a release carries them, the prior year).
Dataset ids: county 2020 dv4u-3x3q, 2021 pqpp-u99h, 2022 duw2-7jbt, 2023 h3ej-a9ec, 2024 fu4u-a9bh; place 2020 q8xq-ygsk, 2021 q8ig-wwk9, 2022 epbn-9bv3, 2023 krqc-563j, 2024 sd8v-uq83; tract 2024 ai6z-tcin (2020-2023: 4ai3-zynv, 373s-ayzu, nw2y-v4gm, em5e-5hvn on 2010 tract boundaries, NOT packaged); ZCTA 2020 fbbf-hgkc, 2021 s85h-9xpy, 2022 gd4x-jyhw, 2023 9umn-c3jf, 2024 4r2x-hcfq.
Generator: \`scripts/audits/apidata-verify/fixdata/places_prior_releases.cjs\`; validator \`validate_health_env.cjs <package>\`.

## Transform
Crude prevalence only (\`datavaluetypeid='CrdPrv'\`, unit %), the same basis as the served \`places_<measureid>_crude_pct\` ids (the audit verified those equal the 2025 release 100%). Row year = the source \`year\` (BRFSS data year); the same (measure, geography, year) is taken from the NEWEST release that carries it, and keys already present in the 2025 release (already served) are skipped (dup_of_newer counts are in _stats.json). \`moe\` = (high CI - low CI)/2 x 1.645/1.96, 2 dp (the pipeline's 90% MOE conversion); \`ci_low/ci_high\` carried as extra fields. Measures that have no served id (3 retired older measures) are skipped. Race = \`all\` (PLACES has no race detail). County 2020 release has no FIPS: mapped by county name to the 93 crosswalk ids (Nebraska names are unique). Place: PLACES place FIPS mapped through geo_place_bridge.json to crosswalk ids (city_*); only places with a shard are kept. ZCTA/tract: only geographies with a shard.

## Caveats (read before applying)
- **Releases are not comparable.** CDC states PLACES estimates change in model and BRFSS inputs each release, so values for adjacent years come from different releases and must not be read as a trend. Every row carries \`quality_flag: places_release_<YYYY>_estimates_not_comparable_to_other_releases\`.
- Measure definitions changed across releases (the 2020 release has 28 measures, 2021-2022 30, 2023 37, 2024 40); each served id appears only for the years its measure exists in the source.
- Model-based small-area estimates; MOE is the model CI, not sampling error.
- No PLACES data exist for data years before 2017 except the 500 Cities project (cities of 50k+; see places_500cities_omaha_lincoln).
`;

W('chr_prior_releases', head('chr_prior_releases', 'County Health Rankings & Roadmaps race-stratified county cells for the 2018-2024 RELEASES (site serves only the 2025 release for 12 counties Black/White).') + `
## Source
Public CHR national analytic CSVs (no key; countyhealthrankings.org is not api.data.gov-fronted). URL pattern verified by downloading each file: 2019-2024 \`https://www.countyhealthrankings.org/sites/default/files/media/document/analytic_data{2019,2020_0,2021,2022,2023_0,2024}.csv\`; 2018 \`https://www.countyhealthrankings.org/sites/default/files/analytic_data2018.csv\` (cached in \`gate-scratch/stat-verify/stat-apidata/chr_dl/\`). Releases 2010-2017 carry **no race-stratified county columns** (only the black/white residential segregation index), so they are \`not_published\` for race; 2018 carries White/Black/Hispanic for 11 measures (no CI), 2019 Black/Hispanic/White for 13, 2020-2023 AIAN/Asian-Pacific-Islander/Black/Hispanic/White (CIs), 2024 adds Native Hawaiian/PI separately.
Generator \`fixdata/chr_prior_releases.py <out>\` (run with \`python -I\`); validator \`fixdata/chr_prior_validate.py <out>\`.

## Transform
Same map and scale rules as the existing package chr_2025_missing_cells: CHR code vNNN to the 20 served \`nea_health_chr_*\` ids; x100 for the fraction measures (v024, v067, v037, v050, v155) so values are percent 0-100; CI = published 95% bounds (scaled), \`moe\` = half-width. Release year is the \`year\`/\`period\` (the user's instruction: release year as the data year); underlying measure years follow each release's CHR documentation. 2018 race columns \`vNNN_other_data_{1,2,3}\` = White/Black/Hispanic (labels in row 1 confirm). Race slug \`nhopi\` to \`nhpi\`. **Asian in the 2020-2023 releases is Asian/Pacific Islander combined** (no separate NHPI column): rows carry \`quality_flag\` \`asian_includes_pacific_islander\` and \`raceth_label\` 'Asian/Pacific Islander, non-Hispanic'. CHR flag column value 1 (Unreliable, only published for v001 YPLL race cells) is carried as \`chr_flag_unreliable\` in \`quality_flag\` (${rd('chr_prior_releases', '_stats.json').flag_unreliable} rows); value 2 (suppressed) rows are blank in CHR and are not rows. \`indicator\` labels are year-less ("CHR: % LBW") because the same id now spans seven releases: **apply the same year-less relabel to the existing 'CHR 2025: ...' labels and to chr_2025_missing_cells rows** (otherwise LABEL_DUP / "2025" in a multi-year series).
Not packaged: state rows (CHR state row has no race cells); measures with no served id (e.g. v160 Math Scores).

## Counts
By release: ${JSON.stringify(rd('chr_prior_releases', '_stats.json').by_release)}. By race: ${JSON.stringify(rd('chr_prior_releases', '_stats.json').by_race)}. Rows with a published CI (moe set): ${rd('chr_prior_releases', '_stats.json').with_ci}.
` + validation('chr_prior_releases', `
60 random package rows re-read with an independent pandas parser (by v-code and FIPS): 60/60 value match; 45/45 CI checks (bounds match, low <= value <= high); 0 percent values out of 0-100.
`) + `
## Caveats
- CHR cautions that Rankings data should not be compared across release years (methods, data years and definitions change; e.g. CHR changed the age range / data source of several measures across 2020-2024). Rows carry \`chr_release_<YYYY>_not_trend_comparable_with_other_releases\`. Show them as release snapshots, not as a trend line.
- Small-n cells published without a CI are unreliable (see chr_2025_missing_cells); the writer should apply the reliability policy.
- \`nea_health_chr_average_grade_performance\` is CHR v159 Reading Scores (grade-level index, not percent); registry unit/label should be corrected in the same change.
- Race basis: non-Hispanic single race plus Hispanic (any race); groups overlap, never sum.
`);

W('places_county_prior_releases', head('places_county_prior_releases', 'CDC PLACES county crude prevalence for BRFSS data years 2017-2022 (releases 2020-2024); site serves 2022/2023 only (2025 release).') + PLACES_COMMON + validation('places_county_prior_releases', 'Live re-check: 24 random rows re-queried un-cached from the exact release dataset (measure, county, year, CrdPrv): 24/24 equal. All 93 counties present; no row duplicates a served key (alreadyServed 0).\n'));
W('places_place_prior_releases', head('places_place_prior_releases', 'CDC PLACES place (city/CDP) crude prevalence for BRFSS data years 2017-2022 (releases 2020-2024).') + PLACES_COMMON + `
**Size warning:** this is the largest health_env package (about 66k rows). Apply after the county package; if shard headroom is short, apply 2022 and 2021 first (14,760 + 14,740 rows) and defer 2017-2020. Place count differs by release (526 places in 2020-2023, 492 in 2024-2025): places absent from the 2025 release get older years only.
` + validation('places_place_prior_releases', 'Live re-check 24/24 (see json). Place geography ids are crosswalk ids (city_*) via geo_place_bridge.json.\n'));
W('places_zcta_tract_prior_releases', head('places_zcta_tract_prior_releases', 'CDC PLACES ZCTA (2017-2022 data years) and census-tract (2021-2022 data years, 2020 tract boundaries only) crude prevalence.') + PLACES_COMMON + `
**Boundary handling.** Tract: only the 2024 release is packaged (it uses 2020 census tracts, same as the served 2025 release; 18,768 rows, data years 2021-2022). The 2020-2023 releases use 2010 tracts (532) and are NOT packaged (boundary_change, obtainable only with a 2010-2020 tract crosswalk; ledger lists them as manual). ZCTA: releases 2020-2023 use the earlier ZCTA vintage; codes are matched to existing shards by ZCTA code and rows carry \`zcta_2010_vintage_possible_boundary_difference\` (2024 release rows do not).
**Size warning:** about 91k rows (72,568 ZCTA + 18,768 tract). Lowest priority of the health_env packages; apply last or only 2022/2021.
` + validation('places_zcta_tract_prior_releases', 'Live re-check 24/24 (see json).\n'));
W('places_500cities_omaha_lincoln', head('places_500cities_omaha_lincoln', 'CDC 500 Cities city-level crude prevalence for Omaha and Lincoln (the only Nebraska cities in the project), BRFSS data years 2013-2017.') + `
## Source
data.cdc.gov Socrata (no key): 500 Cities Local Data for Better Health 2016 release 9z78-nsfp (data 2013, 2014), 2017 release vurf-k5wr (2014, 2015), 2018 release rja3-32tc (2015, 2016), 2019 release 6vp6-wxuq (2016, 2017). \`geographiclevel='City'\`, \`datavaluetypeid='CrdPrv'\`, \`cityfips\` 3137000 Omaha and 3128000 Lincoln mapped to \`city_omaha\`, \`city_lincoln\`. Generator \`fixdata/places_500cities.cjs\`, validator \`fixdata/validate_500cities.cjs\`.
## Transform
Newest release wins per (measure, city, year); keys already served (2025 release) or already in places_place_prior_releases are skipped. Measures with no served id (COREW, COREM, KIDNEY) skipped. MOE conversion as PLACES. Race = all.
## Caveats
500 Cities estimates (2013-2017 data) are not comparable with PLACES releases (new model from 2020 release). The 500 Cities TRACT datasets (Omaha/Lincoln tracts, 2010 boundaries) are not packaged (boundary_change). Rows carry \`cdc_500_cities_<release>_release_estimates_not_comparable_to_places_releases\`.
` + validation('places_500cities_omaha_lincoln', 'Live re-check 20/20; alreadyServed 0.\n'));

W('hud_pit_state', head('hud_pit_state', 'HUD AHAR Part 1 point-in-time (PIT) homeless counts, Nebraska: totals back to 2010 and race counts 2015-2024 that the site does not serve.') + `
## Source
HUD User AHAR Part 1 data file \`https://www.huduser.gov/portal/sites/default/files/xls/2007-2025-PIT-Counts-by-State.xlsb\` (public download, no key, not api.data.gov-fronted; linked from the 2025 AHAR Part 1 page; an earlier-guessed .xlsx path 404s, the state file is .xlsb). One sheet per year 2007-2025; the NE row is used. The 2025 count (January 2025) is the newest published; no 2026 file exists yet. CoC-level file (2007-2025-PIT-Counts-by-CoC.xlsb) was also downloaded: NE has 3 CoCs (NE-500, NE-501, NE-502), which are not atlas geographies and do not nest in counties (not packaged). Generator \`fixdata/hud_pit_state.py <out>\` (needs pyxlsb).
## What is added (extends existing ids)
- \`nea_housing_homeless_pit\` measure \`homeless_total\`, race all: 2010-2014 (3,877; 3,548; 3,789; 3,145; 3,026).
- \`nea_sj_pit_homelessness_count\` (measure \`pit_homeless_count\`), race all: 2010-2014 and 2025 (2,656).
- \`nea_housing_homeless_pit\` measure \`homeless_count\` (race counts including Hispanic persons of that race, the same basis as the served Black/White counts) for AIAN, Asian, NHPI, multiracial and the Hispanic/Latino ethnicity total, 2015-2025.
- 2024 single-race, non-Hispanic ('Only') counts as \`homeless_total\` for all 7 groups (the site serves this breakdown for 2025 only).
The \`measure\` field on each row is the existing shard \`meas\` key; rows carry no suppression (HUD publishes counts, small cells are real counts).
Race counts before 2015 are NOT published by HUD (not_published). 2007-2009 totals (3,531; 3,985; 3,718) exist but are before the 2010 start and not packaged.
## Caveats
- HUD race categories include Hispanic persons and overlap with the Hispanic column: never sum groups (\`hud_race_categories_include_hispanic_overlap_do_not_sum_across_groups\`). 2023 and earlier use HUD's older categories; 2024-2025 use the new categories (AIAN/Indigenous, Asian or Asian American, Multi-Racial), same columns mapped.
- PIT counts change with CoC methodology and 2021 COVID-era sheltered-only counts in some CoCs.
- Rates per 10,000 (served for Black/White) are not added for new groups because they need the ACS race-population denominators.
` + validation('hud_pit_state', `The served 2015-2025 all-race total, Black and White counts (33 cells) were compared with the workbook: 33/33 equal (see _stats.json). All 73 package rows were re-checked against a separate first-pass dump of the NE row of every year sheet (by header text, not by the generator's column map): 73/73 equal. No live API exists for this file; the check is file-to-file.
`));

W('nchs_cvd_other_periods', head('nchs_cvd_other_periods', 'NCHS/CDC Heart Disease and Stroke Atlas mortality (adults 35+, age-standardised, smoothed, per 100,000) for 3-year periods that data.cdc.gov publishes but the site omits.') + `
## Source
data.cdc.gov Socrata (no key). Heart: 2015-2017 mfvi-hkb9, 2016-2018 6x7h-usvx, 2017-2019 s6p7-fvbw, 2021-2023 th8y-thx5 (the 2014-2016, 2018-2020, 2019-2021 and 2022-2024 datasets are served). Stroke: 2015-2017 v246-z5tb, 2016-2018 tqwu-4a7k, 2017-2019 ua33-yiiu, 2018-2020 g5fg-bgtw, 2019-2021 vutr-sfkh, 2021-2023 cpdh-8cna (served: 2014-2016 and 2022-2024). **No 2020-2022 dataset exists** for either condition. Generator \`fixdata/nchs_cvd_other_periods.cjs <out>\` (derived from nchs_cvd_missing.cjs), validator \`fixdata/nchs_cvd_other_validate.cjs\`.
## Transform
Identical to nchs_cvd_county_missing: row key (id, level, geography, period, race); period = source year -1 .. +1 (e.g. 2022-2024); race Overall/White/Black/Hispanic/AIAN/Asian/NHPI/More than one race to canonical slugs; sex Overall, male, female (the three ids per condition); value = data_value rounded to 1 dp; null becomes suppressed with reason low_n ('Insufficient Data' footnote) or api_no_estimate. Only keys absent from the shards are emitted; the 2022-2024 cells are excluded because package nchs_cvd_county_missing already covers them. The Asian/NHPI/multiracial groups exist only from the 2021-2023 period (the source adds them).
## Counts
${fmt(sizes['nchs_cvd_other_periods'].rows)} rows = 6,016 with values + 10,622 source-suppressed (Insufficient Data, mostly Black, AIAN, Asian, NHPI counties): do not unsuppress. Ids: heart/stroke x all/male/female. Races: ${JSON.stringify(sizes['nchs_cvd_other_periods'].races)}.
` + validation('nchs_cvd_other_periods', 'Live re-check: 24 random value rows re-queried un-cached from the period dataset (location, year, sex, race): 24/24 equal. Earlier audit: 3,401/3,401 served NCHS values equal the source and 0 served suppressed cells have a source value (the same logic produced the missing list).\n') + `
## Caveats
County rates are CDC's spatially smoothed Bayesian estimates; periods overlap (2015-2017 and 2016-2018 share two years), so do not average or chart as independent years. Race groups non-Hispanic, Hispanic any race. The registry label/definition should state "3-year period". Years before 2014-2016 (2008-2010 .. 2013-2015) are only in the Atlas web application (manual).
`);

W('usda_lila_vintages', head('usda_lila_vintages', 'USDA ERS Food Access Research Atlas (FARA/LRAM): share of population living in Low-Income, Low-Access (LILA) tracts, vintages 2010, 2015 and 2019, state and 93 counties, by race group.') + `
## Source
USDA ERS "Download the data" page (ers.usda.gov/data-products/food-access-research-atlas/download-the-data; not api.data.gov-fronted): 2019 \`/media/5626/2019-large-retailer-access-map-lram-formerly-known-as-the-food-access-research-atlas-fara-data.xlsx\` (86 MB), 2015 \`/media/5623/2015-food-access-research-atlas-fara-data-and-documentation.zip\` (76 MB), 2010 \`/media/5624/2010-food-access-research-atlas-fara-data-and-documentation.zip\` (30 MB). 2019 is the newest vintage ERS lists (LRAM). Extraction \`fixdata/lila_extract.py\` (NE tracts, 532 in each file, 2010 census tracts), generator \`fixdata/lila_state_county.py\`, validator \`fixdata/lila_validate.py\`.
## Transform
Definition matched to the served value by reproduction: \`LILATracts_1And10\` (low income and >=500 persons/33% more than 1 mile urban or 10 miles rural from a supermarket). Share = sum(tract population of the group where flag = 1) / sum(tract population of the group), x100, state = all NE tracts, county = tracts with the 5-digit prefix. Group populations: TractWhite, TractBlack, TractAsian, TractNHOPI, TractAIAN, TractOMultir (multiracial), TractHispanic (any race, overlaps), and Pop2010 for 'all'. 2010 file has total population only. \`numerator\`/\`denominator\` carried (persons). Counties with 0 group population are suppressed (no_population, ${rd('usda_lila_vintages', '_stats.json').suppressed} rows); rows with denominator < 100 carry \`denominator_under_100_persons\`.
## IMPORTANT correction
The served \`health.usda_lila_black_share\` 2019 **Black** value 14.39705616 is reproduced exactly (14.3971). The served **White** value 10.96093227 is NOT the White share: it equals the ALL-population share (200,184 / 1,826,341 = 10.9609%). The true White share is 10.1629% (159,846 / 1,572,838). This package therefore contains one REPLACE row (\`action:'replace'\`: state, white, 2019, 10.1629) and the corresponding \`all\` row 10.9609 as an ADD. All other rows are \`action:'add'\`.
## Caveats
- Race populations come from the 2010 Census (tracts and counts are 2010-based in all three vintages); store data and income criteria differ by vintage, so 2010/2015/2019 are vintages, not annual data.
- The indicator label says "Share of Nebraska population ..." and the id says "black_share"; for county rows and non-Black groups relabel to "Share of population living in LILA tracts" (registry change).
- Tract-level LILA flags are not packaged: FARA uses 2010 tracts, the tract shards are 2020 tracts (boundary_change).
` + validation('usda_lila_vintages', '24 sampled rows recomputed with pandas: 24/24 match; served Black 2019 reproduced to 1e-9; served White 2019 shown to equal the total-population share.\n'));

fs.writeFileSync(path.join(OUT_ROOT, 'INDEX-health_env.md'), `# health_env fix-data packages (stat-apidata-fixdata, family health_env)

Gap ledger: \`fix-reports/stat-apidata-gaps/health_env-gaps.csv\`. All keyless public sources; none of these sources is api.data.gov-fronted (CDC data.cdc.gov Socrata, countyhealthrankings.org, huduser.gov file download, ers.usda.gov file download). Apply in this order (value per shard KB): nchs_cvd_other_periods, chr_prior_releases, hud_pit_state, usda_lila_vintages, places_county_prior_releases, places_500cities_omaha_lincoln, then places_place_prior_releases and places_zcta_tract_prior_releases (large).

| Package | Content | Rows | Est. shard KB |
|---|---|---|---|
${['chr_prior_releases', 'places_county_prior_releases', 'places_place_prior_releases', 'places_zcta_tract_prior_releases', 'places_500cities_omaha_lincoln', 'hud_pit_state', 'nchs_cvd_other_periods', 'usda_lila_vintages'].map((p) => { const s = sizes[p] || (rd(p, 'rows.json') ? { rows: rd(p, 'rows.json').length, shard_est_kb: Math.round(rd(p, 'rows.json').length * 45 / 1024) } : { rows: '?', shard_est_kb: '?' }); return `| ${p} | see README | ${fmt(s.rows)} | ${fmt(s.shard_est_kb)} |`; }).join('\n')}
`);
console.log('readmes written');
