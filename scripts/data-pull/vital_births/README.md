# Vital statistics: births, fertility, maternal and infant measures (topic-vital-births)

Owner: session `topic-vital-births`. Integration (registry merge, shards, downloads catalog, home stats, gates) is done only by `stat-datawriter`.
Outputs are written ONLY by these scripts to `public/data/geo_indicators_vital_births_*.json`; metadata and manifest go to
`scripts/data-pull/manifests/vital_births_indicator_metadata.json` and `vital_births.json`. Keys are read in-process from `.env.local`
(`CENSUS_API_KEY`) and are never printed, cached or written. Raw key-free responses are cached under
`C:\Users\meeha\gate-scratch\stat-verify\topic-vital-births\cache`.

## Scripts (run from the repo root; Python 3.13)

| Script | What | Output file(s) |
|---|---|---|
| `pull_acs_births.py` | ACS 5-year B13002 (+ iterations B,C,D,E,F,G,H,I), B13016, B13014, B13010, B13012, B13015, B13004, B13008; state, county, place, ZCTA, tract; vintages 2010-2024 | `geo_indicators_vital_births_acs5_statecounty_2010_2024.json`, `..._acs5_{place,zcta,tract}_<year>.json` |
| `pull_acs_births.py --one-year` | the same ids from the ACS 1-year (2010-2025 except 2020; state, Douglas, Lancaster, Sarpy, Omaha, Lincoln), ids `nea_births_acs1_*` | `geo_indicators_vital_births_acs1_2010_2025.json` |
| `pull_prams.py` | CDC PRAMStat 2010 and 2011, Nebraska, by maternal race/ethnicity (prenatal care, LBW, breastfeeding) | `geo_indicators_vital_births_prams_state_2010_2011.json` |
| `pull_chr_natality.py` | County Health Rankings analytic files, every release 2010-2025 plus the 2026-03-25 supplemental release: low birth weight, teen births, infant and child mortality (all-race with counts; race-specific with 95% interval) | `geo_indicators_vital_births_chr_county_2010_2025.json` |
| `pull_nchs_births.py` | data.cdc.gov NCHS teen births (county model-based 2003-2020; state 1990-2019), state LBW 2014-2023, state infant mortality by race (pooled to 2013-2015), county breastfeeding initiation, Census PEP births and crude birth rate 2011-2024 | `geo_indicators_vital_births_nchs_statecounty.json` |
| `ingest_wonder_natality.py` | READS a CDC WONDER Natality web export (manual route): LBW, very LBW, preterm, very preterm by mother's single race, yearly and pooled | `geo_indicators_vital_births_wonder_{birthweight,gestation}_state_2016_2024.json` |
| `build_metadata.py` | registry-style metadata, manifest and `vital_births_suppression_summary.json` from the files above | manifests |
| `verify_acs.py [--dataset acs1] [--extremes] [--seed N]`, `verify_chr.py`, `verify_nchs.py`, `verify_prams.py`, `verify_wonder.py` | independent re-derivation (different code path) and comparison; results in the scratch folder and the report | - |
| `build_ledger.py` | coverage ledger CSV (measure x geography level x race group x year range) | `fix-reports\coverage-ledger-vital-births.csv` |
| `test_vital_births.py` | unit tests (fixtures only); jest wrapper `__tests__/vital-births-data.test.ts` | - |

Re-run: `python scripts/data-pull/vital_births/pull_acs_births.py` (about 70 minutes uncached, because of the 4 requests/second limit and ~1,500 requests; instant when cached), then the other pulls, `build_metadata.py`, and the verify scripts.

## Sources, terms and what is deliberately not used

* Census API (api.census.gov): public data, key used in-process. Race basis for ACS iteration tables: B..G = race alone (any ethnicity), H = White alone NOT Hispanic, I = Hispanic. Table A (White alone, any ethnicity) is not staged: it overlaps H and I.
* data.cdc.gov (Socrata): NCHS datasets are public domain (U.S. Government). No app token used (a handful of requests).
* County Health Rankings & Roadmaps: public downloads; cite University of Wisconsin Population Health Institute. Years of each release come from the publisher's analytic documentation / Sources & Years sheets (`data_window` on each row).
* CDC WONDER: the WONDER API answers only national queries; state and county data are available only through the web query tool, which the data-use agreement permits for manual export. This pipeline therefore never calls WONDER; it parses a file a person exported. The exports used here are the two files `Health\wonder_ne_natality_by_race_birthweight_2016_2024.tsv` and `..._gestation_2016_2024.tsv` (query date shown in each footer).
* KIDS COUNT Data Center (aecf.org): `robots.txt` disallows `*/rawdata` and the site has no public API; table pages answer with a Cloudflare challenge to automated clients. Not scraped. The existing `kidscount_1105x` series were loaded from manual exports; new KIDS COUNT cells require a person to use the site's Export button.
* March of Dimes PeriStats, America's Health Rankings: no open API or licence for reuse; not used.
* Restricted-access natality (state/county identifiers on NCHS public-use files): not available; not used.

