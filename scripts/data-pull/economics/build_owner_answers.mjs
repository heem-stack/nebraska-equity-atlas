#!/usr/bin/env node
// Builds owner-answers-data-gap-econ.json (metadata only). Reads the registry for labels; writes ONLY to the notes folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const NOTES = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574';
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/indicator_registry.json'), 'utf8')).indicators;
const lab = (id) => reg[id].label;

const NEA = 'National Equity Atlas (PolicyLink and USC Equity Research Institute)';
const source = {}; const unknown = {};

// ---- National Equity Atlas ids: evidence = id prefix, source tables cx__dl_trackc_nea_*_nebraska_geos (row `source` field /
// docs/staging-regen-commands.md), and the IPUMS measure codes in the rows (e.g. pPOV_100_ipums, MEDWAGE_CURRdlrs_ipums).
const NEA_DATED = ['nea_automation_risk_20230705', 'nea_business_ownership_20230111', 'nea_commmute_time_20221117', 'nea_disconnected_youth_20230120', 'nea_economics_income_growth', 'nea_economics_income_inequality', 'nea_economics_racial_equity_in_income', 'nea_employment_20220725', 'nea_future_ready_jobs_20230814', 'nea_income_growth_20230405', 'nea_income_inequality_20221118', 'nea_job_and_wage_growth_20230316', 'nea_neighborhood_poverty_20230105', 'nea_occupation_segregation_20220718', 'nea_racial_equity_in_income_20230418', 'nea_unemployment_20230110', 'nea_wages_15hr_20221122', 'nea_wages_median_20221021', 'nea_workforce_20220729', 'nea_working_poor_20221207'];
const NEA_STAGING = ['nea.business_ownership_per_100lf', 'nea.business_revenue_per_firm', 'nea.employment_population_ratio', 'nea.future_ready_jobs_pct', 'nea.gdp_racial_equity_gap_usd', 'nea.household_income_p20', 'nea.household_income_p95', 'nea.income_growth_p20_2000_2022', 'nea.income_growth_p50_2000_2022', 'nea.income_growth_p80_2000_2022', 'nea.joblessness_rate', 'nea.labor_force_participation_rate', 'nea.median_hourly_wages_25_64', 'nea.neighborhood_poverty_exposure', 'nea.occupational_employment_share', 'nea.poverty_200pct', 'nea.poverty_children_5to17', 'nea.poverty_children_lt5', 'nea.poverty_deep_150pct', 'nea.poverty_seniors', 'nea.poverty_working_age', 'nea.poverty_young_adults', 'nea.workers_earning_above_15hr', 'nea.working_poor_rate', 'nea.working_poor_rate_150pct'];
for (const id of [...NEA_DATED, ...NEA_STAGING]) source[id] = `${NEA}, "${lab(id)}" indicator for Nebraska geographies`;

// ---- WF004-WF008, SS002: same IPUMS measure codes as the National Equity Atlas ids (MEDWAGE_CURRdlrs_ipums, pPOV_100_ipums, Nemp_civ_16pls_ipums, phipov_acsglyt)
for (const id of ['WF004', 'WF005', 'WF006', 'WF007', 'WF008', 'SS002'])
  source[id] = `National Equity Atlas (PolicyLink and USC Equity Research Institute), IPUMS USA American Community Survey microdata: ${lab(id)}`;
// ---- WF001-WF003, SS001: same, and value-checked against ACS 5-year subject tables (scripts/data-quality/reports/census-verification.json, 2023 county: 481/481, 533/533, 533/533, 530 cells 99.1%)
source.WF001 = 'National Equity Atlas (PolicyLink and USC Equity Research Institute), IPUMS USA ACS microdata; values match U.S. Census Bureau ACS 5-Year subject table S2301 (unemployment rate)';
source.WF002 = 'National Equity Atlas (PolicyLink and USC Equity Research Institute), IPUMS USA ACS microdata; values match U.S. Census Bureau ACS 5-Year subject table S2301 (employment-population ratio)';
source.WF003 = 'National Equity Atlas (PolicyLink and USC Equity Research Institute), IPUMS USA ACS microdata; values match U.S. Census Bureau ACS 5-Year subject table S2301 (labor force participation)';
source.SS001 = 'National Equity Atlas (PolicyLink and USC Equity Research Institute), IPUMS USA ACS microdata; values match U.S. Census Bureau ACS 5-Year subject table S1701 (poverty rate)';

// ---- verified against the Census API in this session (owner-evidence-data-gap-econ.json)
source.per_capita_income = 'U.S. Census Bureau, American Community Survey 5-Year Estimates (2022), Table B19301 (per capita income) race iterations B-I';
source.nea_economics_snap_takeup = 'U.S. Census Bureau, American Community Survey 5-Year Estimates (2024): SNAP receipt by race of householder (Table B22005) and poverty status by race (Table B17001); take-up ratio is derived (SNAP share divided by poverty share)';

