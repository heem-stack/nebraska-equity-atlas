# BLS series for Nebraska (topic-workforce-jobs, fork bls)

Staged output (uncommitted, never hand-edited): `public/data/geo_indicators_workforce_bls_*.json`; provider metadata and manifest:
`scripts/data-pull/manifests/workforce_jobs_bls_indicator_metadata.json`, `workforce_jobs_bls.json`. Integration is done by stat-datawriter only.

| Source | Endpoint | Key | Geography | Years | Script |
|---|---|---|---|---|---|
| QCEW annual averages | `data.bls.gov/cew/data/api/<year>/a/area/<fips>.csv` (2014+), `data.bls.gov/cew/data/files/<year>/csv/<year>_annual_by_area.zip` (2010-2013) | none | state, 93 counties | 2010-2025 | `qcew.py` |
| QCEW size class (Q1) | `data.bls.gov/cew/data/api/<year>/1/size/<1-9>.csv` | none | state only | 2014-2025 | `qcew_size.py` |
| LAUS, CES, JOLTS, OEWS | `api.bls.gov/publicAPI/v1/timeseries/data/` (keyless v1: 25 queries/day, 25 series/query, 10 years/query) | none | state, counties (LAUS), metro areas (side file) | 2010-latest | `fetch_v1.py` + `build_v1.py` |

Run order: `python fetch_v1.py` (cached; stops cleanly at the daily quota, rerun next day), `python qcew.py`, `python qcew_size.py`, `python build_v1.py`, `python build_metadata.py`, then `python verify_qcew.py`, `python verify_laus_ces.py`, `python -m unittest test_bls`.
Raw responses are cached key-free under `scripts/data-pull/.cache/workforce_jobs_bls/`; the 128 MB QCEW by-area zips are in the shared cache `gate-scratch/source-cache/bls-qcew/<year>/`.

Rules: every value is all races (BLS publishes no race detail for these series); withheld cells are null rows with a reason, never 0; annual LAUS/CES/JOLTS values need all 12 months (a missing month gives a suppressed row, not an imputed value); the October 2025 household survey was not collected so 2025 LAUS annual averages cannot be computed from monthly values.
Access: no BLS key is held or requested. `download.bls.gov` and `www.bls.gov` answer 403 to a generic User-Agent (BLS asks for a contact address in the User-Agent); this project sends none and does not retry with another User-Agent. robots.txt on data.bls.gov and api.bls.gov disallows crawlers; only the documented data-access endpoints above are used, at 2 requests/s or less.
Terms: BLS data are public domain; cite BLS.
