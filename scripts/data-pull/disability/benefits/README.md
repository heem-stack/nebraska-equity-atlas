# Disability-related federal benefit programs for Nebraska (topic-disability-dd, part "benefits")

Stages, never integrates: nothing here edits `indicator_registry.json`, `fixes.json`, `lib/`, `components/` or other sessions' scripts, and nothing is committed or deployed.
Integration (registry, shards, catalog) is `stat-datawriter`'s job (see `fix-reports/integration-runbook.md`).

## Sources, vintages, geographies

| Family | Source (public, no key, no login) | Years staged | Geography | Race |
|---|---|---|---|---|
| SSA SSI | "SSI Recipients by State and County" `https://www.ssa.gov/policy/docs/statcomps/ssi_sc/<year>/ne.xlsx` (Table 3; 1998-2002 from `ne.html`) | 1998-2025 (each December) | state, county | none published (all only) |
| SSA OASDI | "OASDI Beneficiaries by State and County" `.../oasdi_sc/<year>/ne.xlsx` (Tables 4 counts, 5 dollars; 1999-2003 from `ne.html`) | 1999-2025 | state, county | none published |
| SSA OASDI ZIP | "OASDI Beneficiaries by State and ZIP Code" `.../oasdi_zip/<year>/ne.xlsx` | 2003-2024 | ZIP placed on ZCTA | none published |
| CMS Medicare | data.cms.gov "Medicare Monthly Enrollment" (dataset version `26d19147-...`, Year rows) | 2013-2025 | state, county | race totals of ALL beneficiaries only |
| CMS Medicare (older) | cms.gov PDF "Medicare Aged and Disabled by State and County" `.../medicareenrpts/downloads/county<year>.pdf`, July 1 counts, block 1 | 2008-2011 (2012 not used, see below) | county (state total printed in 2010 only) | none |
| CMS Medicare | data.cms.gov "Medicare Geographic Variation - by National, State & County" (`1e426446-...`), age level `<65` | 2014-2024 | state | White, Black, Hispanic, Other shares |
| HUD | "Picture of Subsidized Households" `https://www.huduser.gov/portal/datasets/pictures/files/{STATE,COUNTY,PLACE,TRACT_MO_WY}_<year>[_2020census].xlsx`, program 1 (all HUD programs) | 2009-2025 (tract 2014-2025) | state, county, place, tract | race of head only, not crossed with disability |
| Census ACS 5-year | B01001 sex by age (rate denominators, through `dd_common`/`_common.acs`, key read in-process only) | 2009-2024 | state, county | all |

Ids: `dd.ssa.*`, `dd.medicare.*`, `dd.hud.*` (31 ids; reader labels and metadata in `scripts/data-pull/manifests/disability_benefits_indicator_metadata.json`, subTopic `disability_benefits`, domain `health`).
One id per measure; years are chips. Rate ids carry `numerator`, `denominator` (the ACS population) and `moe` (from the ACS denominator only; the SSA/CMS counts are exact administrative counts, so counts are reliable as counts).

## Transform

* Counts are the published counts. SSA county OASDI counts are controlled-rounded by SSA to multiples of 5 (a published 0 can be 1 or 2 people; flagged `quality_flag: controlled_rounding_to_5`); SSA state values are true totals.
* Rate = count / ACS 5-year population of the same area, age band and **same year** x 1,000 (SSI: all residents, residents under 18, 18-64, 65+; OASDI disabled workers: residents 18-64; Medicare: residents under 65). Years without an ACS 5-year match (2025, and 2003-2008) get no rate row (ledgered). ACS age bands = B01001 male 003-006/007-019/020-025, female 027-030/031-043/044-049.
* Averages (SSI payment, disabled-worker benefit) are state level only: total dollars (published in thousands) x 1,000 / recipients.
* Medicare "Year" rows are the mean of the twelve monthly counts (verified), so values are annual average enrolment.
* Medicare race shares (CMS RTI race code: White, Black, Hispanic, Other, mutually exclusive) are composition shares of the under-65 group, state only; they are not rates and not comparable across races.
* HUD values are whole percents as published; `households_reported` / `pct_households_reported` are carried; denominators are set only where the HUD universe is known (reporting households, or all people).
* `place_fips` + `City:<Name>` ids come from `geo_place_bridge.json`; tract ids must exist in `geo_crosswalk.json` (`tract_boundaries` = 2010 for 2014-2021 files, 2020 for 2022+).
* **ZIP is not ZCTA**: SSA ZIP counts are placed on the ZCTA with the same 5-digit number only where the atlas has that ZCTA (`geo_crosswalk.json`); ZIPs without one (3-7 per year, e.g. 68101, 68155, 68509 and Iowa ZIPs) are ledgered, not staged. Row quality_flag says `ZIP_not_ZCTA`.

## Suppression rule

