# topic-education / assess: state assessments, graduation, attendance (Nebraska, fips 31)

Staged only (nothing committed; integration is stat-datawriter). Three open sources, four staged series families, plus district/school entity files.

| Series | Source and endpoint | Years (year = fall year of the school year; `period` has the text) | Race detail | Geography staged |
|---|---|---|---|---|
| `nea_edu_edfacts_{read,math}_prof_pct[_sg_*]`, `..._tested_count` | EDFacts state assessments, republished by the Urban Institute Education Data Portal: `https://educationdata.urban.org/api/v1/{schools,school-districts}/edfacts/assessments/{year}/grade-{3..9,99}/{race,sex,special-populations}/?fips=31` (open, no key) | 2009-2018, 2020 (2019-20 not collected) | white, black, hispanic, asian, aian, multiracial, all (no NHPI rows exist in the source) | state, county, place, ZIP (grade 99, all subgroups); district (all grades x all-student, grade 99 x every subgroup); school (grade 99, latest three collections) |
| `nea_edu_edfacts_acgr_pct[_sg_*]`, `..._acgr_cohort_count` | EDFacts adjusted cohort graduation rates: `.../{schools,school-districts}/edfacts/grad-rates/{year}/?fips=31` | 2010-2019 | same | same levels (school: 2017-2019) |
| `nea_edu_edfacts_chronic_absent_count[_sg_*]`, `nea_edu_edfacts_chronic_absent_pct`, `..._pct_by_race_derived` | ED Data Express open zip files (FS195 DG814 counts, DG814PCT percent): `https://eddataexpress.ed.gov/resources/reports-and-files/chronic-absenteeism-data` | 2020-2022 | white, black, hispanic, asian, aian, nhpi, multiracial, all | state, county, place, ZIP; district and school entity files |
| `nea_edu_nde_{absent_gt10_days,absent_gt15_days,absent_gt20_days,chronic_absent}_pct[_sg_*]` | NDE Data Reports, `Student Absence Counts by District` xlsx (12 workbooks) `https://www.education.ne.gov/dataservices/data-reports/` | 2014-2025 (chronic from 2018) | race at STATE level only; county/place/ZIP/district/school are all-student totals | state (race, poverty, special education, English learner, gender), county, place, ZIP; district (all years) and school (2023-2025) entity files; state grade x race entity file |

## Method
* `pull_edfacts.mjs` (Node, polite, <= 2 req/s, cached raw under `C:\Users\meeha\gate-scratch\source-cache\edfacts\`): the Urban API answers Cloudflare 524/500 on the first call of a cold query after about 2 minutes while it builds the result, then answers in seconds; `lib.mjs` retries with backoff. The response is the whole state for the year and grade (no paging).
* `build_edfacts.py`: school rows -> state/county/place/ZIP exactly like `ccd_enrollment.mjs` (county = school location county code; place = school city matched to `geo_place_bridge.json`; ZIP = location ZIP when a current NE ZCTA). Values describe students in schools LOCATED in the unit, not residents.
* **Ranges.** EDFacts publishes the share proficient / graduating as a whole-percent range (exact only above 300 students) and `-3` when withheld, with the student count `n` (exact). Pooled bounds = sum(n x bound) / sum(n), students in withheld ranges count 0 (lower) and 100 (upper). Value = midpoint of the pooled bounds, flagged `value_is_midpoint`; `range_low` / `range_high`, `denominator` (= n) carried; `numerator` is unknown (null). Percentages are never averaged. Suppressed (value null + reason): denominator < 100 (`low_n`), bounds more than 20 points apart (`range_wider_than_20_points`). Low-n cells with denominator < 10, and subgroup cells below 100 at county/place/ZIP, are tallied in the ledger but not written (volume).
* Source codes carried in entity rows: `-1` missing, `-2` not applicable (rows dropped, counted in the ledger), `-3` suppressed (row kept, value null).
* `extract_ede.py` streams the Nebraska rows out of the ED Data Express zips (csv from the zip, no full unzip); `build_ede_chronic.py`: school counts by race are published by sex (F, M) and summed; counts are privacy perturbed by the Department (cells <= 4: +/-1; <= 3: swapping). State rows are the published SEA counts (the school sum equals them). `..._by_race_derived` = EDFacts count over CCD enrollment of the same group and schools (different reference dates; suppressed when > 100 or denominator < 100).
* `build_nde_absence.py`: parses the SUMMARY (state), DISTRICT TOTAL, SCHOOL TOTAL, DEMOGRAPHICS BY GRADE sheets; share = count / membership computed from the published counts (the published % column agrees with it in all 483 cells checked); `*` (NDE masks cells under 10) -> null + reason; count above membership (source defect) -> null + reason; membership below 100 -> `low_n`. County/place/ZIP are pooled from SCHOOL TOTAL by school location (the workbook COUNTY sheet counts districts by headquarter county and is not used); a pooled cell with any masked school is suppressed and carries `range_low`/`range_high`. The poverty-only race block of the SUMMARY sheet is internally inconsistent in the source (membership and counts misaligned, percents above 100) and is not staged.
* Verification scripts: `verify_edfacts.mjs` (independent Node re-aggregation of every geography cell + seeded sample), `verify_live.mjs` (live re-pull with a different request form, `?leaid=` filter, seeded sample), `verify_nde.py` (xlsx re-parsed with zipfile+XML), `verify_ede.py` (csv straight from the zip). State ACGR reconciled with the NCES state tables staged by stat-apidata-fixdata.
* `build_manifest.py` writes `scripts/data-pull/manifests/education_assess.json` and `education_assess_indicator_metadata.json`; `build_ledger.py` and `build_rural_gaps.py` write the coverage ledgers in fix-reports.

## Re-run
```
node pull_edfacts.mjs all                   # raw Urban responses -> source-cache\edfacts (about 1 h cold, 0 s warm)
python -I extract_ede.py                    # ED Data Express zips must be in source-cache\edfacts\ede
python -I build_edfacts.py                  # about 4-6 min, one core
python -I build_ede_chronic.py ; python -I build_nde_absence.py
python -I build_manifest.py ; python -I build_ledger.py ; python -I build_rural_gaps.py
```
Keys: none are needed (no key or token is used by any of these sources).

## Terms of use
Urban Institute Education Data Portal: open, no key, free to reuse with attribution (data are U.S. Department of Education EDFacts/NCES, public domain). ED Data Express files: public federal data. NDE Data Reports: public state data (no cost to download). `www.education.ne.gov/robots.txt` sets `Crawl-delay: 10`: every NDE request in this folder waits 10.5 s.

## Not obtainable (see the ledger for evidence)
NSCAS/NeSA proficiency by race, NDE cohort graduation rates, dropout, discipline, postsecondary enrollment, teachers, Pre-K and EL/special-ed counts exist only in the interactive Nebraska Education Profile (`nep.education.ne.gov`, HTTP 200 single-page app, no documented API or bulk file). `www.ed.gov` and `www2.ed.gov` answered 403, the ED Data Express download tool answered 202 with an AWS WAF challenge: restricted to automated clients, not retried, not worked around.
