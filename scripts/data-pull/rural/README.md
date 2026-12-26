# Rural data pipeline (topic-rural-data)

Owner: topic-rural-data. Phase 1, tranche B: probing and STAGING only; integration into the registry, shards, crosswalk and downloads catalog is done by stat-datawriter at the phase boundary. Nothing here is committed, pushed or deployed.

## What it produces

| Output | Written by | What |
|---|---|---|
| `public/data/geo_rural_classification.json` | `02_build_classification.py` | Rural/urban codes and flags for all 93 counties, 622 places, 611 ZCTAs, 553 tracts (+158 pre-2020 tracts: parent county only) and the named **pools** (17 pooled areas with member lists) |
| `public/data/geo_indicators_rural_pooled_acs5.json` | `05-build-pooled-series.mjs` | ACS 5-year pooled series by race (end years 2014, 2019, 2024; tract pools 2024) |
| `public/data/geo_indicators_rural_pooled_dec2020.json` | `05-build-pooled-series.mjs` | 2020 Census exact pooled counts by race |
| `scripts/data-pull/manifests/rural.json`, `rural_indicator_metadata.json` | `08-write-manifests.mjs` | Manifest and indicator metadata (pattern of health_cdc_brfss*.json) |
| `fix-reports/coverage-ledger-rural.csv` | `09-build-ledger.mjs` | Gap ledger: every rural county, small place (under 5,000) and non-metro ZCTA x race group |
| `scripts/data-pull/rural/reports/*.json` | verify and build scripts | Checks, verification agreement rates, build counts |

## Re-run (in order; every download is cached and key-free in `C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data`)

```powershell
node scripts/data-pull/rural/00-download-classifications.mjs     # USDA ERS RUCC 2023, UIC 2024, RUCA 2020 (tract, ZIP), FAR 2020 (tract, ZIP)
node scripts/data-pull/rural/01-download-census-base.mjs         # OMB CBSA list 1 (2023), 2020 Gazetteers, ZCTA relationship files, 2020 DHC P1/P2
node scripts/data-pull/rural/01b-download-place-county-parts.mjs # 2020 DHC place (or part) by county (the Census publishes no 2020 place-county file)
node scripts/data-pull/rural/01c-download-hpsa-rural-status.mjs  # HRSA open HPSA download: county Rural Status (Nebraska rows only kept)
python scripts/data-pull/rural/02_build_classification.py        # classification layer + pools + cross-checks (exit 1 on a failed hard check)
node scripts/data-pull/rural/04-verify-classification.mjs        # independent verification (fresh ERS and Census pulls, own CSV parser)
node scripts/data-pull/rural/05-build-pooled-series.mjs          # pooled ACS and decennial series; classification via lib/reliability.ts (esbuild bundle)
python scripts/data-pull/rural/06_verify_pooled.py               # independent verification (Python, hard-coded variable ids, own aggregation)
node scripts/data-pull/rural/07-build-test-fixtures.mjs          # __tests__/fixtures/rural-official.json
node scripts/data-pull/rural/08-write-manifests.mjs
node scripts/data-pull/wiring/lint-new-file.mjs geo_indicators_rural_pooled_acs5.json   # fails LEVEL until 'region' is a known level (see report)
node --max-old-space-size=6000 scripts/data-pull/rural/09-build-ledger.mjs
npx jest __tests__/rural-classification.test.ts __tests__/rural-pooled.test.ts
```

`02_build_classification.py --check` exits 1 if the file on disk differs from a fresh build.

## Sources, vintages, rules (details also in `geo_rural_classification.json` meta.sources / meta.definitions)

