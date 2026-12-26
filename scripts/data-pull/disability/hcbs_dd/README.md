# Medicaid HCBS and developmental-disability (DD) service data for Nebraska (topic-disability-dd, part hcbs_dd)

Stages four files of Nebraska **state-level** rows (no county, place or ZIP table exists for any of these sources) and the metadata/manifest the integrator needs.
Nothing is committed, registered or sharded here; `indicator_registry.json`, `fixes.json` and the shards are stat-datawriter's.

## Files written
| File | Rows | Source |
|---|---|---|
| `public/data/geo_indicators_disability_hcbs_dd_taf_ltss_2019_2023.json` | 515 | CMS / Mathematica Medicaid LTSS Annual Expenditures and Users data tables (T-MSIS Analytic Files), CY2019-2023, by race and ethnicity |
| `public/data/geo_indicators_disability_hcbs_dd_cms_enrollment_2016_2022.json` | 20 | data.medicaid.gov: Section 1915(c) waiver program participants (CY2020-2022); Major Eligibility Group by Year, "Persons with disabilities" (CY2016-2022) |
| `public/data/geo_indicators_disability_hcbs_dd_nebraska_ddd_fy2023_2025.json` | 72 | Nebraska DHHS Division of Developmental Disabilities annual / biennial reports (published reports, `source_type: published_report`) |
| `public/data/geo_indicators_disability_hcbs_dd_rsa_vr_2021_2024.json` | 64 | U.S. Department of Education RSA ETA-9169 Title IV statewide performance reports, Nebraska, PY2021-PY2024 (published reports) |
| `scripts/data-pull/manifests/disability_hcbs_dd.json`, `..._indicator_metadata.json` | | 50 indicator ids |
| `__tests__/fixtures/disability-hcbs-dd-sample.json` | 37 | hand-checked rows incl. suppressed and withheld cells |

## Re-run
```
python scripts/data-pull/disability/hcbs_dd/fetch_sources.py      # cached polite GETs (<= 4/s), extract zips, one-pass Nebraska cache, probe log
python scripts/data-pull/disability/hcbs_dd/build_stage.py        # staged rows + metadata + manifest
python scripts/data-pull/disability/hcbs_dd/build_ledger.py       # coverage-ledger partial (dd_common.append_ledger('hcbs_dd', ...))
python scripts/data-pull/disability/hcbs_dd/build_fixture.py
node   scripts/data-pull/disability/hcbs_dd/sanity_check.mjs      # repo sanity functions on the staged files
python scripts/data-pull/disability/hcbs_dd/verify_stage.py       # independent verification (pandas / live API / pypdf / pdfplumber)
node scripts/data-pull/wiring/lint-new-file.mjs <file>; node scripts/data-quality/validate.mjs --file public/data/<file>
```
No key is needed for any source. Raw bytes are cached in `scripts/data-pull/.cache/disability/raw` (git-ignored); verification inputs in `C:\Users\meeha\gate-scratch\stat-verify\topic-disability-dd\hcbs_dd\`.

## Sources, vintages and terms
* **CMS/Mathematica LTSS data tables** - `https://www.medicaid.gov/medicaid/long-term-services-supports/reports-evaluations` (zips `ltss-expenditures-user-data-2019-2021.zip`, `...-2022.zip`, `ltss-data-notes-taf-users-expenditures-2023.zip`; 2023 release dated Oct 17, 2025). Terms: US federal government work on medicaid.gov (no restriction stated; cite CMS and Mathematica). Excel workbooks A1/A2 (delivery system), B1/B2 (rebalancing measure), C1/C2 (by characteristic). Calendar years 2019-2023, state level (the workbooks have no county table).
* **data.medicaid.gov** datasets `4d4eaf55-33d3-4468-80b4-63553f4530ae` (1915(c) participants, CSV `https://download.medicaid.gov/data/1915c-waiver-2020-2022-01162025.csv`) and `bffd757a-3ae9-42fc-809a-820c2919496b` (eligibility group by year). Licence field: `http://www.usa.gov/publicdomain/label/1.0/` (public domain). Note: the catalogue description of the 1915(c) dataset is a copy of the well-child-visit text; the data dictionary and file content are the 1915(c) counts.
* **Nebraska DHHS DDD reports** under `https://dhhs.ne.gov/Reports/` (robots.txt allows; the `Pages/DD-Wait-List.aspx` page returns HTTP 401 to automated clients and was not used). State agency public reports; no licence statement; staged as published facts with page citations (`source_pdf`, `source_page` on every row).
* **RSA ETA-9169** `https://rsa.ed.gov/sites/default/files/publications/annual-reports/<year>/ETA-9169-AnnualReport-PY<year>-NE.pdf` (federal publication).
* Not used (terms, walls, no data): KFF (CC BY-NC-ND, automated access prohibited), NCI-IDD (request and use agreement), RISP (all rights reserved, no licence), State of the States (HTTP 403), disabilitystatistics.org (ACS-derived, all rights reserved, no bulk download), RSA-911 (data use agreement), ACL DD Council workbooks (national only). Details and URLs: `coverage ledger` rows and the report.

