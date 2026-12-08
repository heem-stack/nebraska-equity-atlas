# Nebraska Equity Atlas — Complete Analysis Strategy
## All 30 Analyze Tools: Catalog, Statistical Integration, Implementation Plan

**Date:** 2026-12-07  
**Status:** Strategy document — not yet implemented  
**DB version:** iter.duckdb (30,743 tables, 109,637,497 rows as of round 36)

---

## 1. Architecture Overview

### 1.1 Portal Data Architecture (Phase 2A)

The Analyze page uses static pre-aggregated JSON served from `public/data/`:

| File | Rows | Purpose |
|---|---|---|
| `analyze_tools_data.json` | 641 KB | 30 tools keyed by tool_id; canonical + allrace arrays |
| `hp2030_benchmarks.json` | 20 entries | HP2030 objectives + evidence-based benchmarks |
| `canonical_extended.json` | 77 rows | Full canonical table with P-module fields (to be built) |

The export script `nebraska-equity-atlas/scripts/export_prebuilt_json.py` currently strips key statistical fields (black_n, white_n, rate_ratio, ci_lower, ci_upper, source_file) before export. **All P-module integrations require widening this SELECT to include those columns.**

### 1.2 Tool Variant Scheme

Each domain group has 5 tools sharing the same underlying data. The numeric suffix (-1 through -5) defines the analysis type:

| Suffix | Analysis Type | Statistical Layer |
|---|---|---|
| -1 | Race comparison / disparity calculator | Rate ratio, two-proportion z-test (P2), effect size (P7) |
| -2 | Trend / time-series | Vintage tagging (P3), multi-year comparison |
| -3 | Access / screening panel | Suppression gate (P4), quality tier badge (P6) |
| -4 | Composite score / index | Index of Disparity (P7), HP2030 gap (P7) |
| -5 | Evidence builder (grant / legal) | All-domain data pull, BH FDR correction (P2) |

### 1.3 Data Quality Distribution (P6)

| Tier | Count | Indicators | Portal badge |
|---|---|---|---|
| T1 — High confidence | 14 | ACS 5-year race-stratified N≥1,000; HMDA | `usa-tag bg-green` |
| T2 — Moderate | 13 | ACS medians, EEO-4, HUD PIT, Vera, USDA FARA | `usa-tag bg-gold` |
| T3 — Use with caution | 50 | Non-race-stratified, CPS tiny N, ecological, historical | `usa-tag bg-orange` |
| T4 — Suppressed | 0 | None meet numerator-below-10 criterion currently | `usa-tag bg-red` |

### 1.4 Suppressed Rows (P4)

7 rows suppressed (black_n or white_n below threshold of 10):

| Indicator | Suppressed side | Reason |
|---|---|---|
| `health.cms_mmd_ne_ami_douglas_vs_state_2023` | Black (n=1) | 1 geographic county |
| `health.cms_mmd_ne_ami_lancaster_vs_state_2023` | Black (n=1) | 1 geographic county |
| `justice.fbi_cde_ne_arrests_years` | Both (black_n=3, white_n=0) | Year count, not respondents |
| `social_justice.holc_ne_hazardous_areas_omaha_lincoln` | Black (n=5) | 5 HOLC map areas |
| `civic.cps_volunteering_ne_coverage` | White (n=0) | No white respondent count |
| `economics.black_owned_employer_firms` | White (n=0) | No white comparison denominator |
| `housing.hud_chas_ne_coverage` | White (n=0) | No white comparison denominator |

### 1.5 Testable Indicators (P2)

31 of 77 indicators have unit='percent_0_100' AND non-null positive black_n AND white_n — eligible for two-proportion z-test + BH FDR correction (family size m=31).

---

## 2. Full 30-Tool Catalog

### Domain Group: PUBLIC HEALTH (PH)

**Domain filter label:** "Public Health" | `data-domain: health`  
**Canonical indicators:** 9 rows  
**Allrace indicators:** 8 unique indicator IDs, 46 rows  
**DB tables in scope:** `cx__dl_chr_2025_ne_counties_by_race_long`, `cx__dl_trackc_sahie_2024_ne_county_all_races_age_sex_income`, canonical_extended  

---

**PH-1 — Premature Death Gap Calculator**

| Field | Value |
|---|---|
| tool_id | PH-1 |
| Category | Public Health — Mortality |
| Current status | Partial (hardcoded data, correct output structure) |
| Primary data source | `cx__dl_chr_2025_ne_counties_by_race_long` (county YPLL by race) |
| Canonical fallback | `health.allcause_mortality_age_adjusted` (allrace array) |
| P-module integration | P7 (disparity_severity on YPLL ratio), P4 (suppress if county N<10) |
| Statistical method | Rate ratio = Black YPLL / White YPLL; `compute_disparity_severity(ratio)` |
| Output format | KPI rows: Black YPLL rate, White YPLL rate, ratio, HP2030 target (AH-01: 83.7 yr LE), flag color |
| Quality tier display | T3 — county-level ecological (badge: Use with caution) |
| Suppression handling | Display "Data not available" if county Black N<10 |
| New data needed | `cx__dl_chr_2025_ne_counties_by_race_long` — verify exists in iter.duckdb |
| HP2030 benchmark | AH-01: Life expectancy target 83.7 years (direction: higher is better) |

---

**PH-2 — Health Disparity Screener**

