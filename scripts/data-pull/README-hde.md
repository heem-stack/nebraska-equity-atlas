# Housing + demographics + education gap-fill pulls

Sources: Census ACS 5-year detailed tables (race iterations A-I), Decennial PL 94-171 (2010, 2020), PEP charv (vintage 2025), HUD QCT (ArcGIS REST).
Key: CENSUS_API_KEY from env or .env.local only (never logged/written). Raw responses cached under scripts/data-pull/.cache/ (git-ignored).

Run (idempotent; re-runs hit the cache):
  node scripts/data-pull/housing/b25003.mjs [state,county,place,zcta,tract] [year,year]   # one script per ACS table (see _shared-hde/catalog.mjs)
  node scripts/data-pull/demographics/dec_pl.mjs ; node scripts/data-pull/demographics/pep_charv.mjs ; node scripts/data-pull/housing/hud_qct.mjs
  node scripts/data-pull/build-hde-outputs.mjs        # assembles public/data/geo_indicators_<domain>_<source>_<vintage>.json + manifests/housing_demographics_education.json
  node scripts/data-pull/build-place-id-map.mjs       # place FIPS -> City:<name> / crosswalk id sidecar
  node scripts/data-pull/validate-hde.mjs             # 6 gates -> reports/hde-validation.json

ACS race iteration letters: A White alone | B Black | C AIAN | D Asian | E NHPI | F Some other race | G Two+ | H White alone NH | I Hispanic.
Tables owned by the health session (not pulled here): B11001, B28009, B18101, B25044, B25047, B10051.

## Round 2 (2026-12-20): 100% source-level coverage

Goal: every cell the SOURCE publishes is carried, for every race group, geography level and vintage the site carries.

Pull scripts (all idempotent; raw responses cached under git-ignored `.cache/`, every API call logged to `.cache/pull-log.jsonl` - endpoint without key, status, rows, cache hit, latency):

| script | source | geographies / years |
|---|---|---|
| `housing/b25*.mjs`, `demographics/*.mjs`, `education/*.mjs` | ACS 5-year detailed tables (28 tables, incl. new B25008, C15010) | state, county 2009-2024; place 2014-2024; ZCTA 2015-2024; tract 2010-2024 |
| same scripts with `ACS_SURVEY=acs1` | ACS 1-year detailed tables, ids `acs1_*` | state, county, place (>=65k), 2014-2019 + 2021-2025 |
| `housing/spp_s0201.mjs` | ACS 1-year Selected Population Profile S0201 (race-split median rent, rent burden 2014-2022, graduate degree...), ids `acs1spp_*` | state + counties the Census profiles, 2014-2019 + 2021-2025 |
| `housing/dhc_tenure.mjs` | 2020 Decennial DHC tables H4, H4H-H4O (tenure by race of householder), ids `dec_dhc2020_*` | state, county, place, tract, ZCTA |
| `housing/hmda.mjs` | CFPB/FFIEC HMDA Data Browser API (no key), ids `hmda_*` | state + 93 counties, 2018-2025 |

Flagged-suppressed cells are kept at EVERY level (value null, suppression_reason, MOE + denominator retained). Zero-population / no-estimate cells are explicit rows only for ZCTAs (every current ZCTA x race x indicator x vintage); for the other levels they are recorded in the coverage matrix.

`node scripts/data-pull/build-hde-outputs.mjs` assembles the outputs (idempotent, 20 MiB size guard, `_pN` splits) and `node scripts/data-pull/build-coverage-matrix.mjs` writes `reports/hde-coverage-matrix.{json,md}` (denominator = the Census API's own geography lists per table-vintage; MISSING must be 0). `validate-hde.mjs` gates 1-7 incl. 6b (independent second-call spot checks for acs1 / SPP / DHC / HMDA).

Source-level gaps (proof in `reports/hde-source-gap-proof.json`): ACS 5-year 2025 not published; no 2020 ACS 1-year; no ZCTA/tract in 1-year; no race-iterated table for B25064/B25070/B25034/B25024/B25071/B25002/B15003/B14003/B14005/B28005; SPP does not tabulate AIAN/Asian/NHPI alone in Nebraska; HMDA has no "other race" group; HUD CHAS/FMR need a free HUD USER API token (huduser.gov returns a bot-challenge to non-browser clients).
