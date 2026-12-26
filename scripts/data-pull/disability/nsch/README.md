# NSCH (National Survey of Children's Health) - Nebraska child disability and special-health-care-need measures

Topic session `topic-disability-dd`, part NSCH. STAGES only: nothing is committed, registered or deployed. Registry merge, shards and gates belong to `stat-datawriter`.

## Source
- U.S. Census Bureau, National Survey of Children's Health (sponsor: HRSA Maternal and Child Health Bureau). Page: https://www.census.gov/programs-surveys/nsch/data/datasets.html (one page per year: `.../datasets/nsch<year>.html`).
- Files used (public-use TOPICAL files, Stata format, one zip per year, each contains `nsch_<year>e_topical.dta` and a `.do` file):
  `https://www2.census.gov/programs-surveys/nsch/datasets/<year>/nsch_<year>_topical_Stata.zip` for 2016-2022, 2024, 2025 and `.../2023/nsch_2023e_topical_Stata.zip`.
  Zip sizes (bytes): 2016 5,053,581; 2017 2,715,174; 2018 3,940,421; 2019 3,167,368; 2020 5,568,132; 2021 6,289,142; 2022 7,037,044; 2023 6,583,004; 2024 6,252,225; 2025 5,507,296.
  2016-2021 are the "e" files re-released with the 2022 weighting/imputation enhancements (the only files NCHS says may be combined across years).