| Field | Value |
|---|---|
| tool_id | PH-2 |
| Category | Public Health — Screening |
| Current status | Partial (hardcoded fallback values) |
| Primary data source | `canonical_extended` table, health domain |
| Canonical indicators | `health.acs_ne_uninsured_black_vs_white_nh_2023` (T1), `health.medicaid_black_enrollee_share` (T3), `health.life_expectancy_tract_min` (T3), `health.acs_ne_insured_share_state_2023` (T3) |
| P-module integration | P2 (z-test on percent indicators), P6 (tier badge), P4 (suppression check), P7 (Cohen's d from proportions) |
| Statistical method | Two-proportion z-test; BH-corrected p-value; `interpret_cohens_d(d)` |
| Output format | Indicator card: disparity classification (HIGH/MODERATE/LOW/PARITY), rate ratio, Black value, White value, benchmark comparison, significance badge |
| Quality tier display | Show T1/T2/T3 badge per selected indicator |
| Suppression handling | For `health.cms_mmd_ne_ami_douglas_vs_state_2023` and `health.cms_mmd_ne_ami_lancaster_vs_state_2023` — display suppression notice instead of values |
| New data needed | None — uses existing canonical_extended rows |
| HP2030 benchmark | AHS-01: uninsured target 7.7% (SDOH-01: poverty target 7.5%) |

---

**PH-3 — Hospital Access Equity Panel**

| Field | Value |
|---|---|
| tool_id | PH-3 |
| Category | Public Health — Access |
| Current status | Partial (no live DuckDB query) |
| Primary data source | `cx__dl_trackc_sahie_2024_ne_county_all_races_age_sex_income` (SAHIE county uninsured by race) |
| Canonical fallback | `health.sahie_uninsured_allrace`, `health.sahie_uninsured_allrace_2024`, `health.medicaid_enrollee_race_share` |
| P-module integration | P3 (geography_level='state' for statewide aggregation), P6 (tier badge), P1 (RSE check on SAHIE estimates) |
| Statistical method | Statewide aggregation: SUM uninsured_count, AVG uninsured_pct by race_code; ratio Black/White |
| Output format | Multi-row panel: Black uninsured rate, White uninsured rate, ratio; Medicaid enrollment share; HPSA designation flag; access barrier composite |
| Quality tier display | T2 — SAHIE is race-stratified survey data (moderate confidence) |
| Suppression handling | SAHIE suppresses cells with CV>30%; display "Insufficient data" for suppressed county cells |
| New data needed | Verify `cx__dl_trackc_sahie_2024_ne_county_all_races_age_sex_income` table in iter.duckdb |
| HP2030 benchmark | AHS-01: uninsured 7.7%; show Nebraska Black uninsured gap to target |

---

**PH-4 — Mental Health Resource Gap**

| Field | Value |
|---|---|
| tool_id | PH-4 |
| Category | Public Health — Mental Health |
| Current status | Partial (hardcoded county values) |
| Primary data source | `cx__dl_trackc_sahie_2024_ne_county_all_races_age_sex_income` + `cx__dl_chr_2025_ne_counties_by_race_long` |
| P-module integration | P3 (county geography filter), P4 (suppression on small-county cells), P7 (disparity_severity) |
| Statistical method | JOIN SAHIE uninsured pct to CHR mental health providers per 100k; compute access gap = uninsured_pct × (1 - provider_coverage) |
| Output format | HPSA designation status, Black uninsured rate, access gap score (0–100), provider shortage flag |
| Quality tier display | T3 — ecological county-level data, not race-stratified providers |
| Suppression handling | Suppress county output if N<10 for either race in SAHIE; show statewide fallback |
| New data needed | Verify CHR `mental_health_providers_per_100k` column in `cx__dl_chr_2025_ne_counties_by_race_long` |
| HP2030 benchmark | No direct HP2030 mental health target; use evidence-based threshold: 1 provider per 500 residents |

---

**PH-5 — Environmental Burden Index**

| Field | Value |
|---|---|
| tool_id | PH-5 |
| Category | Public Health — Environmental |
| Current status | Partial (hardcoded LILA/poverty values) |
| Primary data source | `cx__dl_trackc_alice_2024_nebraska_counties_by_race` (ALICE distress by race) |
| Canonical fallback | No direct canonical indicator for LILA/food access |
| P-module integration | P3 (county geography), P7 (IoD across race groups on poverty), P6 (T3 tier — ecological) |
| Statistical method | LILA tract count by race; poverty-LILA intersection; IoD = `compute_index_of_disparity(rates, reference_rate)` |
| Output format | Food desert percentage, poverty-LILA intersection count, Black vs White exposure ratio, environmental burden composite (0–100) |
| Quality tier display | T3 — ALICE/LILA ecological data, not race-stratified by Census |
| Suppression handling | Display "Insufficient data" if county ALICE counts below threshold |
| New data needed | Verify `cx__dl_trackc_alice_2024_nebraska_counties_by_race` exists; confirm `food_access_flag` column |
| HP2030 benchmark | NWS-03: food access target ≤34.6% LILA; show Nebraska gap to target |

---

### Domain Group: URBAN PLANNING (UP)

**Domain filter label:** "Urban Planning" | `data-domain: urban`  
**Canonical indicators:** 0 rows (EMPTY — no canonical array in analyze_tools_data.json)  
**Allrace indicators:** 4 unique indicator IDs, 4 rows  
**DB tables in scope:** `cx__dl_trackc_alice_2024_nebraska_counties_by_race`, canonical_extended (housing domain)  

**CRITICAL GAP:** UP tools have no canonical Black/White comparison rows in the current export. The 4 allrace indicators (`acs5_2024.homeownership`, `acs5_2024.median_home_value`, `acs5_2024.moved_in_past_year`, `housing.pit_overall_homeless_representation_ratio`) provide all-race data only. These tools cannot perform Black/White disparity analysis until canonical housing indicators are added to the export.

**Required canonical indicators for UP (from canonical_extended):**
- `economics.acs_ne_median_home_value_black_vs_white_2023` (T1 — ACS race-stratified)
- `economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023` (T2)
- `economics.acs_ne_rent_cost_burden_30plus_2023` (T2)
- `housing.homeownership_rate_black_white` (T1 — if present)
- `health.hud_pit_ne_black_homelessness_rate` (from CL domain data)

---

**UP-1 — Segregation Index**

| Field | Value |
|---|---|
| tool_id | UP-1 |
| Category | Urban Planning — Segregation |
| Current status | Partial (geography filter hardcoded; real dissimilarity index missing) |
| Primary data source | `canonical_extended` housing domain + `social_justice.holc_ne_grade_distribution` |
| Allrace source | `acs5_2024.homeownership` (4 race groups) |
| P-module integration | P7 (IoD from homeownership rates across race groups), P3 (county/state geography), P6 (T2 for homeownership, T3 for HOLC) |
| Statistical method | Dissimilarity index proxy: sum(|Black_pct - White_pct|) / 2; HOLC grade correlation |
| Output format | Dissimilarity index (0–1), Black population concentration %, HOLC-grade correlation, segregation tier |
| Quality tier display | T2 for ACS homeownership data; T3 for HOLC historical data (1935–1937) |
| Suppression handling | HOLC has vintage_year=None; display "Historical 1935–1937" label |
| New data needed | Canonical housing Black/White homeownership pivot rows — currently only in economics domain |
| HP2030 benchmark | Evidence-based: homeownership parity (Black 48% → White 73% parity target) |

---

**UP-2 — Transit Equity Analyzer**

| Field | Value |
|---|---|
| tool_id | UP-2 |
| Category | Urban Planning — Transportation |
| Current status | Partial (no real canonical_extended query; hardcoded values) |
| Primary data source | `canonical_extended` civic domain — transportation/commute indicators |
| P-module integration | P2 (z-test if N available), P6 (T3 — CPS-sourced transit data has tiny N) |
| Statistical method | Rate ratio: Black transit use pct / White transit use pct |
| Output format | Public transit use % by race, carpool % by race, transit dependency ratio, Black/White transit gap |
| Quality tier display | T3 — CPS-based commute data has very small Nebraska N |
| Suppression handling | CPS civic indicators: check if `civic.cps_volunteering_ne_coverage` suppression pattern applies |
| New data needed | Verify canonical_extended has transit/commute indicators; civic domain has 5 indicators total |
| HP2030 benchmark | No direct HP2030 transit target; use equity threshold: Black transit gap <0.2 disparity |

---

**UP-3 — Green Space Access Gap**

| Field | Value |
|---|---|
| tool_id | UP-3 |
| Category | Urban Planning — Green Space |
| Current status | Partial (hardcoded output; no live query) |
| Primary data source | `cx__dl_trackc_alice_2024_nebraska_counties_by_race` |
| Canonical fallback | No direct green space canonical indicator — use LILA + poverty proxy |
| P-module integration | P7 (IoD: poverty-green space overlap), P3 (county level), P6 (T3 ecological) |
| Statistical method | LILA tract count by race (food_lila flag); poverty-green space correlation |
| Output format | LILA tract count by race, poverty-green space correlation, urban equity flag |
| Quality tier display | T3 — ALICE ecological county-level data |
| Suppression handling | Display county-level only where ALICE count >10 |
| New data needed | City Park Facts 2012 data already in iter.duckdb (round 34 Q.19) — verify table name for parks-by-race |
| HP2030 benchmark | NWS-03: food access ≤34.6% LILA; show Nebraska gap |

---

**UP-4 — Displacement Risk Score**

| Field | Value |
|---|---|
| tool_id | UP-4 |
| Category | Urban Planning — Housing Displacement |
| Current status | Partial (ZIP lookup has no crosswalk to county FIPS; hardcoded demo for 68102) |
| Primary data source | `cx__dl_trackc_alice_2024_nebraska_counties_by_race` + `canonical_extended` HMDA + housing cost burden |
| Allrace source | `acs5_2024.moved_in_past_year` (mobility proxy) |
| P-module integration | P2 (z-test on HMDA denial rate), P3 (ZIP→county geography crosswalk needed), P6 (T1 for HMDA, T2 for cost burden), P7 (disparity_severity on composite score) |
| Statistical method | Composite: weight × renter_cost_burden_ratio + weight × HMDA_denial_ratio + weight × ALICE_pct; tier by percentile |
| Output format | Composite displacement score (0–100), component breakdown, risk tier (CRITICAL/HIGH/MODERATE/LOW) |
| Quality tier display | Show per-component quality: T1 for HMDA denial, T2 for ACS cost burden, T3 for ALICE |
| Suppression handling | HMDA has black_n=white_n=null; use `economics.hmda_home_purchase_denial_race_2024` from allrace array |
| New data needed | ZIP→county FIPS crosswalk (geo_crosswalk.json) for the ZIP input field |
| HP2030 benchmark | Evidence-based: rent cost burden target ≤30% (HUD standard); owner cost burden target ≤22% |

---

**UP-5 — Infrastructure Investment Gap**

| Field | Value |
|---|---|
| tool_id | UP-5 |
| Category | Urban Planning — Infrastructure |
| Current status | Partial (hardcoded housing stats; no live query) |
| Primary data source | `canonical_extended` housing domain indicators |
| P-module integration | P2 (z-test on housing cost indicators), P3 (state geography), P6 (T2 for ACS housing), P7 (rate ratio, disparity_severity) |
| Statistical method | Rate ratios across housing indicators; disparity severity from `compute_disparity_severity` |
| Output format | Housing age distribution, incomplete plumbing rate by race, homeowner cost burden gap, infrastructure gap composite |
| Quality tier display | T2 for ACS owner cost burden; T1 for ACS 5-year homeownership |
| Suppression handling | `housing.hud_chas_ne_coverage` has white_n=0 — suppress and display notice |
| New data needed | Canonical housing Black/White pivot rows must be added to UP tool data export (currently only in economics domain) |
| HP2030 benchmark | Evidence-based: homeownership parity target 73% (White NE rate); owner cost burden target ≤22% |

---

### Domain Group: CONSTRUCTION PM (CP)

**Domain filter label:** "Construction PM" | `data-domain: construction`  
**Canonical indicators:** 27 rows (from economics domain — shared with EC and GW)  
**Allrace indicators:** 12 unique IDs, 66 rows  
**DB tables in scope:** `cx__dl_trackc_qwi_rh_ne_state_allind_a0_a0_2000_2025`, `cx__dl_trackc_sba_504_fy2010_present_260630`, `cx__dl_neoc_charges_by_basis_r9`, canonical_extended  

---

**CP-1 — Minority Contractor Pipeline**

| Field | Value |
|---|---|
| tool_id | CP-1 |
| Category | Construction PM — Workforce |
| Current status | Partial (county filter not wired; hardcoded EEO-4 values) |
| Primary data source | `canonical_extended` economics domain: `economics.abs_employer_firms_share_race`, `economics.eeo1_share_all_employees` |
| Allrace source | `economics.abs_employer_firms_share_race`, `economics.eeo1_share_all_employees` |
| P-module integration | P2 (z-test on firm share proportions), P4 (suppress `economics.black_owned_employer_firms` where white_n=0), P6 (T3 for ABS data), P7 (rate ratio, disparity_severity) |
| Statistical method | Rate ratio: Black employer firm share / White employer firm share; EEO-4 Black share in govt employment |
| Output format | Black employer firm count, EEO-4 Black share in govt employment, DBE-eligible firm estimate, utilization gap |
| Quality tier display | T3 — ABS Employer Firm data (non-race-stratified survey) |
| Suppression handling | `economics.black_owned_employer_firms` has white_n=0 — suppress white comparison, show Black absolute count only |
| New data needed | Verify `cx__dl_neoc_charges_by_basis_r9` for EEO-4 govt employment data |
| HP2030 benchmark | No direct HP2030 employer target; use disparity parity (Black employer share = Black population share ~6%) |

---

**CP-2 — DBE Goal Calculator**

| Field | Value |
|---|---|
| tool_id | CP-2 |
| Category | Construction PM — DBE Compliance |
| Current status | Partial (no real DBE formula; amount input not parsed) |
| Primary data source | `canonical_extended`: `economics.abs_employer_firms_share_race` for market share base |
| Secondary source | `cx__dl_trackc_sba_504_fy2010_present_260630` (SBA 504 loans NE) |
| P-module integration | P7 (compute_disparity_severity on Black/White firm share ratio), P6 (T3 for ABS data) |
| Statistical method | DBE goal = (Black_firm_share / total_market_share) × 0.8 × 100 (4/5ths adjustment); project $ input → dollar target |
| Output format | Recommended DBE goal %, dollar target, documentation requirements |
| Quality tier display | T3 — computed estimate from ABS data |
| Suppression handling | If `economics.black_owned_employer_firms` suppressed on white side, note that denominator uses all-employer base |
| New data needed | Verify `cx__dl_trackc_sba_504_fy2010_present_260630` has `borrower_race`, `gross_loan_amount`, `state_cd` columns |
| HP2030 benchmark | No direct HP2030 DBE target; use DOT threshold: 10% minimum DBE participation goal |

---

**CP-3 — Prevailing Wage Equity Check**

| Field | Value |
|---|---|
| tool_id | CP-3 |
| Category | Construction PM — Wages |
| Current status | Partial (no live QWI query; hardcoded wage disparity values) |
| Primary data source | `cx__dl_trackc_qwi_rh_ne_state_allind_a0_a0_2000_2025` (QWI construction industry NAICS 23) |
| Canonical fallback | `economics.unemployment_race_epi`, `acs5_2024.median_earnings_workers_16` |
| P-module integration | P3 (vintage tagging 2000–2025 trend), P7 (IoD across race groups on wages), P6 (T2 for QWI data) |
| Statistical method | QWI avg_earnings_per_job by race_code for NAICS 23; unemployment differential; housing wage ratio |
| Output format | Black vs White occupation share in construction, unemployment differential, housing wage ratio, prevailing wage equity flags |
| Quality tier display | T2 — QWI is race-stratified administrative data (Quarterly Census of Employment and Wages) |
| Suppression handling | QWI suppresses cells with fewer than 3 employers; display "Suppressed" for those cells |
| New data needed | Verify QWI table has `industry_code LIKE '23%'` (NAICS Construction) and `race_code IN ('B','W')` |
| HP2030 benchmark | Evidence-based: unemployment NAIRU target 4%; show Black-White gap |

---

**CP-4 — Section 3 Workforce Requirements**

| Field | Value |
|---|---|
| tool_id | CP-4 |
| Category | Construction PM — HUD Compliance |
| Current status | Partial (amount threshold logic not implemented; hardcoded pool estimates) |
| Primary data source | `cx__dl_trackc_alice_2024_nebraska_counties_by_race` (eligible pool: low-income workers) |
| Canonical fallback | `economics.acs_ne_poverty_rate_black_vs_white_2023`, `economics.acs_ne_per_capita_income_dp03_2023` |
| P-module integration | P3 (county geography for pool estimate), P6 (T3 for ALICE ecological), P4 (suppress if county N<10) |
| Statistical method | Section 3 trigger: project amount ≥$200k → 25% hire requirement; eligible pool = ALICE_pct × county_pop / 100 |
| Output format | Section 3 trigger status, hire % requirement, eligible pool size, documentation checklist |
| Quality tier display | T3 — ALICE is ecological county-level |
| Suppression handling | Display "Insufficient county data" if ALICE county cell suppressed |
| New data needed | ZIP→county FIPS crosswalk for the county selector; ALICE table column verification |
| HP2030 benchmark | No direct HP2030 target; use HUD Section 3 statutory threshold: 25% low-income hires |

---

**CP-5 — Community Benefit Tracker**

| Field | Value |
|---|---|
| tool_id | CP-5 |
| Category | Construction PM — Community Benefits |
| Current status | Partial (no living wage table query; hardcoded income/poverty benchmarks) |
| Primary data source | `canonical_extended`: `economics.acs_ne_mean_household_income_2023`, `economics.acs_ne_poverty_rate_black_vs_white_2023`, `economics.acs_ne_per_capita_income_dp03_2023` |
| Allrace source | `acs5_2024.median_household_income`, `acs5_2024.poverty_rate`, `acs5_2024.per_capita_income` |
| P-module integration | P2 (z-test on poverty rate), P7 (Cohen's d poverty: Black 24.14% n=21,597, White 8.31% n=121,519 → d=-0.4396), P6 (T1 for ACS poverty rate) |
| Statistical method | Median income by race; living wage target (MIT: Nebraska ~$18.65/hr single adult); poverty rate; CBA benchmark |
| Output format | Median income by race, living wage target, poverty rate, CBA benchmark template values |
| Quality tier display | T1 for ACS 5-year poverty rate and income (race-stratified N≥1,000) |
| Suppression handling | No suppression needed for core poverty/income indicators |
| New data needed | Verify MIT Living Wage data table (referenced as `cx__dl_livingwage` in verification spec) |
| HP2030 benchmark | SDOH-01: poverty target 7.5%; current Black Nebraska 24.14% → gap 16.64pp |

---

### Domain Group: ECONOMETRICS (EC)

**Domain filter label:** "Econometrics" | `data-domain: economics`  
**Canonical indicators:** 27 rows (shared with CP and GW)  
**Allrace indicators:** 12 unique IDs, 66 rows  
**DB tables in scope:** `cx__dl_trackc_qwi_rh_ne_state_allind_a0_a0_2000_2025`, `cx__dl_trackc_sba_504_fy2010_present_260630`, canonical_extended  

---

**EC-1 — Income Inequality Decomposition**

| Field | Value |
|---|---|
| tool_id | EC-1 |
| Category | Econometrics — Income |
| Current status | Partial (geography filter not wired to county-level query) |
| Primary data source | `canonical_extended`: `economics.acs_ne_mean_household_income_2023`, `economics.acs_ne_per_capita_income_dp03_2023`, `economics.acs_ne_poverty_rate_black_vs_white_2023` |
| Allrace source | `acs5_2024.median_household_income`, `acs5_2024.per_capita_income`, `acs5_2024.poverty_rate` |
| P-module integration | P1 (RSE check: Black MHI RSE=3.20%, White MHI RSE=0.50% — both reliable), P2 (z-test on poverty rate), P7 (Cohen's d poverty d=-0.4396 small), P6 (T1 for income/poverty) |
| Statistical method | Income gap = White MHI − Black MHI ($71,400 − $42,100 = $29,300); poverty rate ratio; per-capita income ratio; Gini proxy |
| Output format | Median household income Black vs White, income gap ($), per-capita income, poverty rate ratio, decomposition breakdown |
| Quality tier display | T1 — ACS 5-year race-stratified MHI and poverty rate (reliable MOE: Black RSE=3.20%) |
| Suppression handling | No suppression needed for core income indicators |
| New data needed | County-level ACS income data for geography filter (currently statewide only) |
| HP2030 benchmark | SDOH-01: poverty 7.5%; evidence-based: MHI parity (Black/White ratio = 1.0) |

---

**EC-2 — Labor Market Discrimination Index**

| Field | Value |
|---|---|
| tool_id | EC-2 |
| Category | Econometrics — Labor Market |
| Current status | Partial (no trend chart; hardcoded 3.7x ratio; no LAUS time series) |
| Primary data source | `cx__dl_trackc_qwi_rh_ne_state_allind_a0_a0_2000_2025` (2000–2025 employment by race) |
| Canonical fallback | `economics.unemployment_race_epi` (T2 — EPI LAUS analysis) |
| P-module integration | P3 (vintage range 2000–2025 for 16-year trend), P7 (IoD across race groups on employment), P6 (T2 for QWI) |
| Statistical method | Unemployment ratio by year; occupation dissimilarity index; 16-year trend from QWI |
| Output format | Black unemployment rate, White unemployment rate, ratio (~3.7x), occupation dissimilarity index, 16-year trend chart |
| Quality tier display | T2 — QWI administrative data, race-stratified |
| Suppression handling | QWI cell suppression (<3 employers); handle with "Suppressed" display |
| New data needed | Verify QWI table has `year`, `race_code`, `employment_end_quarter`, `avg_earnings_per_job` columns |
| HP2030 benchmark | Evidence-based: unemployment NAIRU 4%; Black unemployment gap to target |

---

**EC-3 — Business Formation Gap**

| Field | Value |
|---|---|
| tool_id | EC-3 |
| Category | Econometrics — Entrepreneurship |
| Current status | Partial (no live SBA table query; hardcoded firm count and HMDA values) |
| Primary data source | `cx__dl_trackc_sba_504_fy2010_present_260630` (SBA 504 loans Nebraska) |
| Canonical source | `economics.abs_employer_firms_share_race`, `economics.hmda_home_purchase_denial_race_2024` |
| P-module integration | P2 (z-test on HMDA denial rate ratio), P4 (suppress `economics.black_owned_employer_firms` where white_n=0), P6 (T3 for ABS, T1 for HMDA), P7 (disparity_severity on denial ratio) |
| Statistical method | Black employer firm count vs parity expectation; SBA loan count/amount by race; HMDA denial ratio = 2.30x |
| Output format | Black employer firm count vs expected (parity), SBA 504 loan count by race, HMDA denial ratio, capital access gap score |
| Quality tier display | T1 for HMDA 2024 (race-stratified, complete census); T3 for ABS employer firms |
| Suppression handling | HMDA 2024/2025: `economics.hmda_home_purchase_denial_race_2024` has non-null positive black_n/white_n — testable |
| New data needed | Verify SBA table: `borrower_race`, `gross_loan_amount`, `state_cd='NE'` columns |
| HP2030 benchmark | No direct HP2030 business target; use disparity parity threshold |

---

**EC-4 — Credit Access Disparity**

| Field | Value |
|---|---|
| tool_id | EC-4 |
| Category | Econometrics — Credit/Mortgage |
| Current status | Partial (year filter not wired to vintage column; hardcoded 1.88x ratio) |
| Primary data source | `canonical_extended`: `economics.hmda_home_purchase_denial_race_2024` (T1), `economics.hmda_home_purchase_denial_race_2025` (T1) |
| Allrace source | `economics.hmda_home_purchase_denial_race_2024` |
| P-module integration | P2 (z-test testable — HMDA has valid black_n/white_n), P6 (T1 for both HMDA years), P7 (disparity_severity: denial ratio 2.30x = severe) |
| Statistical method | Denial rate ratio; year-over-year trend (2024 vs 2025 vintage); action taken breakdown |
| Output format | Black denial rate, White denial rate, ratio (2.30x), year-over-year trend, action taken breakdown |
| Quality tier display | T1 — HMDA is a complete regulatory census with race-stratified data |
| Suppression handling | No suppression needed — HMDA is a regulatory census (all lenders report) |
| New data needed | Historical HMDA 2018–2023 vintage rows not currently in canonical_extended — needed for trend chart |
| HP2030 benchmark | Evidence-based: HMDA denial parity (Black/White ratio = 1.0); current ratio 2.30x → gap 1.30x |

---

**EC-5 — Economic Mobility Predictor**

| Field | Value |
|---|---|
| tool_id | EC-5 |
| Category | Econometrics — Composite Index |
| Current status | Partial (REI-NE formula not implemented; hardcoded composite; geography not wired) |
| Primary data source | `canonical_extended` — multiple domains aggregated |
| Allrace source | All 12 economics allrace indicators (66 rows) |
| P-module integration | P2 (BH FDR on all 31 testable indicators), P7 (IoD from domain-level rate ratios), P6 (mixed T1/T2/T3), P3 (geography level tagging) |
| Statistical method | REI-NE composite: geometric mean of parity scores per domain (income, homeownership, education, employment); weighted average |
| Output format | REI-NE composite score (0–100), component scores (income parity, homeownership parity, education parity, employment parity), tier classification |
| Quality tier display | Show T1/T2/T3 for each component indicator with explanation |
| Suppression handling | Exclude suppressed indicators from composite calculation; adjust denominator count |
| New data needed | County-level ACS data for geography filter; REI-NE formula specification |
| HP2030 benchmark | Use all 20 HP2030 entries for domain-level gaps; show gap to each applicable target |

---

### Domain Group: GRANT WRITING (GW)

**Domain filter label:** "Grant Writing" | `data-domain: grants`  
**Canonical indicators:** 27 rows (shared with CP and EC — full economics domain)  
**Allrace indicators:** 12 unique IDs, 66 rows  
**DB tables in scope:** `cx__dl_trackc_qwi_rh_ne_state_allind_a0_a0_2000_2025`, canonical_extended  

---

**GW-1 — Needs Statement Generator**

| Field | Value |
|---|---|
| tool_id | GW-1 |
| Category | Grant Writing — Needs Statement |
| Current status | Partial (no real canonical_extended query; hardcoded template with static values) |
| Primary data source | `canonical_extended` filtered by domain matching program area; top 5 worst disparities |
| P-module integration | P2 (is_significant flag for including indicators), P7 (disparity_severity for narrative tier), P6 (T1/T2 tier badge on cited statistics), P3 (geography_level for scope statement) |
| Statistical method | Rank by rate_ratio ASC (most severe first), LIMIT 5; use BH-corrected p_adj_bh for significance |
| Output format | 3–5 sentence needs statement with inline citations: "In [geography], Black residents face [black_value] compared to [white_value], a [ratio]x disparity (Source: [source_file], [vintage])" |
| Quality tier display | Show T1 badge only on cited statistics in generated text |
| Suppression handling | Exclude suppressed indicators from generated needs statement |
| New data needed | Geography-specific county-level data for Douglas/Lancaster county selectors |
| HP2030 benchmark | Include relevant HP2030 targets in needs statement text (e.g., SDOH-01 poverty 7.5%) |

---

**GW-2 — Target Population Data Pull**

| Field | Value |
|---|---|
| tool_id | GW-2 |
| Category | Grant Writing — Data Pull |
| Current status | Partial (domain dropdown not wired to live query) |
| Primary data source | `canonical_extended` filtered by domain |
| Allrace source | All 12 economics allrace indicators for economics domain |
| P-module integration | P2 (p_adj_bh column in table), P6 (data_quality_tier column), P4 (is_suppressed flag), P3 (geography_level, vintage_year columns) |
| Statistical method | Tabular output: all indicators in domain, sorted by rate_ratio ASC |
| Output format | HTML table: Indicator, Black Value, White Value, Rate Ratio, Unit, Year, Source, Quality Tier — ready to paste into grant |
| Quality tier display | Full column showing T1/T2/T3 for every row |
| Suppression handling | Display "[Suppressed]" in Black/White value cells for suppressed indicators |
| New data needed | None — uses existing canonical_extended; requires widening export to include all P-module columns |
| HP2030 benchmark | Add HP2030 target column where applicable (20 benchmark entries) |

---

**GW-3 — Comparable Outcomes Database**

| Field | Value |
|---|---|
| tool_id | GW-3 |
| Category | Grant Writing — Comparables |
| Current status | Partial (no real comparables database; hardcoded program examples) |
| Primary data source | `canonical_extended` filtered by domain + note field keyword matching |
| P-module integration | P7 (disparity_severity for comparable ranking), P6 (T1/T2 only for comparables) |
| Statistical method | Keyword match from program_type to domain; filter by note ILIKE '%program%'; rank by rate_ratio |
| Output format | 3–5 comparable program cards: program name, geography, population served, outcome metric, data source, years active |
| Quality tier display | Show T1/T2 comparables only (more credible for grant citation) |
| Suppression handling | Exclude suppressed indicators from comparables |
| New data needed | Dedicated comparables lookup table or note field conventions in canonical_extended |
| HP2030 benchmark | Include HP2030 progress metrics as comparables where applicable |

---

**GW-4 — Budget Justification Builder**

| Field | Value |
|---|---|
| tool_id | GW-4 |
| Category | Grant Writing — Budget |
| Current status | Partial (no live wage query; hardcoded cost-per-participant benchmarks) |
| Primary data source | `cx__dl_trackc_qwi_rh_ne_state_allind_a0_a0_2000_2025` (wage data by industry) |
| Canonical fallback | `acs5_2024.median_earnings_workers_16` (T1 for race-stratified wages) |
| P-module integration | P3 (vintage 2024 for most recent QWI wages), P6 (T2 for QWI administrative data), P7 (rate ratio on wages) |
| Statistical method | Average annual wage for target industry (QWI avg_earnings_per_job); overhead rate 10–15%; cost-per-participant = wage × 1.15 |
| Output format | Formatted budget narrative: cost-per-participant benchmark, median wage, overhead rate justification, total budget estimate |
| Quality tier display | T2 for QWI-sourced wage benchmarks |
| Suppression handling | QWI cell suppression (<3 employers) — use industry average fallback |
| New data needed | MIT Living Wage data (`cx__dl_livingwage` — verify exists in iter.duckdb) |
| HP2030 benchmark | No direct HP2030 budget target; use evidence-based living wage benchmarks |

---

**GW-5 — Logic Model Validator**

| Field | Value |
|---|---|
| tool_id | GW-5 |
| Category | Grant Writing — Logic Model |
| Current status | Partial (no NLP/keyword matching; free-text input not processed) |
| Primary data source | `canonical_extended` — keyword matched to program goal input |
| P-module integration | P2 (is_significant flag for outcome indicators), P7 (hp2030_gap for outcome targets), P6 (T1 preferred for logic model baselines) |
| Statistical method | Parse goal input → map to domain keywords → query canonical_extended WHERE label ILIKE '%keyword%' OR '%keyword2%'; return T1/T2 indicators as baselines |
| Output format | Logic model structure: Problem Statement → Inputs → Activities → Outputs → Outcomes (with canonical baseline values) → Impact |
| Quality tier display | Show T1/T2 badges only for logic model outcome indicators |
| Suppression handling | Exclude suppressed indicators from outcomes section |
| New data needed | Keyword-to-domain mapping table; NLP keyword extraction |
| HP2030 benchmark | Use `hp2030_gap(indicator_id, current_rate, hp2030_benchmarks)` to show gap to HP2030 target as measurable outcome |

---

### Domain Group: CONTRACT LAW (CL)

**Domain filter label:** "Contract Law" | `data-domain: legal`  
**Canonical indicators:** 7 rows (social_justice + housing domain)  
**Allrace indicators:** 5 unique IDs, 5 rows (social_justice domain)  
**DB tables in scope:** `cx__dl_neoc_charges_by_basis_r9`, `cx__dl_jj2025_petitions_by_race_r9__verified`, `cx__dl_ncc_traffic_stop_report_table_rows`, canonical_extended  

---

**CL-1 — Disparate Impact Calculator**

| Field | Value |
|---|---|
| tool_id | CL-1 |
| Category | Contract Law — Disparate Impact |
| Current status | Partial (JavaScript uses hardcoded values per policy type) |
| Primary data source | `cx__dl_neoc_charges_by_basis_r9` (employment) + `cx__dl_jj2025_petitions_by_race_r9__verified` (JJ) + `canonical_extended` (housing) |
| Allrace source | `social_justice.nibrs_arrestees_share_race`, `social_justice.juvenile_placement_race_share` |
| P-module integration | P2 (z-test on adverse impact ratio), P4 (suppress if N<10), P6 (T1 for HMDA, T3 for JJ/NEOC), P7 (disparity_severity on adverse impact ratio) |
| Statistical method | Adverse impact ratio = Black selection rate / White selection rate; 4/5ths rule test: PASS if ratio ≥ 0.80 |
| Output format | Adverse impact ratio, 4/5ths rule test result (PASS/BORDERLINE/FAIL), disparate impact finding, source citation |
| Quality tier display | Show source quality: T3 for NEOC/JJ administrative data; T1 for HMDA |
| Suppression handling | For `justice.fbi_cde_ne_arrests_years` — BOTH suppressed (black_n=3, white_n=0); display notice |
| New data needed | Verify table schemas: NEOC `charge_basis`, `race_code`; JJ `race_label`, `petitions_filed`, `adjudication_rate` |
| HP2030 benchmark | No direct HP2030 disparate impact target; use 4/5ths rule statutory threshold |

---

**CL-2 — Discrimination Evidence Compiler**

| Field | Value |
|---|---|
| tool_id | CL-2 |
| Category | Contract Law — Legal Brief |
| Current status | Partial (claim type selector not wired; hardcoded evidence block) |
| Primary data source | `cx__dl_neoc_charges_by_basis_r9` + `cx__dl_jj2025_petitions_by_race_r9__verified` + `canonical_extended` HMDA denial rate |
| P-module integration | P2 (p_adj_bh from BH FDR on all tested indicators for citation credibility), P7 (disparity_severity for legal weight), P6 (tier badge on each cited statistic) |
| Statistical method | UNION of NEOC charge counts + JJ adjudication rates + canonical HMDA ratio; disparity ratio with note on significance (p_adj_bh < 0.05) |
| Output format | Legal brief section: numbered evidence statements, cite-ready statistics, source citations in legal format, disparity ratio with significance note |
| Quality tier display | Show T1 badge for HMDA evidence; T3 badge for NEOC/JJ administrative data |
| Suppression handling | Exclude both-sides-suppressed indicators (`justice.fbi_cde_ne_arrests_years`) from legal brief |
| New data needed | Confirm NEOC table has `outcome` column (Cause/No Cause/Withdrawn); verify JJ table column names |
| HP2030 benchmark | Include baseline context: Nebraska Black incarceration rate vs HP2030 parity target |

---

**CL-3 — Fair Housing Violation Screener**

| Field | Value |
|---|---|
| tool_id | CL-3 |
| Category | Contract Law — Fair Housing |
| Current status | Partial (ZIP crosswalk to county not implemented; hardcoded output for 68102) |
| Primary data source | `cx__dl_trackc_alice_2024_nebraska_counties_by_race` + `canonical_extended` housing indicators |
| Canonical source | `economics.acs_ne_median_home_value_black_vs_white_2023` (T1), `social_justice.holc_ne_grade_distribution` (T3), `social_justice.holc_ne_hazardous_areas_omaha_lincoln` (T3, partially suppressed) |
| P-module integration | P2 (z-test on HMDA denial rate), P3 (ZIP→county geography crosswalk), P4 (suppress `social_justice.holc_ne_hazardous_areas_omaha_lincoln` where black_n=5), P6 (mixed T1/T3), P7 (disparity_severity on composite score) |
| Statistical method | Fair housing risk composite: (homeownership_gap × 0.4) + (HMDA_denial_ratio × 0.4) + (ALICE_pct × 0.2); normalize to 0–100 |
| Output format | Fair housing violation risk score (0–100), component scores, risk classification (HIGH/MODERATE/LOW), recommended legal theory |
| Quality tier display | Show per-component quality: T1 for HMDA and home value, T3 for HOLC/ALICE |
| Suppression handling | HOLC hazardous areas: black_n=5 (5 HOLC areas, not respondents) — display with geographic note, not standard suppression |
| New data needed | ZIP→county FIPS crosswalk in geo_crosswalk.json |
| HP2030 benchmark | Evidence-based: homeownership parity target (Black 48% → White 73%); rent burden target ≤30% |

---

**CL-4 — Title VI Compliance Checker**

| Field | Value |
|---|---|
| tool_id | CL-4 |
| Category | Contract Law — Title VI |
| Current status | Partial (program type selector not wired to domain mapping; hardcoded checklist) |
| Primary data source | `canonical_extended` filtered by domain matching program type; WHERE rate_ratio < 0.8 |
| P-module integration | P2 (p_adj_bh for significance of disparate impact finding), P6 (T1/T2 preferred for compliance), P7 (disparity_severity threshold: rate_ratio < 0.8 → 4/5ths rule trigger) |
| Statistical method | Filter canonical indicators by domain + rate_ratio < 0.8 (4/5ths rule trigger); rank by rate_ratio ASC |
| Output format | Title VI compliance checklist: required demographic data disclosures, 4/5ths threshold test results, recommended mitigation measures, citation to 28 C.F.R. Part 42, specific disparate impact findings |
| Quality tier display | Show only T1/T2 findings in compliance checklist (administrative data credibility) |
| Suppression handling | Exclude suppressed indicators from compliance findings |
| New data needed | Program type → domain mapping table (Housing→housing, Workforce→workforce, Health→health, Transportation→civic, Education→education) |
| HP2030 benchmark | Reference HP2030 baselines as comparators in compliance analysis |

---

**CL-5 — Pattern and Practice Documenter**

| Field | Value |
|---|---|
| tool_id | CL-5 |
| Category | Contract Law — Pattern Analysis |
| Current status | Partial (Employment/JJ/Traffic: all hardcoded values; no live table queries) |
| Primary data source | `cx__dl_neoc_charges_by_basis_r9` (Employment) + `cx__dl_jj2025_petitions_by_race_r9__verified` (JJ) + `cx__dl_ncc_traffic_stop_report_table_rows` (Traffic) |
| Allrace source | `social_justice.nibrs_arrestees_share_race`, `social_justice.nibrs_offenders_share_race`, `social_justice.nibrs_victims_share_race`, `social_justice.jail_booking_race_share`, `social_justice.juvenile_placement_race_share` |
| P-module integration | P2 (z-test on year-over-year charge/stop counts), P3 (vintage range for multi-year trend), P7 (disparity_severity on trend ratio), P6 (T3 for all three administrative data sources) |
| Statistical method | Multi-year trend: disparity index = (stop_count / population_pct) by race and year; Chi-squared pattern test; classify as SYSTEMATIC/EPISODIC/ANOMALOUS |
| Output format | Statistical pattern documentation: trend data (multi-year), disparity ratio, Chi-squared or rate ratio test, pattern finding, recommended legal intervention |
| Quality tier display | T3 for all three data sources (administrative records, not race-stratified surveys) |
| Suppression handling | For `justice.fbi_cde_ne_arrests_years` — BOTH sides suppressed; use `social_justice.nibrs_arrestees_share_race` from allrace array instead |
| New data needed | Verify `cx__dl_ncc_traffic_stop_report_table_rows` has `year`, `race_code`, `stop_count`, `population_pct` columns |
| HP2030 benchmark | No direct HP2030 target for traffic stops; use equity parity threshold (Black stop rate / population share = 1.0) |

---

## 3. Statistical Capabilities Matrix

Which P-module applies to each tool:

| Tool | P1 MOE/RSE | P2 z-test | P3 Geo/Vintage | P4 Suppression | P5 Manifest | P6 Quality Tier | P7 Effect Size / HP2030 |
|---|---|---|---|---|---|---|---|
| PH-1 | — | — | county | county N<10 | — | T3 | severity, AH-01 |
| PH-2 | RSE check | z-test | state | 2 suppressed | — | T1/T2/T3 | Cohen's d, AHS-01 |
| PH-3 | RSE check | — | state | SAHIE CV>30% | — | T2 | AHS-01 |
| PH-4 | — | — | county | county N<10 | — | T3 | severity |
| PH-5 | — | — | county | ALICE N<10 | — | T3 | IoD, NWS-03 |
| UP-1 | — | — | county/state | HOLC 2 rows | — | T2/T3 | IoD homeownership |
| UP-2 | — | z-test | state | CPS tiny N | — | T3 | rate ratio |
| UP-3 | — | — | county | ALICE N<10 | — | T3 | IoD, NWS-03 |
| UP-4 | — | z-test | ZIP→county | — | — | T1/T2/T3 | severity, rent burden |
| UP-5 | — | z-test | state | HUD white_n=0 | — | T1/T2 | severity |
| CP-1 | — | z-test | state/county | ABS white_n=0 | — | T3 | severity |
| CP-2 | — | — | state | ABS white_n=0 | — | T3 | — |
| CP-3 | — | — | state/trend | QWI cell | — | T2 | IoD, unemployment |
| CP-4 | — | — | county | ALICE N<10 | — | T3 | — |
| CP-5 | RSE | z-test | state | — | — | T1 | Cohen's d, SDOH-01 |
| EC-1 | RSE check | z-test | state | — | — | T1 | Cohen's d, SDOH-01 |
| EC-2 | — | — | state/trend | QWI cell | — | T2 | IoD |
| EC-3 | — | z-test | state | ABS white_n=0 | — | T1/T3 | severity |
| EC-4 | — | z-test | state | — | — | T1 | severity |
| EC-5 | — | BH FDR | state/county | varies | — | mixed | IoD, HP2030 all |
| GW-1 | — | sig. flag | varies | exclude suppressed | — | T1 cited | hp2030_gap |
| GW-2 | — | p_adj_bh col | state | flag column | — | full column | hp2030 col |
| GW-3 | — | sig. flag | state | exclude suppressed | — | T1/T2 only | hp2030_gap |
| GW-4 | — | — | trend | QWI cell | — | T2 | rate ratio wages |
| GW-5 | — | sig. flag | state | exclude suppressed | — | T1/T2 | hp2030_gap |
| CL-1 | — | z-test | state | 1 both-suppressed | — | T1/T3 | severity, 4/5ths |
| CL-2 | — | p_adj_bh | state | exclude both-supp | — | T1/T3 | severity |
| CL-3 | — | z-test | ZIP→county | HOLC partial | — | T1/T3 | severity |
| CL-4 | — | p_adj_bh | varies | exclude suppressed | — | T1/T2 | — |
| CL-5 | — | z-test | trend | both-supp FBI | — | T3 | severity |

---

## 4. Data Sourcing Plan

### 4.1 Currently Available (Canonical JSON)

The following are available in `analyze_tools_data.json` as of the current export:

- **PH canonical (9 rows):** health domain indicators — testable via P2 for percent indicators
- **CP/EC/GW canonical (27 rows):** economics domain indicators — 31 testable indicators across all domains
- **CL canonical (7 rows):** social_justice + HUD PIT indicators
- **UP canonical (0 rows):** EMPTY — housing indicators not exported to analyze_tools_data.json

### 4.2 Required Export Script Changes

The file `nebraska-equity-atlas/scripts/export_prebuilt_json.py` must be widened to include:

```python
# Current (strips critical fields):
"SELECT indicator_id, domain, black, white, vintage FROM canonical_extended"

# Required (full P-module support):
"SELECT indicator_id, domain, label, black, white, black_n, white_n, unit, vintage, source_file, rate_ratio, ci_lower, ci_upper FROM canonical_extended"
```

Then apply P-module wrappers in order:
1. `add_moe_fields(df, con)` — P1: adds moe_black, moe_white, rse_black, rse_white
2. `run_significance_tests(df, rate_scale=100.0, alpha=0.05)` — P2: adds z_stat, p_value, p_adj_bh, is_significant, disparity_direction
3. `add_geography_fields(df)` — P3: adds geography_level, vintage_year
4. `add_suppression_flags(df)` — P4: adds is_suppressed, suppression_reason
5. `assign_quality_tiers(df)` — P6: adds data_quality_tier
6. `add_effect_sizes(df)` + `add_hp2030_gaps(df, benchmarks)` — P7: adds cohens_d, disparity_severity, hp2030_target, hp2030_gap_pp

### 4.3 DuckDB Tables for Deep Analysis Tools

These cx__dl_ tables power the interactive queries in the Analyze tools. Each must be verified as present in iter.duckdb:

| Table | Used by | Priority | Status |
|---|---|---|---|
| `cx__dl_chr_2025_ne_counties_by_race_long` | PH-1, PH-4, UP-1 | HIGH | Referenced in round 32+ |
| `cx__dl_trackc_sahie_2024_ne_county_all_races_age_sex_income` | PH-3, PH-4 | HIGH | SAHIE 2008–2024 acquired round 16 |
| `cx__dl_trackc_alice_2024_nebraska_counties_by_race` | PH-5, UP-3, UP-4, CP-4, CL-3 | HIGH | ALICE 2024 Nebraska |
| `cx__dl_trackc_qwi_rh_ne_state_allind_a0_a0_2000_2025` | CP-3, EC-2, GW-4 | HIGH | QWI 2000–2025 acquired |
| `cx__dl_trackc_sba_504_fy2010_present_260630` | CP-2, EC-3 | MEDIUM | SBA 504 acquired |
| `cx__dl_neoc_charges_by_basis_r9` | CP-1, CL-1, CL-2, CL-5 | HIGH | Present (round 9+ verified) |
| `cx__dl_jj2025_petitions_by_race_r9__verified` | CL-1, CL-2, CL-5 | HIGH | Present (round 9+ verified) |
| `cx__dl_ncc_traffic_stop_report_table_rows` | CL-5 | MEDIUM | Present (round 32) |
| `cx__dl_livingwage` | CP-5, GW-4 | LOW | Verify — referenced in verification spec |
| `cx__dl_legiscan_109th_bills` | Legislation page | MEDIUM | Likely missing — not in critical 14 |

### 4.4 UP Domain Gap — Housing Canonical Indicators

The UP tool group has ZERO canonical rows. The following economics domain indicators in canonical_extended contain the housing data UP tools need and must be added to the UP tool data export:

- `economics.acs_ne_median_home_value_black_vs_white_2023` — T1
- `economics.acs_ne_median_home_value_county_range_2023` — T3
- `economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023` — T2
- `economics.acs_ne_rent_cost_burden_30plus_2023` — T2
- `economics.acs_ne_housing_physical_conditions_2023` — T3
- `economics.acs_ne_housing_pre1940_share_2023` — T3
- `health.hud_pit_ne_black_homelessness_rate` — T3 (from CL domain)

**Fix:** When building the UP tool data payload, expand the canonical query to include housing domain indicators in addition to the allrace array:
```sql
SELECT * FROM canonical_extended WHERE domain IN ('housing', 'economics')
AND indicator_id IN ('<above list>')
```

---

## 5. Quality-Tier Display Specification

Consistent UI treatment across all 30 tools using USWDS tokens:

### 5.1 Badge Rendering

```typescript
const TIER_DISPLAY = {
  1: { label: 'High confidence', badgeClass: 'usa-tag--green',  icon: null },
  2: { label: 'Moderate',        badgeClass: 'usa-tag--gold',   icon: null },
  3: { label: 'Use with caution', badgeClass: 'usa-tag--orange', icon: null },
  4: { label: 'Suppressed',      badgeClass: 'usa-tag--red',    icon: null },
}
```

### 5.2 Placement Rules

| Context | Placement |
|---|---|
| Tool output panel header | Dominant tier of data used in analysis |
| Individual indicator row | Inline badge after indicator label |
| Citation in GW needs statement | "(T1)" suffix in citation text |
| CL legal brief | Quality footnote at end of evidence block |
| Suppressed indicator | Replace values with "[Data suppressed]" + red badge |

### 5.3 Significance Display

For tools using P2 (z-test), show significance alongside rate ratio:

```
Poverty rate disparity: 2.73× ★  (p_adj_bh < 0.001, z=12.4)
Voter registration gap: 1.46×    (p_adj_bh = 0.08, not significant)
```

`★` = BH-corrected significant at α=0.05; shown only where is_significant=True.

### 5.4 HP2030 Gap Display

For tools using P7 HP2030 benchmarks:

```
Current Black rate:   24.14%
HP2030 target:         7.5%  (SDOH-01)
Gap to target:        16.6pp
Nebraska White rate:   8.31%  [already at target]
```

---

## 6. Priority Implementation Order

Based on data availability, user impact, and legal/grant use case criticality:

### Tier A — Implement First (data ready, high impact)

1. **GW-2 — Target Population Data Pull** — Highest grant utility; pure table display of existing canonical data; zero new data needed; just wire domain dropdown to live query
2. **EC-4 — Credit Access Disparity** — HMDA 2024/2025 is T1 and testable; existing canonical rows; just wire year filter to vintage column
3. **CP-5 / EC-1 — Community Benefit Tracker / Income Inequality** — T1 poverty/income data, RSE validated, Cohen's d validated (d=-0.4396); just wire geography selector
4. **PH-2 — Health Disparity Screener** — T1 uninsured data available; z-test ready; just wire indicator dropdown to canonical_extended
5. **CL-4 — Title VI Compliance Checker** — Uses existing canonical_extended WHERE rate_ratio < 0.8; just wire program type to domain mapping

### Tier B — Implement Second (cx__dl_ tables verified, medium complexity)

6. **PH-1 — Premature Death Gap Calculator** — Requires `cx__dl_chr_2025_ne_counties_by_race_long`; verify table, wire county selector
7. **CL-1 — Disparate Impact Calculator** — Requires NEOC + JJ tables (verified rounds 9+); wire policy type selector
8. **CL-2 — Discrimination Evidence Compiler** — Same tables as CL-1; add UNION query and legal formatting
9. **EC-2 — Labor Market Discrimination Index** — Requires QWI table; wire trend chart
10. **EC-3 — Business Formation Gap** — Requires SBA table; verify columns

### Tier C — Implement Third (new data or complex crosswalk needed)

11. **UP-4 — Displacement Risk Score** — Needs ZIP→county crosswalk
12. **CL-3 — Fair Housing Violation Screener** — Needs ZIP→county crosswalk
13. **PH-3 — Hospital Access Equity Panel** — Verify SAHIE table schema
14. **CP-1 — Minority Contractor Pipeline** — Needs EEO-4 from NEOC table; verify columns
15. **GW-1 — Needs Statement Generator** — Needs geography-specific data for county selector

### Tier D — Implement Last (most complex or missing data)

16. **EC-5 — Economic Mobility Predictor** — REI-NE formula specification needed
17. **UP-1 — Segregation Index** — Needs dissimilarity index implementation; HOLC data gap
18. **UP-2 through UP-5** — Need housing canonical indicators added to UP export
19. **GW-5 — Logic Model Validator** — Needs keyword extraction logic
20. **CL-5 — Pattern and Practice Documenter** — Needs traffic stop table schema verification

---

## 7. TypeScript Data Contracts

### 7.1 Core Analyze Tool Props (extends existing types.ts)

```typescript
// Base type for all 30 tool output rows
interface AnalyzeToolRow {
  indicator_id: string;
  domain: string;
  label: string;
  black: number | null;
  white: number | null;
  unit: string;
  vintage: string;
  
  // P-module fields (injected by export pipeline)
  rate_ratio: number | null;
  data_quality_tier: 1 | 2 | 3 | 4;
  is_suppressed: boolean;
  suppression_reason: string | null;
  
  // P2 significance (null if not testable)
  z_stat: number | null;
  p_value: number | null;
  p_adj_bh: number | null;
  is_significant: boolean | null;
  disparity_direction: 'Black_higher' | 'White_higher' | 'parity' | null;
  
  // P7 effect sizes
  cohens_d: number | null;
  cohens_d_interpretation: 'negligible' | 'small' | 'medium' | 'large' | 'unknown' | null;
  disparity_severity: 'none' | 'mild' | 'moderate' | 'severe' | 'extreme' | 'unknown' | null;
  
  // P7 HP2030
  hp2030_target: number | null;
  hp2030_objective_id: string | null;
  hp2030_gap_pp: number | null;
  
  // P3 geography
  geography_level: 'state' | 'county' | 'tract' | 'zcta' | 'unknown';
  vintage_year: number | null;
}

// Tool input props (shared across all tools in a domain group)
interface AnalyzeToolData {
  tool_id: string;
  domain: string;
  canonical: AnalyzeToolRow[];
  allrace: AllraceRow[];
}

// Allrace row (from canonical_extended_allrace)
interface AllraceRow {
  indicator_id: string;
  domain: string;
  label: string;
  race_code: string;
  race_label: string;
  value: number | null;
  unit: string;
  vintage: string;
  note: string | null;
}
```

### 7.2 Tool-Specific Output Props

```typescript
// PH-1: Premature Death Gap Calculator
interface PH1Output {
  county: string;
  black_ypll: number | null;
  white_ypll: number | null;
  ratio: number | null;
  hp2030_le_target: 83.7;
  flag_color: 'flag-red' | 'flag-gold' | 'flag-green';
  suppressed: boolean;
}

// PH-2: Health Disparity Screener
interface PH2Output {
  indicator_id: string;
  label: string;
  black_value: number | null;
  white_value: number | null;
  rate_ratio: number | null;
  classification: 'HIGH' | 'MODERATE' | 'LOW' | 'PARITY';
  is_significant: boolean | null;
  p_adj_bh: number | null;
  data_quality_tier: 1 | 2 | 3 | 4;
  hp2030_target: number | null;
  hp2030_gap_pp: number | null;
  suppressed: boolean;
}

// EC-4: Credit Access Disparity
interface EC4Output {
  year: number;
  black_denial_rate: number | null;
  white_denial_rate: number | null;
  ratio: number | null;
  is_significant: boolean | null;
  data_quality_tier: 1; // Always T1 for HMDA
}

// GW-1: Needs Statement Generator
interface GW1Output {
  paragraph: string;
  citations: Array<{
    indicator_id: string;
    label: string;
    black_value: number;
    white_value: number;
    ratio: number;
    source: string;
    year: string;
    tier: 1 | 2 | 3;
    hp2030_target: number | null;
  }>;
}

// CL-1: Disparate Impact Calculator
interface CL1Output {
  policy_type: 'Employment' | 'Juvenile Justice' | 'Housing';
  adverse_impact_ratio: number | null;
  four_fifths_pass: boolean | null;
  finding: 'PASS' | 'BORDERLINE' | 'FAIL';
  black_rate: number | null;
  white_rate: number | null;
  source_citation: string;
  data_quality_tier: 1 | 2 | 3;
  suppressed: boolean;
}

// Race chart color tokens (USWDS custom tokens)
const RACE_COLORS = {
  Black:         '#1E3A5F',
  White:         '#6B7280',
  Hispanic:      '#92400E',
  Asian:         '#065F46',
  AIAN:          '#7C3D12',
  NHPI:          '#1E40AF',
  Multiracial:   '#5B21B6',
} as const;
```

---

## 8. Known Gaps and Dependencies

### 8.1 Export Pipeline Changes Required

The current `export_prebuilt_json.py` strips all P-module fields before export. **No P-module integration is possible without first widening the export SELECT.** This is the single highest-priority change before any tool implementation.

### 8.2 Analyze Page Not Yet Built

`nebraska-equity-atlas/src/app/analyze/` does not exist. The 30 tools are currently only in the HTML wireframe artifact (`74a62a04`). The Next.js Analyze page must be built from scratch, with:
- Domain filter sidebar with 6 pills
- Tool grid (`.az-grid`) with 30 tool cards
- Each tool card: title, description, input controls, "Run Analysis" button, output div
- DuckDB-WASM singleton (`lib/duckdb.ts`) replacing hardcoded JavaScript variables

### 8.3 DuckDB-WASM Not Implemented

All 30 tool functions currently use hardcoded JavaScript variables (`employment_neoc`, `black_jj`, etc.). The DuckDB-WASM singleton with `"use client"` guard and `typeof window !== "undefined"` check must be built before any live queries can run.

### 8.4 DB Catalog Files Pending

`pipeline/docs/DB_catalog_health_census.json` and `pipeline/docs/DB_catalog_economic_labor.json` were being generated by parallel sessions (atlas-db-health, atlas-db-economic) at the time this strategy was written. These catalogs will enable:
- Verification of all cx__dl_ table schemas listed above
- Discovery of additional indicator tables for currently-empty tools
- Column name validation before writing DuckDB-WASM queries

### 8.5 UP Domain Canonical Gap

UP-1 through UP-5 have zero canonical rows. All 5 tools are non-functional for Black/White disparity analysis until the export pipeline includes housing domain canonical indicators. This is a data architecture decision: either (a) expand the UP tool data to include housing domain canonical rows, or (b) build a separate housing-canonical export and merge it at the tool level.

### 8.6 Composite Index Explorer Missing

The verification spec (Phase 3E/4E) requires a second view on the Analyze page: a composite index explorer with MapLibre choropleth, HP2030 benchmarks, and 16-year trend chart. This is SEPARATE from the 30-tool grid and was absent from the wireframe. It must be designed and implemented separately from this tool catalog.

---

## 9. Quick Reference — Canonical Indicator IDs by Domain

### Health (PH tools)
`health.acs_ne_insured_share_state_2023`, `health.acs_ne_uninsured_black_vs_white_nh_2023`, `health.cms_mmd_ne_ami_county_range_2023`, `health.cms_mmd_ne_ami_douglas_vs_state_2023` (suppressed), `health.cms_mmd_ne_ami_lancaster_vs_state_2023` (suppressed), `health.hrsa_hpsa_ne_primary_care`, `health.life_expectancy_tract_gap`, `health.life_expectancy_tract_min`, `health.medicaid_black_enrollee_share`

### Economics / Housing (CP/EC/GW/UP tools)
`economics.acs_ne_housing_physical_conditions_2023`, `economics.acs_ne_housing_pre1940_share_2023`, `economics.acs_ne_mean_household_income_2023`, `economics.acs_ne_median_gross_rent_2023`, `economics.acs_ne_median_home_value_black_vs_white_2023`, `economics.acs_ne_median_home_value_county_range_2023`, `economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023`, `economics.acs_ne_per_capita_income_dp03_2023`, `economics.acs_ne_poverty_rate_black_vs_white_2023`, `economics.acs_ne_rent_cost_burden_30plus_2023`, plus 17 more economics indicators

### Social Justice (CL tools)
`health.hud_pit_ne_black_homelessness_rate`, `health.hud_pit_ne_black_share`, `justice.fbi_cde_ne_arrests_years` (both suppressed), `justice.omaha_pd_incident_concentration`, `social_justice.holc_ne_grade_distribution`, `social_justice.holc_ne_hazardous_areas_omaha_lincoln` (partially suppressed), `social_justice.vera_ne_jail_population_black_vs_white`

---

*Document generated by analysis-strategy session, 2026-12-07. References: P1–P7 hand-over notes, wireframe pages 1–8 breakdown, analyze_tools_data.json structure inspection.*
