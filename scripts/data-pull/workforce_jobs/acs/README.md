# topic-workforce-jobs / ACS (fork "acs")

American Community Survey workforce measures for Nebraska by race and geography: ACS 5-year 2010-2024 (state, county, place incl. villages and CDPs, tract, ZCTA 2011+) and ACS 1-year 2010-2025 except 2020 (state, county, place of 65,000+ residents).

| File | Role |
|---|---|
| `specs.py` | every measure: numerator/denominator cells located by LABEL (not position), race basis, direction, definition |
| `pull.py` | `group(<table>)` pulls per (vintage, level), shares + margins of error, writes NEW staged files only |
| `build_metadata.py` | writes `manifests/workforce_jobs_acs.json`, `workforce_jobs_acs_indicator_metadata.json`, the coverage ledger |
| `verify.py` | independent re-derivation (explicit variable list per single geography, cell NUMBERS hard-coded) of a seeded sample |
| `test_acs.py` | unit tests (fixtures only): `python -m unittest test_acs -v` |
| `inventory_existing.py`, `showgroup.py` | audit helpers (what the site already holds; table layouts) |

Source: `https://api.census.gov/data/<year>/acs/acs5|acs1` (`get=NAME,group(<table>)`), tables B08105A-I, B08301, B08303, B08014, B20005A-I, B20005, C24030, B24080, B23006, B23008, B23003, B21005, C18120, B27011, B17005, B14005, B23001. Terms: public Census Bureau data, key in `.env.local` (`CENSUS_API_KEY`, in-process only, never logged; raw responses are cached key-free under `scripts/data-pull/.cache/workforce_jobs/acs`). Rate: <= 2 requests/s.

Re-run: `python pull.py --dataset acs5` (about 1.5-2 h cold, minutes warm), `python pull.py --dataset acs1`, `python build_metadata.py`, `python verify.py --n 400`.

Suppression rule (docs/data-standard.md section 6): a share is withheld (value null with `suppression_reason`) when the Census publishes no estimate (`no_estimate`), the universe is 0 (`zero_population`), the universe is below 100 (`small_denominator`) or the numerator exceeds the denominator (`numerator_exceeds_denominator`). Margins of error, numerators and denominators ship with every published value so `lib/reliability.ts` decides display. Place/tract/ZCTA rows with no value live in `_suppressed` companion files (not for the shards).

Existing indicator ids (commute shares, B08303 45+/60+ minute commute, all-race labor 2010) are extended with NEW files only: cells already present in the registered files are compared with the fresh value (agreement is reported in the run summary) and not rewritten.