- Nebraska (FIPSST 31) sample, children 0-17: 2016 1,073; 2017 429; 2018 570; 2019 554; 2020 1,083; 2021 1,159; 2022 990; 2023 1,151; 2024 1,065; 2025 1,159.
- Documentation downloaded with them (cached, used for question wording and method): `<year>-NSCH-Topical-Variable-List.pdf` (data dictionary, 10 files), `NSCH-Guide-to-Multi-Year-Estimates.pdf` (Oct 2025), `NSCH-Analytic-Guide.pdf`.
- Terms: no data-use agreement, no registration, no key. The files are open public-use data; do not attempt to identify respondents. census.gov robots.txt (2026-12-23) sets `Crawl-delay: 3` and does not disallow these paths, so `nsch_download.py` waits 3 s between requests (stricter than the project's 4 requests/s cap). Each file is downloaded once into the SHARED source cache `C:\Users\meeha\gate-scratch\source-cache\nsch\<year>\` (machine-efficiency-protocol Rule 3; checked before any download, temp file then rename; docs in `docs\`, HRSA Title V code in `title_v\`). Microdata is never written under `public/` or `scripts/`; unzipped files and the Nebraska extracts live under `C:\Users\meeha\gate-scratch\stat-verify\topic-disability-dd\` (`nsch`, `nsch_ne`, `nsch_ne_csv`).

## Re-run
```
python scripts/data-pull/disability/nsch/nsch_download.py            # downloads (cached) and unzips into the scratch dir
python scripts/data-pull/disability/nsch/nsch_build.py [--refresh]   # estimates, staged files, manifests, ledger partial, fixture (about 4 minutes)
python scripts/data-pull/disability/nsch/export_ne_csv.py            # Nebraska CSV extracts for the R check
Rscript scripts/data-pull/disability/nsch/verify_nsch.R <csv dir> <out csv>
python scripts/data-pull/disability/nsch/verify_nsch.py <out csv> <summary json>
python scripts/data-pull/disability/nsch/compare_published.py        # spot checks against KFF / Nebraska Title V
```
Run Python on downloaded data with `-I` from a directory other than the data directory.

## Staged output
- `public/data/geo_indicators_disability_nsch_state_single_year_2016_2025.json` (19 ids x 8 groups x 10 years = 1,520 rows) and `public/data/geo_indicators_disability_nsch_state_pooled_2016_2025.json` (19 ids x 8 groups x 4 pools = 608 rows). State level only (`geography_id` 31).
- Manifests: `scripts/data-pull/manifests/disability_nsch.json`, `disability_nsch_indicator_metadata.json`. Fixture: `__tests__/fixtures/disability-nsch-sample.json`. Ledger partial: `scripts/data-pull/.cache/disability/ledger/nsch.csv`.
- Ids: `dd.nsch.<measure>` (single years, one id across years) and `dd.nsch.<measure>.pooled_<y0>_<y1>` (separate ids, `pooled: true`, pool years in the label, `year` = end year, `period` = `<y0>-<y1>`). Pools: 2016-2019, 2020-2022, 2023-2025 (non-overlapping) and the full 2016-2025.

## Measures (one defined variable set per id)
"Current" = ever told (A) = yes AND currently has (B) = yes; told no, or told yes but not currently, count as no; a child with a missing answer is outside the denominator. Every item is answered for all ages 0-17 in the public file (non-missing for more than 98 percent of children in every age band), so the universe is children 0-17; the survey does not restrict these items by age. HRSA/KFF headline ADHD figures restrict to ages 3-17 and read higher (see Verification).

| measure id | variables | meaning |
|---|---|---|
| cshcn | SC_CSHCN | CSHCN Screener (five consequence-based criteria). NOT the expanded definition HRSA now headlines (+about 4-5 points) |
| asd_current, adhd_current, developmental_delay_current, intellectual_disability_current, learning_disability_current, speech_language_current, anxiety_current, depression_current, behavior_conduct_current, tourette_current, epilepsy_current | K2Q35, K2Q31, K2Q36, K2Q60, K2Q30, K2Q37, K2Q33, K2Q32, K2Q34, K2Q38, K2Q42 (A + B) | currently has, as above |
| cerebral_palsy_ever, down_syndrome_ever | K2Q61A, DOWNSYN | ever told; the "currently" follow-ups exist only 2016-2020 (K2Q61B) and 2016-2017 (DOWNSYN_CURR) so ever-told is used for every year |
| hearing_problems, vision_problems | K2Q43B, BLINDNESS | "Does this child have ... deafness or problems with hearing / blindness or problems with seeing, even when wearing glasses" (present tense) |
| cshcn_insured, cshcn_personal_doctor, cshcn_usual_sick_care | CURRCOV, K4Q04_R, K4Q01 among SC_CSHCN = 1 | currently insured; has a personal doctor or nurse (one or more); has a usual place for sick care. The two access items are COMPONENTS of the medical-home composite, not the composite (the composite needs the Title V code, not implemented) |
Question wording is stored in each id's `definition`. Wording changes between years are cosmetic (checked across the ten variable lists: "(fill with SC_NAME)" to "this child"; 2018 "the disability" for learning and intellectual disability B items; 2023 "these problems" for anxiety and behavior B items). Not staged: birth defects/heart (HEART_BORN only 2020+), asthma, diabetes (not requested), medical home composite, expanded CSHCN.

## Race / ethnicity
Survey constructed variables `SC_RACE_R` (1 White alone, 2 Black or African American alone, 3 American Indian or Alaska Native alone, 4 Asian alone, 5 Native Hawaiian and Other Pacific Islander alone, 7 Two or More Races) and `SC_HISPANIC_R` (1 Hispanic or Latino Origin, 2 Not Hispanic or Latino Origin). Groups: hispanic = SC_HISPANIC_R 1 (any race); white, black, asian, aian, nhpi, multiracial = that SC_RACE_R category AND SC_HISPANIC_R 2. Mutually exclusive, sum to all children. No "other" group exists (ledger: not publicly published). Values are partly imputed by the Census Bureau (SC_RACE_R_IF); used as published. `race_basis` = `nonhispanic_all`.

## Estimation
- Weight FWC (pooled: FWC divided by the number of pooled years, NCHS guide; proportions are unaffected, counts become average annual). Percent = 100 x sum(w d u y) / sum(w d u) with d = group, u = item universe, y = has attribute. `numerator`/`denominator` are the weighted child counts, so value = 100 x numerator / denominator.
- Variance: Taylor-series linearization of the ratio. Strata = STRATUM (Nebraska only; strata are nested in states so the state variance does not depend on other states; STRATUM 2A recoded 2 so 2016 can be pooled, as the NCHS guide directs), PSU = HHID (one child per household in the Nebraska files: PSUs = children). Domains are subpopulation estimates inside the full Nebraska design of that year or pool. Single-PSU strata contribute zero (Stata `singleunit(certainty)`, the NCHS guide): none occurred in any published cell (Nebraska has hundreds of PSUs in each stratum).
- `se` (percentage points), `moe` = 1.645 x se (`moe_level` 0.9), `ci_low`/`ci_high` 95% Korn-Graubard interval (Clopper-Pearson with effective sample size n_eff = p(1-p)/var x (t_{n-1}/t_{df})^2, df = PSUs - strata, capped at the unweighted denominator; same as `survey::svyciprop(method="beta")` and NCHS Series 2 No. 175). `effective_n` carried.
- Suppression (reliability-standard.md section 3): unweighted denominator below 30 -> value null, `suppression_reason` `low_n`; no sampled child with the attribute -> value null, `zero_cases_in_sample` (a zero would read as certainty; same rule as the ACS PUMS file); `sample_n` and `sample_num` always carried. `low_reliability: true` + `reliability_reason` when NCHS Series 2 No. 175 fails (effective n below 30, CI width of 30 points or more, or relative CI width above 130 percent at a width of 5 points or more) or fewer than 10 sampled cases (project rule shared with the PUMS file). `reliability` is the usual high / medium / low tier from the CV.

## Verification (see the report)
Independent R implementation (base R: own measure recoding, ratio-linearization variance, delete-one-PSU jackknife, qbeta/qt Korn-Graubard) recomputed all 2,128 cells; agreement 100 percent (value within 0.01, CI within 0.1 point, suppression status, sample_n, sample_num, weighted counts). Spot checks: NE ADHD current ages 3-17, 2024 = 8.74 vs KFF 8.7; NE CSHCN screener 2022 = 18.75 vs Nebraska Title V 18.7; national 2022 ADHD 3-17 = 10.45 vs CDC 10.5. The `survey` R package is not installed (not downloaded), so the R code is hand-written; jackknife SE is wider than Taylor SE in cells with few cases (documented in the report).

## Added in the 2026-12-24 follow-up
- Newest vintage: 2025 (page revised 2026-09-29) is the latest topical file; no 2026 release (`nsch2026.html` is 404). All ten files 2016-2025 are staged.
- Expanded CSHCN (`cshcn_expanded`): coded exactly as the HRSA Title V Stata code `Title _V_Code_Stata_2016-2025.do` (cached in `title_v\`): SC_CSHCN = 1, or at least one of 12 functional difficulties (BREATHING, SWALLOWING, STOMACH, PHYSICALPAIN, HANDS, COORDINATION, MEMORYCOND, WALKSTAIRS, DRESSING, ERRANDALONE, K2Q43B, BLINDNESS) AND at least one of the current/lifelong conditions (22 in 2016-2021, 23 in 2022, 22 in 2023-2025; the union list handles it because a variable absent in a year is missing). Separate id and label ("expanded definition"); it is the definition behind the HRSA, KFF and America's Health Rankings CSHCN headlines.
- Ages 3 to 17 variants (`asd_current_3_17`, `adhd_current_3_17`, `anxiety_current_3_17`, `depression_current_3_17`, `behavior_conduct_current_3_17`): same items, domain restricted to SC_AGE_YEARS >= 3 inside the full Nebraska design; comparable with HRSA/CDC/KFF headlines. The all-ages ids stay as they were.
- Series coverage (first year, last year, missing years and why) is in the manifest `series_coverage` and in the ledger notes of the single-year rows.
- Pre-2016 (2011/12 NSCH, 2007 NSCH): NOT acquired. The public-use files are published only on `ftp.cdc.gov/pub/Health_Statistics/NCHS/slaits/nsch_2011_2012/03_Dataset/` and `.../slaits/nsch07/3_Dataset` (robots.txt of ftp.cdc.gov is `Disallow: /` for everyone; www.cdc.gov robots.txt answers 403) and via `childhealthdata.org/dataset/download` (HTTP 403; its robots.txt disallows AI crawlers). They were not fetched or bypassed. Manual route: the user downloads `nsch_2011_2012_puf.zip` (about 10 MB) and the 2007 file from the CDC NCHS NSCH page (https://www.cdc.gov/nchs/slaits/nsch.htm, archived at https://archive.cdc.gov/www_cdc_gov/nchs/slaits/nsch.htm, which robots.txt allows) into `source-cache\nsch\2011\` and `\2007\`. The 2011/12 and 2007 surveys used a different (telephone) design, a different CSHCN screener scoring and different ASD/ADHD wording; they must be staged as separate ids with their own definition and race basis (Hispanic and race coding differ), never combined with 2016+ ids. Ledger rows: status `restricted`.

## What NSCH does not publish
No county, place, ZIP or tract in the public-use files (state only). No "other race" group. No state-specific variance strata beyond STRATUM/HHID. CP and Down syndrome only as ever-told in the pooled series. Expanded CSHCN and the medical-home composite need the HRSA Title V SAS/Stata code (`Title _V_Code_*.zip` on the datasets page), not implemented here.