## Suppression and reliability carried into rows

* ACS rows carry `moe` (90% margin of error in the unit of the value), `numerator`, `denominator`. Suppressed when the universe is below 100 women (rates) or the base is below 30 women with a birth (shares), when the Census returns no estimate, or when the universe is 0; suppressed place and tract rows are not written (counted in the ledger), state/county/ZCTA keep explicit suppressed rows with `suppression_reason`.
* CHR rows carry `ci_low`, `ci_high`, `moe` (half-width of the 95% interval), `numerator`/`denominator` for all-race cells, and CHR's own unreliable flag in `source_flag`. Blank CHR cells (small numbers) create no row.
* WONDER rows carry exact bounds when cells of 1-9 births are hidden (see the docstring of `ingest_wonder_natality.py`); a value is published only when its one-decimal display is exact.
* Rows never impute and never show 0 for a suppressed cell.

## Manual WONDER exports still needed (query settings; I could not run these)

All at https://wonder.cdc.gov/natality-current.html (Natality, 2007-2024), "States: Nebraska", "Show Totals" off, "Show Zero Values" off, "Show Suppressed" off, then Export.

| Wanted | Group By | Notes |
|---|---|---|
| Births by race and Hispanic origin of mother, county | County; Year; Mother's Single Race (second export: Mother's Hispanic Origin) | counts under 10 hidden |
| Prenatal care (late/no care) | Year; Mother's Single Race; Month Prenatal Care Began (or Prenatal Care Recode) | add a recipe to `RECIPES` (3 lines) after checking the codes in the file |
| Cesarean | Year; Mother's Single Race; Delivery Method | |
| Births to unmarried mothers | Year; Mother's Single Race; Mother's Marital Status | |
| Births by mother's education | Year; Mother's Single Race; Mother's Education | |
| Teen births by race | Year; Mother's Single Race; Mother's Age (single year or 5-year) | |
| Infant, neonatal, postneonatal deaths by race | Database "Linked Birth / Infant Death Records 2007-2022"; Year of Death; Mother's Single Race; Age at Death | |
| Maternal mortality, severe maternal morbidity, fetal death, SUID | not published at state-by-race level in any open source; see the ledger | |

## Efficiency (machine-efficiency protocol, 2026-12-24)

* **Shared source cache:** every HTTP response is stored once at `C:\Users\meeha\gate-scratch\source-cache\<census-api|cdc-socrata|chr|census-files|other>\vital-births\<sha1>.bin` (temp file + rename), key = sha1 of the URL with `key=`/`api_key=` removed and parameters sorted; `INDEX.tsv` in each folder maps hash, size and key-free URL so other sessions can reuse a download. The older flat cache under `stat-verify\topic-vital-births\cache` is read through and copied in on first use; nothing is downloaded twice.
* **Streaming and incremental:** `pull_acs_births.py` processes one vintage at a time (peak RSS about 90 MB; it used to hold all 900k rows), writes each per-year place/ZCTA/tract file immediately, writes state/county (or ACS 1-year) rows as one chunk per year under `stage\acs_chunks`, and assembles the combined file by streaming the chunks. A year is skipped when the code/spec signature, the geography universe and the size of every cached input it read are unchanged (`stage\acs_incremental_manifest.json`); `--force` recomputes. Files are replaced only when their bytes differ (`write_if_different`), so a rerun with unchanged data touches nothing. `--out-dir` writes elsewhere (used to prove a refactor is byte-identical to the staged files).
* **Measurements:** every year is logged to `stage\perf_log.jsonl` (wall s, CPU s, peak RSS MB, rows).
* **Heavy jobs:** the full verification (`verify_acs.py`, two streaming passes over 400 MB) and jest run only while holding `fix-reports\heavy.lock` (mkdir lock, see `machine-efficiency-protocol.md`).
* **Suppressed rows:** my files keep valued and suppressed rows together (one source of truth); the shard-bound / downloads-only split is `stat-datawriter`'s intake `--split` (companion `*_suppressed.json`), driven by `suppressed: true`; counts per file are in `manifests/vital_births_suppression_summary.json`.
