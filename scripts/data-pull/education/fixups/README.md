# Education audit fix-ups (topic-education findings 1-5)

Post-processing of the STAGED education files after the family generators ran. Both scripts are idempotent; run them after a generator rebuild.

| Script | Touches | What |
|---|---|---|
| `apply_audit_fixes.mjs` | staged row files (`public/data/geo_indicators_education_<family>*`, `public/data/education_entities/*`), only untracked files; layout and line endings preserved, atomic write, takes `fix-reports/heavy.lock` | fix 2 low-n suppression, fix 3 `measure` column in entity files, fix 4 `rate` -> `ratio` rows, fix 5 exposure numerator in student-equivalents |
| `apply_audit_fixes_py.py` | the staged files whose floats are Python-style (`70147.0`) and cannot be reproduced byte for byte by JavaScript (28 of the 47 changed files); same rules, same lock, same backup | same four row fixes |
| `verify_fixups.mjs` | read-only | population checks P1-P5 and a seeded sample (seed 20261224) of original vs fixed rows, against the backups |
| `apply_metadata_fixes.mjs` | `scripts/data-pull/manifests/education_{ccd,crdc,assess,naep}*` | fix 4 unit, fix 5 definition + `numerator_basis`, fix 2 reliability_note sentence, fix 3 `entity_file_key` in the assess and naep manifests, CRDC 2012/2014/2016 lower-bound sentences |

All default to a dry run; pass `--apply` to write. Run order after a generator rebuild: `apply_audit_fixes.mjs --apply`, then `apply_audit_fixes_py.py --apply`, then `apply_metadata_fixes.mjs --apply`, then `verify_fixups.mjs`. The scripts refuse to write when an invariant fails (duplicate keys left, exposure numerators not reproducing, a file layout they cannot reproduce).

## Rules

* **Finding 1 (labels).** The staged labels for `nea_edu_crdc_personnel_spending_all_funds_usd` and `nea_edu_crdc_nonpersonnel_spending_all_funds_usd` are "... (salaries, all funds including federal) - count" and "... (all funds including federal) - count"; they differ from the state-and-local labels and from every registry label (798 staged ids, 0 internal duplicates, 0 registry clashes, re-checked by label-lowercase comparison).
* **Finding 2.** A percent row (`percent_0_100` or `percent`) with a numeric denominator under 100 and a numeric value becomes `suppressed: true`, `suppression_reason: "low_n"`, `value: null`; the old value is kept in `raw_value_suppressed`, the EDFacts range in `raw_range_low` / `raw_range_high`; `se`, `moe` are nulled; `quality_flag` is prefixed `suppressed_low_n`. Same shape as the CRDC rows. Numerators and denominators stay.
* **Finding 3.** Entity files carry `measure`: `grade=<code>` (EDFacts `grade_edfacts`, 99 = all grades; NDE `grade`), `student_group=<code>[;sample=<code>]` (NAEP). Key: `indicator_id + geography_id + geography_level + race_group + year + period + measure`. Documented as `entity_file_key` in `education_assess.json` and `education_naep.json`.
* **Finding 4.** `nea_edu_ccd_student_teacher_ratio` and `nea_edu_ccd_lea_students_per_counselor` use unit `ratio` (students per staff member), kind `ratio`. The generator (`ccd/ids.mjs`) was patched too.
* **Finding 5.** `nea_edu_crdc_teachers_certified_exposure_pct` and `nea_edu_crdc_teachers_inexperienced_exposure_pct`: numerator is the student-equivalent sum (sum over schools of students x teacher share as a fraction), so 100 x numerator / denominator reproduces the value; `poolable: false`. The generator (`crdc/crdc_catalog.py`) was patched too. The 85 Scorecard default-rate rows (published rate rounded to an integer) and 3 EDFacts rows whose source perturbation pushes a count above its denominator are accepted and logged in the register, not changed.
* **CRDC lower bounds.** For the 79 count ids and 68 share ids that carry race detail in 2012, 2014 or 2016 the definition states that race counts are lower bounds and race shares are approximate (small-cell reserve codes drop the school).

## Reliability precision asks (2026-12-24)