Suppressed cells are rows with `value: null`, `suppressed: true` and a `suppression_reason`; never 0.
* SSA: `(X)` = "suppressed to avoid disclosing information about particular individuals" (complementary suppression: aged and blind-and-disabled are suppressed together). Rates inherit the numerator's suppression.
* CMS: `*` replaces counts of 1 to 10. A share/rate with a suppressed numerator is suppressed.
* HUD: `-4` fewer than 11 reported households, `-5` reporting rate under 50 percent, `-1` missing, `NA` not applicable (dictionary_2025.pdf, "Definition of Missing values").
* Geographies absent from a source table (SSA ZIPs under the disclosure threshold, HUD geographies without assisted housing) have no row; absence is not a zero.

## Licence / terms

* SSA statistical compendia are U.S. federal government publications; `robots.txt` of www.ssa.gov disallows only admin/cgi/info paths, not `/policy/docs/statcomps/`. No use restriction is stated on the pages. Cite "U.S. Social Security Administration, <product>, <year>".
* CMS data.cms.gov open data; `robots.txt` (User-agent `*`) sets `Crawl-delay: 15` and does not disallow `/data-api/v1/dataset/...`; `cms_client.py` waits 15.5 s between uncached requests.
* HUD User: `huduser.gov/robots.txt` does not disallow `/portal/datasets/pictures/files/`; the HUD page states of the Picture of Subsidized Households summaries "The summaries are not private or copyrighted and may be copied." Cite "HUD, Picture of Subsidized Households, <year>".
* Evidence of reachability: `probe_ssa.py` -> `ssa_probe.json` (an early curl probe received Akamai 403 "Access Denied"; the project Python client, same honest User-Agent, receives 200 for every statcomps page; no workaround or identity change was used).

## Extension to the earliest published years (2026-12-24 follow-up)

* Newest vintages checked 2026-12-24: SSA statcomps newest edition 2025 (2026 `ne.xlsx` HTTP 404; ZIP product newest 2024, 2025 HTTP 404); CMS Monthly Enrollment newest month August 2026 (annual "Year" rows through 2025; a Jan-Aug 2026 mean is a different statistic and is not staged); HUD newest file 2025; ACS 5-year 2025 HTTP 404 (not released). Evidence: `probe_newest_2026-12-24.json`.
* SSA HTML-only editions parsed with lxml (`parse_ssa.county_table_html`): SSI 1998-2002, OASDI county 1999-2003. Verified by a second parse (pandas.read_html, header-text columns): every staged cell compared. Cross-check: OASDI 2003 disabled workers state total 29,642 equals the ZIP workbook state total for 2003.
* CMS PDFs 2008-2011 parsed with pypdf (pdfplumber fallback for 2008) and verified with PyMuPDF. 2012 is NOT staged: its PDF counts a different universe (national total 54,756,984 vs 52,425,659 annual average for 2013; Nebraska county sum 316,221 vs 298,456 in 2013). 2009-2011 and 2012 PDFs print no Nebraska state total (state rows for 2008, 2009, 2011 not staged; 2010 has it).
* HUD tract 2009-2013 files contain programs 2-7 only (no all-HUD-programs row), so no tract values exist for those years (downloaded to the shared cache, parsed, ledgered). HUD files 2004-2008 exist in an older layout and were not pulled.
* New downloads go to the shared source cache `C:\Users\meeha\gate-scratch\source-cache\<source>\<year>\` (`shared_cache.py`); per-series first year, last year and missing years with reasons: `series_coverage.csv` / `series_coverage.json`.

## How to re-run (each step is idempotent; raw files are cached under `scripts/data-pull/.cache/disability/`, git-ignored)

```
python scripts/data-pull/disability/benefits/probe_ssa.py          # evidence of access
python scripts/data-pull/disability/benefits/probe_ssa_race.py     # does SSA publish any race table? (ssa_race_probe.json)
python scripts/data-pull/disability/benefits/fetch_cms.py          # about 8 requests, 15.5 s apart
python scripts/data-pull/disability/benefits/fetch_hud.py --levels state,county,place,tract --years 2009-2025 --procs 3   # about 1.5 GB of xlsx, 30-60 min
python scripts/data-pull/disability/benefits/build_benefits.py     # downloads SSA xlsx on demand, fetches ACS B01001, writes public/data/geo_indicators_disability_benefits_*.json, manifests, ledger partial, fixture
node   scripts/data-pull/disability/benefits/intake_sanity.mjs     # row-level sanity classes (validate.mjs --file only judges files that are already registered)
python scripts/data-pull/disability/benefits/verify_benefits.py --family ssa|medicare|hud ; python .../verify_benefits.py --merge
node   scripts/data-pull/wiring/lint-new-file.mjs <staged file>    # must PASS for each staged file
```
When ACS 5-year 2025 (2021-2025) is released, rerun `build_benefits.py` (nothing else changes): the 2025 rates appear.

## Files

`xlsx_stream.py` streaming xlsx reader (builder path) - `verify_benefits.py` uses openpyxl instead - `parse_ssa.py` SSA workbooks - `measures.py` ids, labels, metadata - `bcommon.py` helpers/ACS denominators - `ledger_static.py` not-published evidence - `build_stats.json` per id x level x race counts, skipped geographies.
