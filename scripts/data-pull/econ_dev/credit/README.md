# econ_dev / credit: small-business credit and federal economic-development awards (staging only)

Owner: helper topic-econ-dev-credit of topic-econ-dev. Read `../CONTRACT.md` first. Nothing here registers data, edits the registry, shards, components or lib files, and nothing is committed.
No key is used by any script in this folder: every source is open (data.sba.gov static files, api.usaspending.gov). `DATA_GOV_API_KEY` was not needed (the only candidate, FFIEC CRA, is not api.data.gov-fronted).

## Sources, terms and what each gives

| Source | Endpoint / file | Geography | Race | Years | Terms |
|---|---|---|---|---|---|
| SBA 7(a) and 504 FOIA loans | `https://data.sba.gov/dataset/7a-504-foia` (three 7(a) files by decade + 504 file, CSV, as of 2026-09-30) | borrower city, state, ZIP; project county | none | approval FY1991-FY2026 (staged FY2010-FY2026) | U.S. Government Works; robots.txt allows `/dataset` and `/sites/default/files`; data.sba.gov has no datastore API (the Drupal portal replaced CKAN), so files are streamed and filtered to Nebraska, never stored |
| SBA PPP FOIA loans | `https://data.sba.gov/dataset/ppp-foia` (13 CSVs, as of 2024-09-30) | borrower city, state, ZIP; project county | borrower Race and Ethnicity (optional, self-reported), Gender, Veteran | loans approved 2020-2021 | same; borrower names and addresses are dropped at read time |
| SBA COVID-19 EIDL loans | `https://data.sba.gov/dataset/covid-19-eidl` (ZIP of DATA Act loan actions, 231 MB) | place of performance county; recipient ZIP and city | none | approved 2020-04-02 to 2020-11-14 only | same; ZIP range-requested and inflated on the fly, never stored |
| USAspending federal awards | `POST https://api.usaspending.gov/api/v2/search/spending_by_category/{county,state_territory,cfda}/`, `.../spending_by_geography/` | county (place of performance; CDFI Fund: recipient) | none | federal fiscal years FY2010-FY2026 | open API, no key |
| FFIEC CRA aggregate and disclosure flat files | `https://www.ffiec.gov/` | county, tract | none (loan size and business revenue size only) | 2010-latest | **restricted**: HTTP 403 CAPTCHA to automated clients, including robots.txt. Not bypassed. See the ledger |

## Scripts (run in this order; all idempotent)

1. `01_stream_sba.py` (run with `python -I`) streams the 7(a)/504/PPP CSVs once and keeps Nebraska rows (borrower or project state NE) plus national per-state totals into `scripts/data-pull/.cache/econ_dev/credit/sba_ne/`.
2. `01b_stream_eidl.py` (`python -I`) range-requests the EIDL ZIP members, inflates them and keeps Nebraska rows.
3. `02_pull_usaspending.py`, `02b_pull_usas_extra.py` pull the USAspending series (cached under `.cache/econ_dev/credit/usas/`, at most ~3.5 requests per second, retry with backoff); `_usas.py` is the client.
4. `03_build_sba.py` (7(a), 504, PPP), `03b_build_eidl.py`, `04_build_awards.py` write the staged files `public/data/geo_indicators_econdev_credit_*.json` (11 files, each under 25 MB).
5. `06_build_meta.py` writes `scripts/data-pull/manifests/econ_dev_credit.json` and `econ_dev_credit_indicator_metadata.json` and checks label uniqueness against the live registry.
6. `05_verify_loans.py`, `05b_verify_awards.py`, `05c_published_totals.py` are the independent verification (different code path; see the report). `07_build_ledger.py` writes the coverage ledger. `08_make_test_fixture.py` writes the jest fixture.

## Rules that matter

* Nebraska loan = borrower address state NE. County = project county when the project state is NE. Place = borrower mailing city, exact normalised match to a site place (bridge name, trailing ' CDP' dropped). ZIP = first 5 digits of the borrower ZIP matched to a site ZCTA id; the series are ZIP-code based, not Census ZCTA boundaries. Unmatched cities (for example the postal city Elkhorn, inside Omaha) stay in state, county and ZIP totals and are listed in `.cache/econ_dev/credit/placement_audit.json`.
* Disclosure: loan-level records are already public, so counts, dollars and jobs are published for every cell with 1 or more loans. Reliability: means need 5 or more loans, shares need a base of 100 or more loans (`docs/data-standard.md` section 6); otherwise `value: null`, `suppressed: true`, reason. Below county only cells with at least one loan have a row (no row = no loan recorded).
* PPP race: Race single field (White, Black or African American, Asian, American Indian or Alaska Native, Native Hawaiian or Other Pacific Islander, Unanswered) plus separate Ethnicity; `hispanic` = Ethnicity Hispanic or Latino (overlaps the race groups); `not_reported` = Race Unanswered, kept as its own group, never dropped or assigned. Shares are published both of ALL loans (base includes not_reported) and of reported-race loans (separate ids).
* Dollars are nominal. USAspending cells are obligations net of de-obligations and can be negative; they are kept and flagged.
* No margin of error exists for administrative records (`moe` omitted); race rows carry `race_self_reported_optional_lower_bound`.

## Re-run

```
python -I scripts/data-pull/econ_dev/credit/01_stream_sba.py
python -I scripts/data-pull/econ_dev/credit/01b_stream_eidl.py
python scripts/data-pull/econ_dev/credit/02_pull_usaspending.py && python scripts/data-pull/econ_dev/credit/02b_pull_usas_extra.py
python scripts/data-pull/econ_dev/credit/03_build_sba.py && python scripts/data-pull/econ_dev/credit/03b_build_eidl.py && python scripts/data-pull/econ_dev/credit/04_build_awards.py
python scripts/data-pull/econ_dev/credit/06_build_meta.py
python scripts/data-pull/econ_dev/credit/05_verify_loans.py && python scripts/data-pull/econ_dev/credit/05b_verify_awards.py && python scripts/data-pull/econ_dev/credit/05c_published_totals.py
python scripts/data-pull/econ_dev/credit/07_build_ledger.py
```
