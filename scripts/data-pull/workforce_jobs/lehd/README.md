# workforce_jobs / lehd: Census LEHD products for Nebraska (QWI, LODES8, J2J) staged back to 2010

Session `topic-workforce-jobs` (LEHD fork), 2026-12-24. Staging only: nothing is committed, registered, sharded or deployed; `stat-datawriter` integrates.
Keys: `CENSUS_API_KEY` from `.env.local`, read in-process by `common.py`, never printed, logged, cached or written (cache file name = hash of the URL without `key`; errors pass through `redact()`).

## Sources, vintage, terms
| Product | Endpoint | Vintage | Coverage staged |
|---|---|---|---|
| QWI race x ethnicity (`rh`), sex x age (`sa`), sex x education (`se`) | `api.census.gov/data/timeseries/qwi/{rh,sa,se}` (keyed) | release R2026Q4, data 1999Q1-2026Q1 | annual 2010-2025 (four quarters), state + 93 counties; 2026 Q1 as its own latest-quarter series |
| LODES8 RAC/WAC (+ segment files SA/SE/SI) | `lehd.ces.census.gov/data/lodes/LODES8/ne/` (public files) | data vintage 2026-10-14 (release format 8.5), NE 2002-2024 | 2010-2024: back-fill 2010-2014 of the existing ids; segment x race (state, county); composition (state, county, place) |
| J2J race x ethnicity | `lehd.ces.census.gov/data/j2j/latest_release/ne/j2j/` | R2026Q4, 2000Q2-2025Q4 | annual 2010-2025, state |
| PSEO | `lehd.ces.census.gov/data/pseo/latest_release` | R2026Q2 | Nebraska is not a partner state: nothing to load |
All are public-domain U.S. Census Bureau products (Title 13 confidentiality protection applied by the Bureau). Politeness: <= 2 requests/s; raw downloads go to the shared cache `C:\Users\meeha\gate-scratch\source-cache\lehd-{lodes8-ne,qwi-ne,j2j-ne}\` (temp then rename).

## Annualisation and suppression rules (qwi_build.py)
Annual value only when all four quarters are published (value present, status flag in 1, 6, 7, 9, 10, 12); mean for stocks, sum for flows, 100 x mean for turnover; mean counts rounded to whole workers (same as the existing series). A quarter flagged 5 (suppressed), -1/-2 (not available), or a null value gives a suppressed row with `suppression_reason` (`source_suppressed`, `source_not_available`, `incomplete_year`); the four status flags are carried in `source_flags` (for example `1115`). Flag 9/7/12 (value released but significantly distorted/fuzzed) is kept and marked `quality_flag: fuzzed`; flag 6/10 `derived`. A cell with no API record in any quarter is not enumerated (ledger counts it). 
**Ownership:** the API filter `ownercode=A05` is PRIVATE-sector ownership only (verified: A05 = the LEHD `op` CSV, A00 = `oslp` all ownership, larger). The existing qwi_* ids (and this slice's extensions of them) are private-sector; `qwi_avg_employment_all_ownership` / `qwi_avg_monthly_earnings_all_ownership` add A00 (private + government).
## Race basis
QWI/J2J: race alone (or two-or-more) among NON-Hispanic workers; Latino = any race (`race_basis: mixed`). LODES: race alone of ANY ethnicity; Latino any race (overlap; never add groups; `alone_any_origin`). Sources are not comparable with each other (QWI white = non-Hispanic white; LODES white = white alone).
## LODES geography
LODES8 tabulates every year on 2020 census blocks, so tract, ZCTA, place and county ids are 2020-vintage for 2010-2014 too. Counts carry synthetic-data noise infusion (flag `quality_flag: noise_infused`); there is no suppression and zero means no jobs.

## Run order (re-runnable; every step is idempotent and cached)
```
python -I scripts/data-pull/workforce_jobs/lehd/qwi_pull.py rh sa own ind      # network, <= 2 req/s, resumable (~9,000 calls)
python -I scripts/data-pull/workforce_jobs/lehd/lodes_download.py               # network, 1 file / 2 s (302 files)
python -I scripts/data-pull/workforce_jobs/lehd/qwi_build.py                    # rows from the cache  (LEHD_SA_DIMS=education to rebuild one dimension)
python -I scripts/data-pull/workforce_jobs/lehd/lodes_build.py                  # rows from the cache (HEAVY: take heavy.lock)
python -I scripts/data-pull/workforce_jobs/lehd/j2j_build.py
python -I scripts/data-pull/workforce_jobs/lehd/build_meta_ledger.py            # manifest, indicator metadata, coverage ledger
python -I scripts/data-pull/workforce_jobs/lehd/verify_qwi.py | verify_lodes.py | verify_j2j.py   # independent re-derivation (HEAVY)
python -I scripts/data-pull/workforce_jobs/lehd/test_lehd.py                    # 11 unit tests, no network
```
`qwi_csv_download.py` fetches the CSV release files used only by `verify_qwi.py`. `split_existing_lodes_seg.py` is a one-off re-chunk (files > 25 MB) now built into `lodes_build.write_group`.
Tests: `python -I test_lehd.py`; jest `__tests__/workforce-jobs-lehd-contract.test.ts` (uses `__tests__/fixtures/workforce-jobs-lehd-known-cells.json`, built by `make_fixture.py`).