- `add_ccd_share_numerators.py [--apply]`: adds the exact `numerator` (sibling `ccd_enrollment_students` value) to 80,128 `ccd_enrollment_share` rows in the three tracked files `geo_indicators_education_ccd_enrollment_{statecounty,place_p1,zcta_p1}.json`. Checks 100 x numerator / denominator against the value on every row; layout preserved; backups in the fix-up backup folder.
- `apply_precision_notes.py [--apply]`: EDFacts count ids (9) get a precision sentence in the definition and `precision_published: false` in `education_assess_indicator_metadata.json`.
- CRDC percent rows in `public/data` already carry `numerator` and `denominator` on every row that has a value; the only rows without them are `api_no_estimate` gaps. The reliability gap is the v1 shard build dropping them (needs `carryNumDen`).

## Strict-gate owner items (2026-12-24, from stat-datawriter)

- **`all` below a race row (items 1 and 2).** Cause: in `crdc_catalog.py` `make_fn` the `all` cell of a school was set only when all seven race cells were reported (or the CRDC `TOT_` column existed). 2017-18 chronic absenteeism has no `TOT_` column and only 4 of 1,055 schools report all seven race cells (a race with no students is a reserve code), so state `all` was 2,156 of 5,009 against 21,791 for white. The same gap, in a handful of schools, produced the single-cell cases (dual_enrolled zcta 68131 2021, algebra1_g9_12 zcta 68137 2021, oos_days_missed county 2021). Fix: with no total column, `all` pools the race cells the school does report (race and expo kinds), so `all` covers exactly the cells that feed the race rows and is never below one of them. Checked per school on every race-kind spec: 2018 and 2021 have 0 schools with a missing or low `all`.
- **Share twins (item 3).** `teachers_certified_share_count` and `teachers_inexperienced_share_count` were the numerator published as a second id (value-identical to `teachers_certified_fte_count`; the inexperienced twin equals first-year plus second-year FTE). The two specs now set `has_cnt=False`; the `*_share_pct` ids carry numerator and denominator. `apply_crdc_all_row_meta.py [--apply]` retires the two ids from `education_crdc_indicator_metadata.json` and rewords the `race_basis` sentence about the `all` row.
- **`crdc_allrace.json` (item 5).** Already decided on 2026-12-20: retired in `scripts/data-pull/manifests/legacy_file_decisions.json` (175 state rows, 25 legacy `education.*` ids, 100% redundant with `geo_indicators_education_allrace_v2.json`, unwired in `results-client.tsx`). No metadata is added; the file stays on disk, untouched.
- Re-run order after a CRDC rebuild: `build_crdc.py`, `apply_audit_fixes.mjs --apply`, `apply_audit_fixes_py.py --apply`, `apply_crdc_all_row_meta.py --apply` (metadata is edited in place, not regenerated), then the intake split of suppressed rows into the `_suppressed` companions.

## Seeded re-verify review (2026-12-24, after the `all` rebuild)

`verify_crdc.py` (seed 20261224, Urban Institute CRDC re-publication, different code path) first left 572 of 2,211 sampled cells UNEXPLAINED. Two defects of the verifier, not of the data, accounted for 236 of them:
- school identity: Urban maps a CRDC placeholder id (for example 317718099998) onto the same NCES id as the real school (317718001631); the verifier keyed by `ncessch` and let one row overwrite the other. It now keys by `crdc_id`.
- measure-years Urban does not publish (no positive value anywhere: algebra2 2018, calculus 2018, ap_computer_science 2014-2018, offense_rape 2016, and a few others) are skipped and listed in the report as `urban_not_published` instead of being compared with a zero.

Re-run: 2,202 cells, numerators exact in 2,178 (98.9%), 336 UNEXPLAINED. `classify_unexplained.py` decomposes each of those school by school (schools the build counts and Urban does not, the reverse, and schools both count with different numbers) and names a reason for every school; a cell is `real` only if a school is left without a reason. Result: 336 cells, 0 real, 333 reconcile to within 1 unit and the other 3 are the whole-dollar rounding below.

| Class | Cells | What it is |
|---|---|---|
| UNIVERSE_HS | 280 | high-school universe: the build keeps a school when its CRDC grade flags show grades 9-12 (or it reports a positive count), Urban when the CCD highest grade offered is 9 or more. Numerators agree, denominators differ by the schools in one universe only. |
| SCHOOL_SET | 28 | schools only one publisher has (CRDC-only ids, schools missing from the CCD directory) |
| ENROLLMENT_DIFF | 12 | 2021-22 hb and oos: 12 school enrollments are 1 to 2 students lower in Urban's `enrollment_crdc` than in the CRDC file |
| ALL_POOLED | 8 | the `all` cell: Urban needs all 14 race x sex cells valid, the build pools the cells a school reports (see the all-row fix) |
| PLACEHOLDER_PLACEMENT | 4 | a school the CRDC lists under a placeholder id has no CCD record, so it is in the state and district rows but not in county, place or ZIP rows (0.07 to 1.6 percent of CRDC enrollment; now stated in every CRDC `reliability_note`) |
| SOURCE_ROUNDING | 4 | nonpersonnel spending: Urban publishes whole dollars, the CRDC file has cents (about 80 dollars in 1 billion) |