## Transform
* TAF tables: sheets are found by name (prefix `C.1.n ` stripped; numbering changes between releases), header row = the row whose first cell is `State`, columns by header text, Nebraska row. Race columns: Asian and Pacific Islander (non-Hispanic) -> `asian`; American Indian and Alaska Native (non-Hispanic) -> `aian`; Black, White, Multiracial (non-Hispanic); Hispanic, any race -> `hispanic`; `all` = the `(total)` column. "Race/ethnicity unknown" is not staged.
* Shares (`hcbs_share_users`, `hcbs_share_spending`): value = the published `% HCBS` (B1/B2, two decimals); numerator = HCBS users/spending, denominator = LTSS users/spending from the matching C table. Per-user spending = expenditure / users, rounded to cents, both numbers published.
* Eligibility group and 1915(c): values as published; 1915(c) share is recomputed from the published counts (`published_percent` is carried).
* DDD and RSA values are keyed by hand in `ne_values.py` with PDF page and quote; chart-only values (race shares, registry bars) were read by eye from the rendered page.
* Waiting list: one value per calendar year = the latest dated count published in that year; all dated observations are in `ne_values.WAITLIST_OBS`.

## Suppression and reliability rules
* Source `DS` (cells of 1-10 users and derivable complements) -> `value null`, `suppressed true`, reason; never 0. Source `-` (RSA) likewise.
* A share whose denominator is below 100 users is suppressed (project MIN_DENOMINATOR; reliability standard section 3); a per-user mean on fewer than 30 users is suppressed. The published value is quoted in the reason.
* **Nebraska 2019 and 2020 spending is withheld** (all expenditure-based ids): the CMS/Mathematica data notes (2019-2021 release) record that Nebraska reported its 2019 and 2020 section 1915(c) expenditures were lower than expected and may be underestimated (2019 1915(c) spending is $40.6 million against $785 million in 2023; the published 2019 HCBS spending share is 13.5%). Reason text in every such row.
* Counts carry no MOE (administrative counts; race partly imputed - see race basis). `numerator`/`denominator` are carried wherever the source publishes both. DDD race shares are whole percents (+/- 0.5 point rounding) with the total served as denominator and no numerator.
* `quality_flag` carries the TAF data-quality rating for 2023 (the DQ Measures sheet) or a pointer to the data notes for earlier years.

## Race basis (metadata `race_basis`)
* TAF: `nonhispanic_all` - non-Hispanic single races plus Hispanic any race, mutually exclusive; Asian includes Pacific Islanders; race from state T-MSIS values or an imputation (surname geocoding), so race rows are approximations and do not sum exactly to the total.
* DDD: `mixed` - printed categories add to about 100 but how Hispanic origin is assigned for the non-White race categories is not stated.
* RSA: `mixed` - race and ethnicity rows overlap (PY2024 rows add to 4,535 against 3,957 served): never sum.

## What the sources do not publish
Race of participants by waiver; race of the waiting list; any county, city or ZIP breakdown; waiver-level CMS-372 data as open data; Nebraska state-plan 1915(i)/(j)/(k) or personal-care use (zero in TAF).

## Extension 2026-12-24 (back to FY2010, newest releases)
Added files: `geo_indicators_disability_hcbs_dd_cms64_ltss_fy2010_2020.json` (49 rows), `..._cms372_waiver_2010_2019.json` (40 rows), `..._rsa_vr_2017_2025.json` (144 rows, replaces `..._rsa_vr_2021_2024.json`), plus waiting-list July 2021 in the DDD file; 841 rows in 6 files, 59 ids.
* Sources: CMS/Truven-Mathematica "Medicaid Expenditures for LTSS" reports FY2014-FY2020 (medicaid.gov `.../downloads/ltss-expenditures-*.pdf`, CMS-64 based); CMS-372 1915(c) report summaries 2010-2019 (`medicaid.gov/sites/default/files/2019-12/cms-372-report*.pdf` and the `2015-2017/2017-2018/2018-2019-cms-reports.zip` Excel appendices); RSA ETA-9169 PY2017-PY2020 and PY2025; HCBS Waiver Transformation Blueprint (Table 1). Values are keyed in `hist_values.py` / `ne_values.py` with page or sheet citations; `ltss_old.py` and `cms372.py` locate the Nebraska rows (PyMuPDF), `verify_stage.py` re-reads them with pdfplumber and pandas.
* Cache: every download goes through `shared_cache.py` (`C:\Users\meeha\gate-scratch\source-cache\<source>\<year>\`, checked first, atomic write). `fetch_sources.py` still fetches the original files; the back-fill PDFs/zips are fetched by `shared_cache.shared_get` calls recorded in the report (URLs in `build_stage.py` source strings, `hist_values.py` and `ne_values.py`).
* CMS-64 series (FY2010-2020) and T-MSIS series (2019-2023) are different definitions: never join them.
