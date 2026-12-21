# Gap ledger — health, social services, infrastructure (data-gap-health, 2026-12-20)

Source of truth for counts: `scripts/data-pull/manifests/health_social_infra.json` (files, indicators, skips), `scripts/data-pull/reports/health_social_infra_zcta_coverage.json`, `scripts/data-pull/reports/health_social_infra_validation.md`.

## A. Closed (published in new files under `public/data/geo_indicators_{health,social_services,infrastructure}_*`)

| # | Gap | Status | Geographies | Race | Vintages |
|---|---|---|---|---|---|
| 1 | Uninsured rate by race (all ages, <19, 19-64) | CLOSED | state, 93 counties, places, ZCTA, tracts | all + 8 groups (All from B27001) | 2015-2024 (<19 and 19-64 from 2017: Census changed the age bands that year) |
| 2 | Disability by race (all ages, <18, 18-64, 65+) | CLOSED | same | all + 8 | 2015-2024 |
| 3 | Medicaid / private / public coverage | CLOSED | same | All only (Census publishes no race iteration: C27007, B27002, B27003) | 2015-2024 |
| 4 | SAHIE model-based uninsured (<65, <19) | CLOSED | state (by race), county (all-race) | state: 8 groups non-Hispanic race + Hispanic; county all-race (SAHIE publishes no county race) | 2015-2024 |
| 5 | SNAP receipt by race + SNAP/poverty cross measures | CLOSED (under econ id `acs_snap_receipt_rate` for place/ZCTA/tract; state/county already in econ file, values agree on 2,706 compared cells) | place, ZCTA, tract (+ B22003 measures all geographies) | all + 8 | 2015-2024 |
| 6 | Public assistance income, family / child / single-mother-family poverty, grandparents responsible, household types, children in benefit households, children by household type | CLOSED | all levels | family poverty / grandparents / household types: all + 8 (B17010A-I, B10051A-I, B11001A-I); others All only | 2015-2024 (B09005 and B11001 female-householder: see C-2) |
| 7 | Broadband / computers (persons B28009A-I by race; households B28003; subscriptions B28002) | CLOSED | all levels | persons: all + 8; others All | 2017-2024 (table not published before 2017) |
| 8 | Vehicles (B25044, B08201, B08141), commute time (B08303), plumbing (B25047), kitchen (B25051), heating fuel (B25040) | CLOSED | all levels | All only (Census has no race iteration for these tables) | 2015-2024 |
| 9 | Commute mode by race | CLOSED (econ/workforce ids `acs_commute_share_*` for place/ZCTA/tract + years 2015-2018; `acs_commute_share_walked` new) | all levels | all + 8 | 2015-2024 |
| 10 | ZIP (ZCTA) x race x indicator x vintage completeness | CLOSED: expected cells 1,309,124, missing 0 (see coverage json) | 586 current ZCTAs (+ retired 68969 where a vintage defines it) | all published race groups | 2015-2024 |

Suppressed ZCTA cells are explicit rows (value null, `suppressed: true`, `suppression_reason`): `zero_population`, `low_n` (universe < 100), `zcta_not_defined_for_vintage` (ZCTA not in a pre-2020 vintage), `api_no_estimate`. Values with CV > 0.40 are kept and flagged `low_reliability: true`. Nothing is zero-filled.

## B. Not published, with reason (permanent / by source design)

| # | Item | Why |
|---|---|---|
| B-1 | Race detail for Medicaid/private/public coverage, no-vehicle, broadband subscriptions (B28002), commute time, plumbing, kitchen, heating | Census publishes no race-iterated version of these tables. Race-by-geography is impossible from ACS for them. |
| B-2 | Hispanic / other race groups in SAHIE county rows | SAHIE publishes county estimates for all races combined only; race detail is state-only. |
| B-3 | B28002/B28003/B28009 for 2015-2016 | Tables first published with the 2017 5-year release (API returns 404 for 2015, 2016). |
| B-4 | Under-19 / 19-64 uninsured for 2015-2016 | The C27001/B27001 age bands changed in 2017 (under 18 / 18-24 earlier); published only for the comparable bands. |
| B-5 | `acs5_b08201_no_vehicle_pct` | Alias of `acs5_b25044_no_vehicle_pct`; used only as a validator cross-check (agreed on 3,109 geo-years), excluded to avoid duplicate ids. |

## C. Open / judgment items

| # | Item | Status | What is needed |
|---|---|---|---|
| C-1 | Place data for 2014 (housing publishes 2014/2019/2024) | not pulled | 1 more vintage per table from the Census API (cached key works); low priority. |
| C-2 | `acs5_b09005_children_single_parent_households_pct` before 2019 | NOT COMPARABLE — Census redefined B09005 in 2019 (adds cohabiting-couple households), so earlier vintages are a different measure and are deliberately not published | none |
| C-3 | Suppressed rows for places and tracts | place/tract files carry published estimates only; ZCTA and state/county carry explicit suppressed rows (the requirement was ZIP completeness) | emit if the app needs them |
| C-4 | USDA Food Access Research Atlas (2019 LRAM, tract x race low-access population) | OBTAINED (85.8 MB xlsx, cached at `scripts/data-pull/.cache/health_social_infra/raw_fara/`), NOT PUBLISHED: the file uses 2010 tract boundaries and its race groups are "alone, any ethnicity" (White includes Hispanic), which conflicts with the site's non-Hispanic race standard. County/state aggregation is possible (2010 county FIPS = current). | decision by data-integrity on the race basis; no key needed |
| C-5 | CDC PLACES (county/place/tract/ZCTA health outcomes, keyless Socrata) | reachable, NOT race-stratified, belongs to the CDC health files already on the site | none |

## D. Sources checked this session (live probes 2026-12-20, no key printed)

| Source | Result |
|---|---|
| Census ACS 5-year API, SAHIE, Subject/Profile | works (CENSUS_API_KEY) |
| FCC National Broadband Map API | HTTP 401: requires a free FCC account username + API token. No race dimension anyway. |
| EPA EJScreen (epa.gov/ejscreen) | HTTP 404: withdrawn by EPA in 2025. |
| EPA AQS API | needs a registered email + free key; air quality has no race dimension. |
| USDA ERS Food Access Research Atlas | public, downloaded (see C-4) |
| CDC/ATSDR SVI | public pages; tract/county percent-minority (not race-specific rates) |
| HRSA data downloads | public; shortage areas, no race dimension |
| NREL (api.data.gov key) | host moved to `developer.nlr.gov`; no race-stratified series |

## E. Keys the user would have to obtain (free), if more is wanted
1. FCC National Broadband Map — account + API token: https://broadbandmap.fcc.gov (register, then Manage API Access). Gives provider-level broadband availability by location; no race dimension (aggregate by tract/ZCTA).
2. EPA AQS — https://aqs.epa.gov/aqsweb/documents/data_api.html#signup (email signup, key by email). Air-quality monitors; no race dimension.
3. (Optional) HUD User API token — https://www.huduser.gov/hudapi/public/register — only for HUD datasets the housing session owns.
No key is required for anything published here. Verified live: the 401 (FCC), 404 (EJScreen) and 400-without-key (AQS) responses. Not tested: the registration steps/URLs above (taken from agency documentation) and the "no race dimension" statements for SVI/HRSA/NREL (from dataset documentation, not from loading the data).