| Definition | Source and endpoint | Vintage | Notes |
|---|---|---|---|
| RUCC | USDA ERS `ers.usda.gov/media/5768/2023-rural-urban-continuum-codes.csv` | 2023 | county |
| UIC | USDA ERS `.../media/6182/2024-urban-influence-codes.csv` | 2024 (new 9-code scheme: 1 and 4 are metro) | county |
| RUCA | USDA ERS `.../media/5443` (tract), `.../media/5444` (ZIP) | 2020 | primary and secondary codes |
| FAR | USDA ERS `.../media/7070` (tract), `.../media/7072` (ZIP) | 2020 (released 2026-03-13) | levels 1-4, majority-population flag |
| Census urban/rural | Census API `2020/dec/dhc` table P2 (urban, rural population) | 2020 | exact counts: state, county, tract, place, ZCTA |
| OMB metro/micro/non-core | Census `list1_2023.xlsx` | July 2023 (Bulletin 23-01) | county |
| NCHS urban-rural scheme | **derived** from OMB 2023 + 2020 populations, cross-checked with RUCC | 2023 | official NCHS file not obtainable: cdc.gov answers automated clients with "Access Denied" (not worked around) |
| HRSA FORHP rural | **derived** (non-metro counties, RUCA 4-10 tracts in metro counties, large low-density RUCA 2-3 tracts) plus the observed county Rural Status from HRSA's open HPSA download (`data.hrsa.gov/DataDownload/DD_Files/BCD_HPSA_FCT_DET_PC.csv`, `01c-download-hpsa-rural-status.mjs`) | 2020 RUCA; HPSA file as of download | hrsa.gov web pages deny automated clients (the official eligible list is not downloadable); the HPSA file marks Cass, Howard, Merrick, Saunders and Washington Rural although OMB-metropolitan |
| Nebraska frontier | computed: 2020 population / 2020 Gazetteer land area <= 6 per square mile | 2020 | county flag (place, ZCTA, tract also carry their own density) |
| Size classes | 2020 population bands | 2020 | under_500 ... 250000_plus |

Terms: all are public federal statistical products (public domain / open data). No key is needed except CENSUS_API_KEY, read in-process from `.env.local`, never printed, logged or written (`lib/fetch.mjs` redacts `key=`).

## Pooled series: method

* A pool is a named member list (counties or 2020 tracts) fixed in `geo_rural_classification.json` before any outcome is read.
* Counts: sum of member estimates. MOE: square root of the sum of squared MOEs, with the Census zero-estimate rule (only the single largest MOE among zero estimates enters) and `-555555555` (controlled estimate) treated as MOE 0.
* Percents: sum numerator and denominator across members first, then divide (percentages are never averaged); MOE with the ACS proportion formula (ratio formula when the radicand is negative).
* All-race rows use the base table where it exists (B01001, B17001, B25003); otherwise the sum of the mutually exclusive groups A-G.
* Race basis: groups B-G are race alone or two or more races of any ethnicity; White (H) is non-Hispanic White alone; Hispanic (I) any race. Groups overlap Hispanic: they are never added together.
* Decennial rows are exact counts (P3 race alone, P5 Hispanic origin by race), subject to Census disclosure-avoidance noise.
* Every row is labelled `pooled: true`, `geography_level: "region"`, `geography_id: "rural_pool:<key>"`, and classified with `lib/reliability.ts` (fields reliability_status, reliability_reason, cv, ci95_low, ci95_high, effective_n).
* Tract pools exist for every ACS vintage from 2011 (2007-2011) on: vintages 2011-2019 are published on 2010 census tracts and use each pool's `members_2010` (2010 RUCA and 2010 Census urban/rural), vintages 2020-2024 are on 2020 tracts and use `members`; the right list is detected from the tract ids the API returns for each vintage and recorded in `pool_tract_vintage`. ACS 2006-2010 is on 2000 tracts: no tract pools (no 2000-tract classification built).

## Machine-efficiency protocol (fix-reports/machine-efficiency-protocol.md)

* Heavy jobs (`05-build-pooled-series.mjs`, `09-build-ledger.mjs`, `06_verify_pooled.py`) take the machine-wide `heavy.lock` (atomic mkdir, `lib/heavy.mjs`) and release it on exit; set `RURAL_NO_LOCK=1` only for the verifier when another heavy job is knowingly not running.
* `05` is incremental per ACS vintage: parts are cached in `<cache>/parts/acs_<year>.json` keyed by a hash of (builder, indicator definitions, `lib/reliability.ts`, pool definitions, the raw responses of that vintage); unchanged vintages are reused and unchanged output files are not rewritten (hash-skip, atomic temp-then-rename). Stage timings and peak RSS go to `reports/pooled-build.json`.
* Downloads go through `lib/fetch.mjs`: own cache, then the shared `C:/Users/meeha/gate-scratch/source-cache/<host>/<name>`, written atomically; no retry with a different User-Agent against 403/Access Denied.
* Tests: `npx jest __tests__/rural-classification __tests__/rural-pooled --maxWorkers=2` (the full suite only under the lock with `--maxWorkers=4`).
