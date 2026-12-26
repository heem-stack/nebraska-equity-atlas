# Census family, scope B: early childhood (births to kindergarten), ids `nea_edu_ec_*`

Staged only (no registry, shard or build step). Owner: topic-education / census. Run date 2026-12-24.

## What is loaded (open sources only)

| Source | Files written (public/data) | Geography | Years | Race detail |
|---|---|---|---|---|
| NIEER State of Preschool Yearbook 2025, Data Explorer workbooks (state pre-K enrollment, federal Head Start enrollment derived from the HHS PIR, early childhood special education, spending, quality benchmarks) | `geo_indicators_education_census_ec_nieer_state_2002_2025.json` | state | 2002-2025 (school-year END year) | none published (all children) |
| Nebraska DHHS Child Care Licensing Roster (open PDF, weekly snapshot) | `geo_indicators_education_census_ec_dhhs_licensing_{statecounty,place,zcta}_2026.json` | state, county, place, ZIP | one snapshot (print date 2026-12-18) | not applicable (facilities) |

## Sources tested and NOT loaded (evidence in the report `ec_report.md`)

HHS ACF Head Start PIR and Head Start center locations (headstart.gov: HTTP 403 CloudFront; eclkc.acf.hhs.gov: no connection; data.gov catalog entries are restricted-use or point at those hosts),
CCDF administrative data tables (acf.gov: AWS WAF bot challenge, HTTP 202 with `x-amzn-waf-action: challenge`; ICPSR/CFDA microdata need registration),
KIDS COUNT Data Center (robots.txt `Disallow: */rawdata`, terms limit use to non-commercial educational use; API needs a key), Nebraska Step Up to Quality ratings (only on the licensing roster; no separate open file),
SIPP, CPS, NCES ECLS, Household Pulse (national or sample-limited; no state-by-race early-childhood table). No block was worked around.

## Re-run

```
# 1. cache raw (key-free, 1 request per host per second at most)
#    NIEER workbooks: https://nieer.org/sites/default/files/2026-04/nieer_<name>_2025*.xlsx (links on https://nieer.org/data-explorer)
#    roster: https://dhhs.ne.gov/licensure/Documents/ChildCareRoster.pdf
python -I scripts/data-pull/education/census/ec/extract_nieer.py scripts/data-pull/.cache/education/census/ec
python -I scripts/data-pull/education/census/ec/extract_roster.py <cache>/ne_childcare_roster.pdf <cache>/ne_childcare_roster4.json   # ~8 minutes
# 2. build staged files + manifests (reads the newest roster json named in build_ec.mjs)
node scripts/data-pull/education/census/ec/build_ec.mjs
# 3. independent verification (different parsers)
python -I scripts/data-pull/education/census/ec/verify_ec.py . C:/Users/meeha/gate-scratch/stat-verify/topic-education/census/ec_verify.json
```

## Transform and rules

* NIEER: workbook rows with `State Name = Nebraska` and no program name (statewide). Counts rounded to integers (Head Start values are NIEER fractional estimates; `source_value` keeps the raw number). Shares stored x100 (`percent_0_100`); numerator = published enrollment, denominator = enrollment / published share (the population is not published; labelled `denominator_basis`). Spending is in 2025 dollars as restated by NIEER (every yearbook re-bases all years). Quality benchmarks: count of `Yes` answers among the benchmarks assessed that year.
* Year convention: school-year END year (2024-25 -> 2025), which is the NIEER Yearbook edition year; `period` carries the school-year string. This matches the CRDC convention in this project and differs from the CCD files (fall year). Do not mix the two in one series.
* DHHS roster: provider rows are parsed from word coordinates (pdfplumber) and aggregated; provider-level rows (including home addresses of family child care homes) are NOT staged. Counties are enumerated (93); 0 = no licensed program listed. Place = city text matched exactly to `geo_place_bridge.json`; ZIP = current NE ZCTA in `geo_zip_crosswalk.json`. The rated share is suppressed (null, `low_n`) when fewer than 100 programs (reliability standard section 3).
* Counts describe facilities LOCATED in the unit, not residents. No margin of error is published by either source (reliability unknown for NIEER shares beyond the stated denominator caveat).

## Terms of use
NIEER: public Yearbook data downloads, cite NIEER. DHHS roster: public record published by the state. No key, login or ToS bypass used.