// ---- race basis
const concepts = {
  B: 'Black or African American Alone', C: 'American Indian and Alaska Native Alone', D: 'Asian Alone', E: 'Native Hawaiian and Other Pacific Islander Alone', F: 'Some Other Race Alone', G: 'Two or More Races', H: 'White Alone, Not Hispanic or Latino', I: 'Hispanic or Latino',
};
const race_basis = {
  per_capita_income: {
    code: 'acs_iteration', verified: true, table: 'B19301',
    why: 'api.census.gov/data/2022/acs/acs5/groups/B19301{B..I}: concepts "...(White Alone, Not Hispanic or Latino)" = iteration H, "...(Hispanic or Latino)" = I, B-G "<race> Alone" / "Two or More Races" with no ethnicity restriction. Value check: all 424 county cells of per_capita_income (2022) equal B19301_001E of the matching iteration within $1 (White=H, Black=B, Hispanic=I, Asian=D, AIAN=C, NHPI=E, Multiracial=G).',
  },
  nea_economics_snap_takeup: {
    code: 'acs_iteration', verified: true, table: 'B22005',
    why: 'api.census.gov ACS 5-year 2024 groups: B22005B "Receipt of Food Stamps/SNAP ... by Race of Householder (Black or African American Alone)", B22005H "(White Alone, Not Hispanic or Latino)", B22005I "(Hispanic or Latino)"; B17001H concept "Poverty Status ... (White Alone, Not Hispanic or Latino)". State 2024 values reproduce the rows: SNAP share B 24.455 / H 6.339 / I 13.821 and poverty share B 26.6259 / H 8.3546 / I 16.4277 (exact to 4 decimals); ratio = SNAP share / poverty share.',
  },
  bls_laus_labor_force: {
    code: 'not_applicable', verified: true, table: 'LAUS',
    why: 'BLS Local Area Unemployment Statistics are published by geographic area only (https://www.bls.gov/lau/); the pull (scripts/data-pull/economics/bls_laus.py, measure 006) keeps only the all-groups series and the file carries only an "All" row.',
  },
  'economics.occupational_representation': {
    code: 'nonhispanic_all', verified: true,
    why: 'Category list of the rows themselves: "White, non-Hispanic", "Black, non-Hispanic", "Asian, non-Hispanic", "American Indian or Alaskan Native, non-Hispanic", "Native Hawaiian or Pacific Islander, non-Hispanic", "Multiracial, non-Hispanic" and "Hispanic". Source table not identifiable, so the basis rests on the labels only.',
  },
  nea_economics_poverty: {
    code: 'nonhispanic_all', verified: false,
    why: 'Believed: National Equity Atlas groups White / Black / Latino / Asian American / Pacific Islander / Native American / Mixed-other with Latino as its own category (row labels). Not verified: nationalequityatlas.org methodology pages refused automated fetch (HTTP 403), so no quotable definition.',
  },
  nea_economics_neighborhood_poverty: {
    code: 'nonhispanic_all', verified: false,
    why: 'Believed: National Equity Atlas groups White / Black / Latino / Asian American / Pacific Islander / Native American / Mixed-other with Latino as its own category (row labels). Not verified: nationalequityatlas.org methodology pages refused automated fetch (HTTP 403), so no quotable definition.',
  },
};

// ---- ids I cannot establish (reason + lead); the apply script ignores this key
const U = (reason, lead) => ({ reason, lead });
const CRDC_LEAD = 'Housing-edu pulled CRDC (see its crdc_extension_caveats note) and owns the school-discipline series; ask data-gap-housing-edu whether these 23 legacy bare ids (geo_indicators_education_r1_allrace / education_allrace_v2, vintage 2023) are CRDC items. If CRDC, the basis is the seven mutually exclusive categories (nonhispanic_all).';
for (const id of ['expulsion_no_ed', 'expulsion_rate', 'grade_retention', 'iss_suspension', 'law_referral', 'oos_suspension_1', 'oos_suspension_multiple', 'restraint_seclusion', 'sat_act', 'school_arrest', 'specialed_oos_suspension', 'specialed_removal_events'])
  unknown[id] = U('Legacy id from the pre-existing education files; no pull script, manifest or row-level source field for it exists in this repo and I did not pull it. Source and race basis both unestablished.', CRDC_LEAD);
