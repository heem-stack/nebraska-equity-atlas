# CRDC extended measures (topic-education / crdc family)

Civil Rights Data Collection (U.S. Department of Education, Office for Civil Rights): every public-use collection that includes Nebraska,
2011-12, 2013-14, 2015-16, 2017-18, 2020-21, 2021-22, 2023-24 (year labels = END year: 2012, 2014, 2016, 2018, 2021, 2022, 2024, the convention of the
existing `nea_edu_crdc_*` discipline files; `period` carries the school-year string). 2019-20 and 2022-23 were not collected / not published.

## Sources
| Collection | File used (already downloaded by earlier sessions; this family never re-downloads) | Form |
|---|---|---|
| 2011-12 | `scripts/data-pull/.cache/crdc_hde/2011-12-crdc-data.zip` (one workbook per question, columns `<M|F>_<RACE>_7_<SUFFIX>`) | xlsx |
| 2013-14 | `.cache/crdc_hde/2013-14-crdc-data.zip` (School folder + EDFacts-merged `ID 74` IDEA files) | xlsx |
| 2015-16 | `.cache/justice/crdc/2015-16-crdc-data.zip` (one wide school file, 1,836 columns) | csv |
| 2017-18 | `.cache/justice/crdc/2017-18-crdc-data.zip` (SCH/CRDC/CSV, incl. chronic absenteeism ID 814 and IDEA ID 74) | csv |
| 2020-21 | `.cache/justice/crdc/2020-21-crdc-data.zip` | csv |
| 2021-22 | `.cache/justice/crdc/2021-22-crdc-data.zip` | csv |
| 2023-24 | `.cache/crdc_hde/2023-24-crdc-data.zip` | csv |
Independent verification path: Urban Institute Education Data Portal API `https://educationdata.urban.org/api/v1/schools/crdc/...` (open, no key; Urban labels a
collection by the START year: 2017 = 2017-18).

## Pipeline
1. `extract_ne.py <year>` streams each school-level file and keeps the Nebraska rows (csv: row by row; xlsx: inflate sheet XML, byte-regex the contiguous `NE` block, parse only that slice with lxml).
   Output: `C:/Users/meeha/gate-scratch/source-cache/crdc/<year>/ne/*.json` (shared source cache, protocol Rule 3). Heavy jobs run under `heavy.lock`.
2. `build_crdc.py` (modules `crdc_core.py`, `crdc_catalog.py`) merges the files per school, evaluates the measure catalog, aggregates to state / county / place / ZIP / district / school and
   writes `public/data/geo_indicators_education_crdc_ext_<route>_<year>[_pN].json` and `public/data/education_entities/crdc_ext_<level>_<year>[_pN].json`.
3. `write_manifests.py` writes `scripts/data-pull/manifests/education_crdc.json` and `education_crdc_indicator_metadata.json`.
4. `verify_crdc.py` re-derives a seeded sample (seed 20261224) from the Urban API through different code and compares every value.
Re-run: `python -I scripts/data-pull/education/crdc/extract_ne.py 2012 2014 2016 2018 2021 2022 2024` then `python -I .../build_crdc.py` then `python -I .../write_manifests.py`.
Tests: `npx jest __tests__/education-crdc-` (fixtures only) and `python -I scripts/data-pull/education/crdc/test_crdc_core.py`.

## Transform rules
* Race basis (CRDC data file user guide): seven mutually exclusive categories; Hispanic of any race is separate and the other six are non-Hispanic, so `white` = White non-Hispanic.
  `all` = sum of the seven (or the CRDC `TOT_` column when a race cell is a reserve code).  Male + female cells summed; the 2023-24 non-binary column is -9 for Nebraska.
* Reserve codes: any negative cell is unknown (-9 not applicable/skipped, -2 small cell in 2015-16, -5 action plan, -6 force certified, -7 system error, -8 EDFacts missing; -3, -4, -10, -11, -13 appear in later
  files without a definition in the cached documentation). The school is left out of numerator and denominator for that race; never 0.
* Skip patterns: where a school's own indicator says the program/event does not exist (e.g. `SCH_APENR_IND = No`, `SCH_MATHCLASSES_CALC = 0`, instance counts of 0) the school counts as ZERO students
  (same rule as crdc_extend.py for 2023-24); a school whose indicator is itself a reserve code stays excluded.
* Universes: `all` schools with valid enrollment; `hs` schools serving any of grades 9-12; `g78` schools serving grade 7 or 8; denominators are the enrollment of the same race in the same schools.
* Percent rows: numerator and denominator carried; denominator < 100 -> `value` null, `suppression_reason` low_n; share > 100 -> high_moe.  Count rows are exact administrative counts with the denominator.
* A race group with no enrolled students in the unit's schools gets no row (absence is not zero).
* Values describe students and staff in schools LOCATED in the unit (county from the NCES CCD directory, place by school city matched to `geo_place_bridge.json`, ZIP by school ZIP when a current ZCTA), not residents.
* 2015-16 values were rounded and small cells suppressed (-2) by the Department of Education; rows of year 2016 carry `quality_flag` `crdc_2015_16_values_rounded_and_small_cells_suppressed_by_source`.

## Terms of use
CRDC public-use data: users agree not to use the identity of any person discovered inadvertently and not to link the data with individually identifiable data from other datasets
(`UsageAgreement.txt` in the 2015-16 zip; same agreement on ocrdata.ed.gov). No personal identifiers are present. The Urban Institute API is open (no key) and was called at <= 2 requests/second.
