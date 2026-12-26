# topic-education / census family: ACS education tables (scope A) and school-district geographies (scope C)

STAGING ONLY. Nothing here edits the registry, shards, fixes, lib, components or app.

## What it stages
* `geo_indicators_education_census_acs5_{statecounty,place,zcta,tract}_*_pN.json`: new `nea_edu_acs_*` ids from ACS 5-year detailed tables (C15002A-I attainment by sex, C15010A-I field of degree, B14007A-I / C14007A-I enrollment by level, B15002, B15001, B14002, B14003, B14004, B14005, B14006, B17003, B20004, B23006, B28006, B06009, B09001).
* `geo_indicators_education_census_acs5_pooled_rural_2010_2024.json`: pooled-area (`rural_pool:<key>`, level `region`) versions `<id>_rural_pool` of every race-iterated new id (Rule 8: counts summed over the member counties of the pools in `geo_rural_classification.json`, then the ratio).
* `geo_indicators_education_census_backfill_{statecounty,place,tract}_2010_2011.json`: EXISTING ids `acs5_b14007_{enrolled_rate,enrolled_students,college_students}` and `acs5_b15003_{associates_rate,graduate_degree_rate}` for the vintages the existing files lack (B14007A-I start 2012, B15003 starts 2012). Same definition; the C14007A-I / B15002 variable layouts are asserted per vintage.
* `geo_indicators_education_census_acs1_{statecounty,place}_2010_2025_*.json`: `nea_edu_acs1_b15002_*` race detail (regular diploma, GED, some college, associate, bachelor only, graduate) from the 1-year B15002A-I (not published in the 5-year product).
* `public/data/education_entities/census_acs5_district_2010_2024_pN.json`: `nea_edu_acs_sd_*` rows for unified school districts (Census API `school district (unified)` geography; id = NCES LEAID), with county_fips, city, zip, locale joined from the CCD directory entity file (read-only).

## Source, endpoint, vintage
Census Data API `https://api.census.gov/data/<year>/acs/acs5` (and `acs1`), `get=NAME,group(<TABLE>)`, one request per (table letter, geography level, vintage). The key is read in-process from `.env.local` (`CENSUS_API_KEY`), never logged, never in cache file names (cache = sha1 of the key-free URL, shared machine cache `C:/Users/meeha/gate-scratch/source-cache/census-api/`, atomic temp+rename writes, <= 2 req/s).
Vintages: state/county every vintage 2010-2024; place/tract/school district 2010, 2014, 2019, 2024; ZCTA 2015, 2019, 2024; ACS 1-year 2010-2019 and 2021-2025. Not published as of 2026-12-24: ACS 5-year 2025, ACS 1-year 2020. Year = ACS 5-year END year; `period` carries the window (2020-2024).

## Transform
`catalog.mjs` lists every id with its table variants and variable numbers; `lib.mjs` asserts every variable's label per vintage (a vintage whose layout does not match is not staged and is listed under layout_failures), `build.mjs` evaluates rate/count/median with the Census margin-of-error formulas (`_shared-hde/engine.mjs evalIndicator`: root sum of squares for sums; ratio formula with the plus-sign fallback for proportions), 'all' = sum of race tables A-G (or the all-persons table when the sum is incomplete and the labels match).

## Suppression and reliability
`value` null with `suppressed: true`: denominator below 100 (`low_n`), CV above 40% (`high_moe`), a percent of exactly 0 with MOE above 9 points (`high_moe`), a median at a top/bottom code. Every row keeps `moe`, `cv` (= MOE/1.645/estimate), `reliability_band` (reliable < 15%, caution 15-30%, unreliable 30-40%, suppressed above) and, for rates, `numerator` and `denominator`. Cells with a zero-person denominator (race group absent) have no row (counted in `build_stats_all.json` absent). At place/ZCTA/tract/district level the suppressed race-specific cells are counted but NOT written (volume, 61k cells; `FINE_SUP=keep node build.mjs` writes them); all-persons suppressed rows are always written.

## Terms of use
Census Bureau data are public domain; the API requires a free key (held in `.env.local`). 

## Re-run
```
node scripts/data-pull/education/census/acs/pull.mjs all      # fills the cache (idempotent, <= 2 req/s, ~1,700 uncached requests the first time)
node scripts/data-pull/education/census/acs/build.mjs all     # cache-only; ~3 min CPU; writes the staged files
python -I scripts/data-pull/education/census/acs/verify_acs.py <scratch>/build_tmp <out.json> 420   # independent check (seed 20261224)
node scripts/data-pull/education/census/acs/make_manifest.mjs && node scripts/data-pull/education/census/acs/make_ledger.mjs
```