unknown['economics.unemployment_race_epi'] = U('Legacy canonical row (NE state 2026, labels All races / White alone / Black alone / Hispanic (any race) / Asian + NHPI). No pull record in the repo.', 'pipeline/docs/analysis_strategy_complete.md calls it "T2 - EPI LAUS analysis" (Economic Policy Institute analysis of BLS data) but that is a planning document, not a pull record. Needs whoever built canonical_extended_allrace.json. "White alone" next to "Hispanic (any race)" is ambiguous for race basis.');
unknown['education.children_poverty_race'] = U('Legacy canonical row (NE state 2024; All races / White alone, non-Hispanic / Hispanic or Latino / Two or more races). No pull record in the repo.', 'Needs whoever built canonical_extended_allrace.json; labels suggest White NH + Hispanic any race but "Two or more races" is not labelled either way.');
unknown.occupational_representation = U('Legacy id in geo_indicators_county_allrace.json and geo_indicators_economics_r1_allrace.json (2022). Not pulled by me; cells mix an index (0.35) and counts (11,693 / 7,534 / 2,574 / 65 for Asian and NHPI) under one id.', 'Cannot name a table; do not guess ACS C24010. Flag the mixed index/count values to whoever built the r1 export.');
unknown.nea_economics_unbanked_households = U('9-row legacy file (2009, measure unbanked_pct_pooled; AIAN, Asian, Black, Hispanic, White). No pull record.', 'Name suggests the FDIC unbanked survey but nothing in the repo confirms it.');
unknown.fdic_bank_offices_per_10k_zcta = U('ZCTA 2023, measure offices_per_10k. No pull script or manifest in the repo.', 'Id name points to FDIC bank-office data (Summary of Deposits); not confirmed by any pull record.');
unknown['economics.occupational_representation__source'] = U('Same as occupational_representation: source table not identifiable.', 'See above.');

// ---- twins: none retired. Reasons recorded under twin_decisions (ignored by the apply script)
const twin_decisions = {
  'acs_median_household_income_v2 vs acs_mhi_zcta': { decision: 'keep both', evidence: 'supersession-pair run: acs_median_household_income_v2 has 0 registered cells (oldCells 0), so nothing can be shown to be covered. Same pattern for acs5_2022.median_household_income and acs5_2022.poverty_rate: the proposed keepers (acs_median_household_income_v2, acs_poverty_rate_v2) have 0 cells in the registry file lists, so oldOnly equals every cell (425 and 316).', action: 'data-integrity: register the files that carry the *_v2 ids before any supersession; until then these three retirements would delete live data.' },
  'acs5_2022.median_household_income -> acs_median_household_income_v2': { decision: 'keep (do not retire)', evidence: 'oldOnly 425 of 425 (keeper has 0 cells).' },
  'acs5_2022.poverty_rate -> acs_poverty_rate_v2': { decision: 'keep (do not retire)', evidence: 'oldOnly 316 of 316 (keeper has 0 cells).' },
  'nea_unemployment_20230110 -> nea_employment_20220725': { decision: 'keep both (opposite of the recommendation)', evidence: 'Every cell is covered (oldOnly 0 at us/state/cbsa/county/place) but only because nea_employment carries unemployment as one of four labour-force-status measures (pEMP_ipums__emp_meas01_4 = 0.0507 equals pUNEMP_ipums for the US in 1990). The keeper headline is the employment rate, so redirecting the old id would show the wrong quantity under an "Unemployment rate" request.' },
  'economics.occupational_representation -> occupational_representation': { decision: 'keep both', evidence: 'oldOnly 2 state cells; 9 county cells disagree because the keeper holds counts (11,693, 7,534, 2,574, 65) where the old id holds the index (0.472, 0.428, 0.453, 0.537).' },
  'nea_economics_quarterly_earnings_qwi -> qwi_monthly_earnings_2024': { decision: 'keep both for now', evidence: 'County matches 266/266 but 30 place cells exist only in the old id (keeper has none). Retire once those 30 place cells are in the keeper.' },
  'education.oss_suspension -> oos_suspension_1': { decision: 'keep both', evidence: 'oldOnly 2 state + 14 county cells, and one state cell differs (multiracial 2.65 vs 3.81). Housing-edu owns oos_suspension_1.' },
};

delete unknown['economics.occupational_representation__source'];
const out = {
  _doc: 'Owner answers from data-gap-econ. Keys source / race_basis / twins are read by apply-owner-answers.mjs; unknown, twin_decisions and evidence_files are for people. Evidence: owner-evidence-data-gap-econ.json (Census API pulls), supersession-pair runs 2026-12-21.',
  source, race_basis, twins: {}, unknown, twin_decisions,
  evidence_files: ['owner-evidence-data-gap-econ.json', 'scripts/data-pull/economics/verify_owner_metadata.mjs', 'scripts/data-quality/reports/census-verification.json'],
};
fs.writeFileSync(path.join(NOTES, 'owner-answers-data-gap-econ.json.tmp'), JSON.stringify(out, null, 1));
fs.renameSync(path.join(NOTES, 'owner-answers-data-gap-econ.json.tmp'), path.join(NOTES, 'owner-answers-data-gap-econ.json'));
console.log({ source: Object.keys(source).length, race_basis: Object.keys(race_basis).length, unknown: Object.keys(unknown).length, twins: 0 });
