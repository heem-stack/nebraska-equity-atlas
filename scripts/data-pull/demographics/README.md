# Population demographics pipeline (topic-demographics)

Stages population-demographic series for the `demographics` domain. Nothing here edits `indicator_registry.json`, `fixes.json`, shards or any other session's files;
`stat-datawriter` integrates the staged files (see `fix-reports/integration-runbook.md`).

## Sources (all public, no restricted data)
| piece | source | endpoint |
|---|---|---|
| ACS 5-year detailed tables, 2009-2024 vintages | U.S. Census Bureau ACS (public domain) | `api.census.gov/data/<year>/acs/acs5?get=NAME,group(<TABLE>)` |
| ACS 1-year, 2010-2025 (no 2020 release) | same | `.../acs/acs1` |
| 2010 SF1 and 2020 DHC | Decennial Census | `.../2010/dec/sf1`, `.../2020/dec/dhc` |
| PEP vintage 2019 (2010-2019) | Population Estimates Program | `.../2019/pep/charagegroups`, `/population`, `/components` |
| PEP components 2020-2025 | published county totals file | `www2.census.gov/programs-surveys/popest/datasets/2020-2025/counties/totals/co-est2025-alldata.csv` |
| Tribal areas | ACS / DHC AIANNH geography | `pull_tribal.mjs` (CSV only) |

Terms: Census Bureau data are public domain; the API key is read in-process from `.env.local` (`CENSUS_API_KEY`) and is never logged, cached, or written. Requests <= 4/s with backoff.

## How a series is defined
`specs/acs_specs.mjs`: each measure names its table lines by **normalized label path** (for example `Total!!Family households!!Married-couple family`), resolved to variable numbers
per vintage from the group metadata (`lib/labels.mjs`). A path that does not exist in a vintage (table redesigned) makes that vintage "not published" in the ledger; it is never mapped by number.
Alternative wordings across vintages are listed as arrays (`no wife present` / `no spouse present`).

* Iterated tables (race letters B-I, plus the all-race base table; `iter: true`): White = iteration **H** (White alone, **not Hispanic**), Hispanic = **I** (any race), Black/AIAN/Asian/NHPI/Other/Mixed = **B-G** (race alone, any ethnicity). Iteration A (White alone incl. Hispanic) is never served. 'All' = base-table value when the same label paths exist there, else the sum of A-G.
* All-race tables (`iter: false`) have only the 'All' row, except B03002 (non-Hispanic partition) and B02008-B02013 (alone or in combination; groups overlap), which carry their own race groups and race basis.
* Arithmetic: ACS Handbook ch. 8 (root-sum-of-squares MOE; only the largest zero-estimate MOE is added when several estimates are 0; proportion MOE with the ratio-formula fallback; ratio formula for dependency ratios). A controlled estimate that has no published MOE yields `moe: null`, not 0.
* Suppression: rates/ratios with denominator < 100 -> `value: null, suppressed: true, suppression_reason: "low_n"`; medians with CV > 40% -> `high_moe`; coded medians -> `top_coded`/`bottom_coded`. Rates with CV > 40% keep the value with `low_reliability: true`. Cells whose denominator is 0 (the group has no residents) are not emitted; they are counted in the ledger (`n_zero_denominator_cells`).
* Rows carry `moe`, `numerator`, `denominator`, `source` (`ACS5-<year>`), `tract_boundaries` (tracts), `place_fips`.

## Commands
```
node scripts/data-pull/demographics/pull_acs.mjs --survey acs5 --geo state,county --years 2024,2023   # (default: every level and vintage, newest first)
bash scripts/data-pull/demographics/run_acs5_all.sh                                                     # the whole ACS 5-year plan
node scripts/data-pull/demographics/pull_census.mjs                                                     # 2010 SF1 + 2020 DHC (state, county, place, tract, ZCTA)
node scripts/data-pull/demographics/pull_pep.mjs                                                        # PEP 2010-2019 + components 2011-2025
node scripts/data-pull/demographics/build_outputs.mjs                                                   # -> public/data/geo_indicators_demographics_{acs5detail,acs1detail,census_2010_2020,pep_detail}_*.json + manifests
node scripts/data-pull/demographics/verify_acs.mjs --survey acs5 --n 400 --out <report.json>            # independent re-pull of a seeded sample
node scripts/data-pull/demographics/build_ledger.mjs <coverage-ledger-demographics.csv>
```
Raw responses: `scripts/data-pull/.cache/demographics/` (git-ignored; key-free). Probes used to design the specs are in `probe/`.

## Intake gate (before handing to stat-datawriter)
```
node scripts/data-quality/validate.mjs --file <staged file>      node scripts/data-pull/wiring/lint-new-file.mjs <staged file>      node scripts/data-quality/sanity-scan.mjs --only=demographics
```

## Later additions (same spec rules)

* `acs5_c16001_*` (language spoken at home, 12 language groups plus limited English, 2016 onward). The Census Bureau withholds B16001 below the state level from 2016, so C16001 carries the sub-state series; B16001 (`acs5_b16001_*`) covers 2009-2015.
* `acs5_b05005_*` (foreign born by year of entry): entry buckets are vintage-relative, so only the vintages that publish the labels in `specs/acs_specs.mjs` resolve.
* `pull_acs.mjs --only <id regex>` writes `partial_<survey>_<geo>_<year>.json` caches (it never overwrites a complete cache); `merge_partial.mjs` folds them into the complete caches.
* `build_outputs.mjs --tiers "state:*,county:*,place:2024,tract:2024,zcta:2024"` limits which cached ACS 5-year geography/year files are staged; take `heavy.lock` first (about 10 minutes).
* White alone-or-in-combination (B02008, P6) and White alone any-origin (P3) are never published under the `white` slug (it means non-Hispanic White site-wide); `ANY_ORIGIN_WHITE` in `build_outputs.mjs` and `verify_acs.mjs` enforces it.
