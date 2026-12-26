# topic-education / ccd family (nea_edu_ccd_*)

Staged only (no registry, shard or app wiring). Newest collection: CCD 2024-25 (year 2024); F-33 FY2024; SAIPE 2025.

## Sources and endpoints
| Measure | Primary source (staged values) | Independent check |
|---|---|---|
| Enrollment by race (existing ids, 2024 extension), by sex, by grade band, school counts, FRPL, direct certification, MEPS | Urban Institute Education Data Portal API (open, no key): `schools/ccd/directory|enrollment/{year}/grade-{pk,0,1..12,99}/race[/sex]`, `schools/meps/{year}`, `school-districts/ccd/directory/{year}` (republishes NCES CCD) | NCES raw CCD files (membership, lunch eligibility, directory, staff; zip/CSV/TAB streamed with 7-Zip) re-aggregated in Python (`verify_school.py`) |
| Teachers FTE, student-teacher ratio, LEA staff FTE | NCES CCD staff files 2014-15..2024-25 and school/LEA universe files 2010-11..2013-14 (Urban truncates FTE to integers, so it is not used) | Urban API: Urban value equals floor(NCES value) (`verify_fte.mjs`) |
| F-33 finance FY2010-FY2024 | NCES flat files `sdf*_1a` (https://nces.ed.gov/ccd/f33agency.asp) | Urban `school-districts/ccd/finance` (fall years 2009-2020 = FY2010-FY2021) (`verify_district.mjs`) |
| SAIPE school districts 2010-2025 | Census API `timeseries/poverty/saipe/schdist` (key read in process from .env.local, never logged or cached in names) | Urban `school-districts/saipe` |
| EL, IDEA, district staff counts | Urban LEA directory (EL, IDEA) and NCES LEA staff files | NCES LEA staff files |

Terms: NCES CCD, Census SAIPE and the Urban Education Data Portal are public data (Urban asks for citation); no restricted-use data, no key needed except the Census API key.

## Method
School records are assigned to state, county (NCES county_code), place (school city matched to `geo_place_bridge.json` by exact name) and ZCTA (school ZIP when a current Nebraska ZCTA), exactly as `ccd_enrollment.mjs`. Values describe students/staff in schools LOCATED in the unit, not residents. District-level series (EL, IDEA, LEA staff, F-33, SAIPE) use the district OFFICE location. Entity files (`public/data/education_entities/ccd_*`) carry district rows for all years and school rows for the latest three collections (2022-2024).

Suppression: percent/rate rows with a denominator under 100 are suppressed (`low_n`); lunch and LEA shares are also suppressed when reporting schools/districts hold under 50 percent of unit enrollment (`low_coverage`) and flagged `low_reliability` under 90 percent. Counts are exact administrative counts (no MOE). SAIPE is model based with no published interval. CCD negative codes (-1,-2,-3) are missing, never zero. Year = fall year of the school year (2024 = 2024-25); `period` carries the text; F-33 year = fiscal year minus 1 with `fiscal_year` carried.

CCD sex codes: 1 = male, 2 = female (verified against NCES raw files).

## Re-run (from the repo root; all pulls are cached under C:/Users/meeha/gate-scratch/source-cache/ccd/)
```
node scripts/data-pull/education/ccd/seed_cache.mjs                 # reuse the earlier ccd_enrollment pull
node scripts/data-pull/education/ccd/fetch_queue.mjs <routes.txt> 2 # Urban routes (page size 10000, follows next; <= 2 workers)
node scripts/data-pull/education/ccd/dl_f33.mjs; node .../dl_staff.mjs; node .../dl_nces_verify.mjs   # NCES files
# extract Nebraska rows: nces-ne-extract/extract_*.sh (7-Zip streaming), then: python -I nces_staff.py
node scripts/data-pull/education/ccd/pull_saipe.mjs
node scripts/data-pull/education/ccd/build_school.mjs ; node .../build_lea.mjs ; node .../build_directory.mjs
node scripts/data-pull/education/ccd/audit.mjs ; node .../write_manifests.mjs ; node .../build_ledger.mjs
node .../verify_district.mjs ; node .../verify_fte.mjs ; python -I scripts/data-pull/education/ccd/verify_school.py
npx jest __tests__/education-ccd-
```
Evidence (logs, diffs, verification JSON, timings): C:/Users/meeha/gate-scratch/stat-verify/topic-education/ccd/.