Real errors left: 0. Nothing in the generator needed to change for this review; the generator output was right and the check was wrong. Files: `crdc/verify_crdc.py`, `crdc/classify_unexplained.py`, reports in `gate-scratch/stat-verify/topic-education/crdc/` (`verify_report_crdcid.json`, `unexplained_classified4.json`).

## precision_basis on every education id (2026-12-24)

`scan_precision_columns.py` (read-only, run under heavy.lock) counts, per id, the valued rows that carry moe, se, numerator + denominator or a denominator only; `apply_precision_basis.py <scan.json> [--apply]` writes `precision_basis` into the seven `education_*_indicator_metadata.json` manifests (layout asserted, idempotent). Rule: keep an existing basis; model-based SAIPE ids -> modeled; se on 90 percent of valued rows -> se (NAEP, 204 ids); moe -> moe (ACS, 92 ids); a percent whose rows all carry numerator and denominator -> counts (193 ids); any other percent -> source_publishes_none (EDFacts ranges, Scorecard shares, NAEP design rates); counts, amounts, ratios and FTE -> exact_count (administrative records, 211 ids); Scorecard medians and averages -> source_publishes_none. Totals: moe 92, se 204, counts 193, exact_count 211, modeled 4, source_publishes_none 92 = 796. Per-id evidence: `gate-scratch/stat-verify/topic-education/precision-basis-education.json`. Manifests regenerated by `write_manifests.py` lose these edits, as with the other in-place metadata fixes above: re-run the fix-up scripts after a regeneration.


## NAEP legacy-series precision re-pull (group D of precision-repull-dispatch.md)

The four registered legacy series `education.naep_grade{4,8}_{math,reading}_race` (Nebraska, 2024, six race groups = 24 cells) carry no se. `naep/repull_legacy_se.mjs [--write]` re-pulls them LIVE (cache bypassed) from NAEP Data Service GetAdhocData.aspx with QCData=true (stdError, cellN, StatCV, isStatDisplayable, errorFlag; variables SDRACE and TOTAL, statistic MN:MN, jurisdiction NE) and stages `geo_indicators_education_legacy_naep_precision_state_2024.json` (24 rows, legacy ids and keys, value = the registered value, plus se, moe = 1.96 x se at level 0.95, denominator = cellN). The file is deliberately NOT named `geo_indicators_education_naep_*`, which the NAEP staged tests treat as the nea_edu_naep_* family.
- Reconciliation, every cell, report `gate-scratch/stat-verify/topic-education/naep/legacy_precision_reconcile.json`: re-pulled estimate against the registered legacy value (20 equal to 1e-9; the 4 "All students" cells are stored at 6 decimals and equal after rounding, flagged legacy_rounded_6dp, largest difference 2.5e-7) and against the staged nea_edu_naep_*_score value (all within the 4-decimal rounding, 4.7e-5). A cell that failed either check would get no staged row; none failed. Nothing is overwritten: the staged value is the registered one.
- The 12 NAEP response-rate and exclusion-rate ids (`nea_edu_naep_{math,reading}_g{4,8}_{response_rate,excl_swd,excl_ell}`) are `source_publishes_none`. Evidence: the 12 cached NCES TDW sample-design pages (2013-2024) hold only the rate columns, with no standard error, count or sample size (`.../naep/tdw_exclusion_page_evidence.json`); the Data Service has no such statistic, so QCData cannot supply one; their 72 staged rows carry no se, moe, numerator or denominator.
- Exception kept on purpose: `nea_edu_naep_writing_g8_pct_advanced` stays `source_publishes_none`. Its one valued row without se is a national comparator cell NAEP flags "SE not applicable" (errorFlag 770); row se wins on the other 7, and a basis of `se` would call that one source gap a declared_precision_missing fault.
- Tests: `__tests__/education-audit-fixups.test.ts` (the 12 ids, the 24-cell companion file, manifest entry).
