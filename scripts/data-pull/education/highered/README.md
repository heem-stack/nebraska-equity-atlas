# highered family (topic-education): IPEDS and College Scorecard for Nebraska

Staged only. Nothing here is integrated: no registry entry, no shard, no `fixes.json` change. Integration (registry, lint, shard build) belongs to stat-datawriter.

## Sources

| Source | Endpoint / file | Vintage | Use |
|---|---|---|---|
| NCES IPEDS complete data files | `https://nces.ed.gov/ipeds/datacenter/data/<NAME>.zip` (open, no key; HTTP 200 for a plain `nea-data-pull/1.0` client; the DataFiles.aspx page itself redirects but is not needed) | collections 2009-10 to 2024-25 (see availability below) | primary path for all `nea_edu_ipeds_*` ids |
| NCES IPEDS derived-variable files (DRVEF, DRVGR, DRVC, DRVOM, DRVADM) | same host, 2021-2023 only | 2021-2023 | independent check (NCES-computed values) |
| Urban Institute Education Data API | `https://educationdata.urban.org/api/v1/college-university/ipeds/...` (open, no key) | 2010-2023 | independent check only (small filtered requests; the unfiltered directory call times out, `fall-enrollment/<year>/race/` without a level returns HTTP 500) |
| College Scorecard bulk data | `https://ed-public-download.scorecard.network/downloads/College_Scorecard_Raw_Data_11022026.zip` (561 MB, annual `MERGED<yyyy>_<yy>_PP.csv`, 1996-97 to 2025-26) and `Most-Recent-Cohorts-Field-of-Study_10152026.zip` | released 2026-11-02 | `nea_edu_scorecard_*` ids |
| College Scorecard API | `https://api.data.gov/ed/collegescorecard/v1/schools` with `DATA_GOV_API_KEY` (read in-process from `.env.local`, never printed or cached) | per year | independent check only |

Terms of use: IPEDS and Scorecard are public-domain US Department of Education data; the project policy applies (at most 2 requests per second per host, back-off on 429/5xx, 401/403 are evidence and are not retried with other headers; none occurred).

## Availability found (HEAD probes, 2026-12-24)

HD 2009-2024; EF A 2009-2023 (EF2024A is 404); EFFY 2009-2024; Completions 2009-2024; GR 2009-2023; GR200 2009-2023; OM 2015-2023; EF D 2009-2023; ADM 2014-2023 (2013 and earlier 404); IC and IC_AY 2009-2023/24; SFA 0809-2223; S_OC 2012-2023 (2011 404); S_F 2010-2011 only; DRV files 2021-2023 only. All 2025 files are 404.

## Scripts (run in this order; all idempotent, atomic temp-then-rename writes)

1. `nces_download.py` : downloads the zips into `C:\Users\meeha\gate-scratch\source-cache\ipeds` (shared cache, checked first). `python -I nces_download.py HD,EFA,...`
2. `scorecard_extract_ne.py` : streams the Scorecard raw zip and keeps STABBR == NE rows per vintage into `source-cache\scorecard\ne_extract`.
3. `ipeds_ne.py` : builds every `nea_edu_ipeds_*` series. About 4 minutes of single-core CPU (hold `heavy.lock`). Writes `public/data/geo_indicators_education_highered_ipeds_<state|county|place|zcta>_2010_2023[_pN].json` (each at most 22 MB) and `public/data/education_entities/highered_ipeds_institution_2010_2023_pN.json` plus the institution directory. `NEA_DRY=1` writes to the cache folder instead.
4. `rural_pools.py` : rural / urban / frontier pooled versions (Rule 8) from the staged institution rows: `geo_indicators_education_highered_ipeds_rural_pool_2010_2023.json`.
5. `scorecard_ne.py` : builds `nea_edu_scorecard_*` (earnings 6/8/10 years by income, dependency and gender; debt of all borrowers by student cut; repayment by cut; cohort default rate; net price by income band; cost of attendance; Pell, loan and first-generation shares).
6. `build_manifests.py` : writes `scripts/data-pull/manifests/education_highered.json`, `education_highered_indicator_metadata.json` and the coverage ledger csv.
7. `verify_highered.py`, `verify_scorecard.py` : independent verification (seed 20261224).

## Transform

* Every Nebraska institution (HD `STABBR == NE` in that file year) is placed in its county (`COUNTYCD`), place (`CITY` matched to `geo_place_bridge.json` by exact name; id `City:<Name>`), ZIP (5-digit ZIP when it is a current NE ZCTA in `geo_zip_crosswalk.json`) and the state. Counts are summed; rates are pooled from counts (sum of numerators over sum of denominators), never averaged. The figures describe students, staff, awards and cohorts of institutions LOCATED in the unit, not residents of the unit (`quality_flag = institutions_located_in_geography_not_residents`).
* Race basis (IPEDS 2010 onward): White, Black, Asian, American Indian or Alaska Native, Native Hawaiian or Other Pacific Islander and Two or more races are non-Hispanic and mutually exclusive; Hispanic or Latino is any race. Nonresident alien and race-unknown are not canonical race groups: staged as two all-race count ids and kept inside the denominators.
* Suppression: shares and rates with denominator below 100 have `value: null`, `suppressed: true`, `suppression_reason: low_n` (numerator and denominator stay on the row). Counts are exact. Scorecard `PrivacySuppressed` cells are null with the source flag; `NA` has no row. From vintage 2022_23 every Nebraska institution publishes a cohort default rate of exactly 0.0 (federal payment pause): staged as suppressed with reason `federal_payment_pause_zero_rate`.
* Year convention: fall series (fall enrollment, retention, admissions, tuition, staff) use the fall year (EF2023A = 2023, period 2023-24); academic-year series (12-month enrollment, completions, graduation rates, outcome measures, financial aid) use the START year (C2024_A = awards July 2023 to June 2024 = 2023, period 2023-24). This matches the CCD fall-year convention. Cohort measures carry `cohort_year`. Scorecard series use the start year of the MERGED vintage (the existing Scorecard files do the same); the verification shows that this is one year LATER than the IPEDS convention for the same data (see the report).
* Institution rows go to `public/data/education_entities/` (lookups, not shards, not registered), with `county_fips`, `city`, `zip`, `locale` (NCES HD LOCALE), `control`, `iclevel`, `sector`, and `quality_flag` = the IPEDS X-flag verbatim.
* Pooled series (`_pooled3yr`, `_rural_pool`) are separate ids; percentages are never averaged.

## Re-run

```
python -I scripts/data-pull/education/highered/nces_download.py            # cached, skips existing zips
python -I scripts/data-pull/education/highered/ipeds_ne.py                 # hold heavy.lock (about 4 minutes CPU)
python -I scripts/data-pull/education/highered/rural_pools.py
python -I scripts/data-pull/education/highered/scorecard_ne.py
python -I scripts/data-pull/education/highered/build_manifests.py
npx jest __tests__/education-highered-
```
