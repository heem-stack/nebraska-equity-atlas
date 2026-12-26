# census-verify

Independent verification of every Census-derived statistic the Nebraska Equity Atlas serves, against the live Census API (api.census.gov).
Read-only: it never writes `public/data`, `fixes.json` or any pipeline file. Reports go to the shared `fix-reports` folder; raw key-free API responses are cached under
`C:\Users\meeha\gate-scratch\stat-verify\stat-census\cache` (override with `CENSUS_VERIFY_SCRATCH`).

## Key handling
`CENSUS_API_KEY` is read in-process from the environment or `.env.local`. It is never printed, never in a cache file name or body, and redacted from every error.
Requests are serialised at about 3.7/s (4/s ceiling; `CENSUS_VERIFY_GAP_MS` raises the gap). Run ONE harness process at a time.

## Run
```powershell
bash scripts/audits/census-verify/run-all.sh                 # everything (cached reruns are cheap); years default 2010,2014,2019,2024
bash scripts/audits/census-verify/run-all.sh 2012,2016,2021,2022,2023 2012,2016,2021,2022,2023   # more vintages (acs5, acs1)
node scripts/audits/census-verify/run.mjs --phase=acs-state-county --families=hde,hsi,civic,econ --levels=state,county --years=2024 --extract-tag=v2 --no-extract
node scripts/audits/census-verify/report.mjs                  # merge every phase -> fix-reports\stat-census-*.csv/json
```

## Pieces
| file | what it does |
| --- | --- |
| `lib/census-client.mjs` | rate-limited, cached, key-redacting Census client |
| `lib/specs.mjs` | the pipeline's declared provenance (table, race mode, numerator/denominator lines) for hde, hsi, civic, econ (+ ACS 1-year twins) |
| `lib/eval.mjs` | independent ACS arithmetic (rates, medians, ratios, Census proportion MOE, sentinel cleaning) |
| `lib/classify.mjs` | pure root-cause classification (jest fixtures in `__tests__/census-verify-classify.test.ts`) |
| `lib/served.mjs` | extracts what the site SERVES from `public/data/geo_shards`; ALL shard reads go through `readShard`/`shardIds` (core + parts via `data-pull/wiring/lib/state-parts.mjs readGeoShardRows`), so split county/place/state shards are never read half (test `__tests__/census-verify-shard-parts.test.ts`) |
| `run.mjs` | ACS 5-year / 1-year compare: state, county, place, ZCTA, tract; all races; aggregation (sum A..G vs base table) check |
| `other.mjs` | Decennial PL 94-171, PEP, SAHIE, SAIPE |
| `home-stats.mjs` | home page headline numbers and the ratios derived from them |
| `curated-xcheck.mjs` | typed values in `canonical_extended.json` and `analyze_tools_data.json` |
| `subject-xcheck.mjs` | independent semantic check of the declared lines against Census-published S/DP percents |
| `geo-check.mjs` | place bridge / class / twin names, tract and ZCTA existence |
| `raw-vs-shard.mjs` | layer check: shard value equals its raw source file value |
| `range-scan.mjs` | unit / scale / sentinel scan over all 14.3M served values |
| `inventory.mjs`, `series-coverage.mjs`, `report.mjs` | provenance inventory, per-series verified/unverified table, ledger CSV and summary |

Root causes: unit_scale, sentinel leak, value without a source, vintage off by one, wrong race code, White alone vs non-Hispanic, wrong universe, aggregation,
suppression policy, dropped valid value, duplicate/merge conflict, geography id mismatch, top/bottom coding, unexplained (stale cache / typed value).

## Efficiency (machine protocol)
* Every phase script runs each command through `with-lock.sh` (machine-wide `heavy.lock`); default heap 3072 MB (`HEAP_MB`).
* Shared response cache: `C:\Users\meeha\gate-scratch\source-cache\census-api\<year>\<sha1>.json` (key-free URL), `CENSUS_VERIFY_CACHE` to override.
* Incremental: `extract()` re-reads only changed shards (manifest in the extract dir); `run.mjs --changed-only` (after `markGreen`) and `--resume` (skip finished level-year items).
* `perf.json` per phase and `stat-census-perf.csv` (peak RSS, seconds, API live/cached) with a regression budget.
