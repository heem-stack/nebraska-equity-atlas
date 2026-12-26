# topic-disability-dd: disability and developmental-disability data pulls

Owner: session `topic-disability-dd`. Stages rows under `public/data/geo_indicators_disability_*.json` and provenance under `scripts/data-pull/manifests/disability_*.json` /
`disability_*_indicator_metadata.json`. Nothing here edits the registry, shards, fixes or any lib/component file: `stat-datawriter` integrates (see
`fix-reports/integration-runbook.md`). Keys (`CENSUS_API_KEY`) are read in-process by `health_social_infra/_common.py`; they are never printed, cached or written.
All requests are at most 4 per second; raw key-free responses are cached in `scripts/data-pull/.cache/disability/` (git-ignored).

| Part | Script | Source | Geography | Years | Race | Output file(s) |
|---|---|---|---|---|---|---|
| ACS tables | `acs_pull.py` (+ `acs_specs.py`) | Census API ACS 5-year B18102-B18107, B18135, B18140, C18108, C18120, C18121, C18130, C18131 | state, 93 counties, places, ZCTAs, tracts | state/county 2015-2024; place, ZCTA, tract 2019 and 2024 | all persons (the tables have no race iteration) | `geo_indicators_disability_acs_*.json`, `..._acs_suppressed_*.json` |
| ACS PUMS race split | `pums_pull.py` | Census API ACS 5-year PUMS | state, Douglas, Lancaster, Sarpy (their PUMAs nest exactly in the county) | 2019 and 2024 | White (NH), Black, Hispanic, Asian, AIAN, NHPI, Two+, Other | `geo_indicators_disability_pums_state_county_race_2019_2024.json` |
| CDC DHDS | `dhds_pull.py` | data.cdc.gov k62p-6esq (BRFSS) | state | 2016-2022 | White, Black, Hispanic, Asian, AIAN, NHPI, Other (all non-Hispanic except Hispanic) | `geo_indicators_disability_dhds_prevalence.json`, `..._dhds_health.json` |
| CDC PLACES | `pull_places_disability.py` | data.cdc.gov 2023-2025 releases | county, place, tract, ZCTA | 2021-2023 | all | `..._places_crude_2021_2022.json` (extends existing ids), `..._places_ageadj_2021_2023.json` |
| CDC VEHSS | `vehss_pull.py` | data.cdc.gov qeru-k2y2 (modeled) | state, 93 counties | 2024 | White, Black, Hispanic, Other, all | `geo_indicators_disability_vehss_state_county_2024.json` |
| IDEA Part B/C | `idea/` | OSEP IDEA Section 618 files | see `idea/README.md` | | | `geo_indicators_disability_idea_*.json` |
| SSA / Medicare / HUD | `benefits/` | SSA statcomps, data.cms.gov, HUD | see `benefits/README.md` | | | `geo_indicators_disability_benefits_*.json` |
| Medicaid HCBS / Nebraska DD | `hcbs_dd/` | data.medicaid.gov, Nebraska DHHS | see `hcbs_dd/README.md` | | | `geo_indicators_disability_hcbs_dd_*.json` |
| NSCH child disability | `nsch/` | Census NSCH public-use microdata | state | 2016-2023 | child race | `geo_indicators_disability_nsch_*.json` |

## Re-run
```
python -I scripts/data-pull/disability/acs_pull.py          # ~25 min cold (cached afterwards)
python -I scripts/data-pull/disability/pums_pull.py         # ~5 min cold
python -I scripts/data-pull/disability/dhds_pull.py
python -I scripts/data-pull/disability/pull_places_disability.py
python -I scripts/data-pull/disability/vehss_pull.py
python -I scripts/data-pull/disability/build_manifest.py    # manifests + registry collision check for the Census-sourced ids
python -I scripts/data-pull/disability/build_ledger.py      # coverage ledger + shard-cost report
```
Independent verification (different code path, own cache under `C:\Users\meeha\gate-scratch\stat-verify\topic-disability-dd\`):
`verify_acs.py` (explicit variable numbers + `group()` fetch; also checks the sibling B18101 race rows), `verify_pums.py` (pure Python, server-side race predicates,
every row recomputed; plus mask validation against the published B18101A-I), `verify_dhds.py` (CSV re-download keyed by source id columns, every row), `verify_cdc_modeled.py`
(PLACES + VEHSS CSV re-download, every row, plus the existing provider PLACES rows). Results: `verify_*_result.json`.

## Rules that the staged data follows
* Suppressed or unreliable cells are rows with `value: null` and a `suppression_reason`, never 0. ACS: universe under 100 persons is suppressed (`low_n`), universe 0 is
  `zero_population`, a missing API estimate is `api_no_estimate`. PUMS: fewer than 100 sampled persons is `low_n`; no sampled case is `zero_cases_in_sample` (a replicate-weight SE of an
  all-zero numerator would read as certainty). DHDS: source suppression (standard error 30% or more of the estimate, or fewer than 50 respondents) is kept as `source_suppressed`.
* Margins of error: ACS `moe` is the 90% margin from the Census formulas (proportion formula, ratio formula when the radicand is negative; sums by root-sum-of-squares).
  PUMS `moe` is 1.645 times the successive-difference-replication SE from the 80 replicate weights. DHDS and PLACES carry `ci_low`/`ci_high` (95%) and `moe_level` 0.95.
  Rows carry `numerator`/`denominator` (ACS, PUMS) or `sample_n`/`sample_num` so the reliability standard can classify them; modeled series (PLACES, VEHSS) carry `modeled: true`.
* Race basis is recorded per id in the metadata: PUMS rows use the ACS race-iteration basis (White = non-Hispanic White alone; Black, Asian, AIAN, NHPI, Other, Two+ = race alone any origin;
  Hispanic = any race); DHDS and VEHSS race groups are non-Hispanic except Hispanic. Overlapping groups are never summed.
* One indicator across years (year chips); labels are readable in full and unique across the registry (`build_manifest.py` checks them against `indicator_registry.json`).
* Place ids are `City:<Name>` via `geo_place_bridge.json`; tract rows carry `tract_boundaries` (2010 for 2019, 2020 for 2024).
