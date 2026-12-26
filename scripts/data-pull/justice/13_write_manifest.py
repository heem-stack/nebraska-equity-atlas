"""Write per-source provenance + caveats into scripts/data-pull/manifests/justice.json (sidecar manifest, rule 5)."""
import sys
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

notes = json.loads((MANIFEST_DIR / '_justice_build_notes.json').read_text(encoding='utf8')) if (MANIFEST_DIR / '_justice_build_notes.json').exists() else {}
T = now_iso()
S = {
 'fbi_cde_state': {
   'source': 'FBI Crime Data Explorer API', 'endpoint': 'https://api.usa.gov/crime/fbi/cde (api.data.gov key)', 'tables': ['/arrest/state/NE/all?type=totals|counts', '/hate-crime/state/NE'],
   'vintage': 'years 1991-2025 (CDE last_refresh 12/15/2026)', 'pulled_at': T, 'script': '02_fbi_cde_state.py + 07_build_justice_files.py',
   'files': ['geo_indicators_criminal_justice_fbi_cde_state_2025.json'],
   'race_mapping': {'White': 'white (White alone INCLUDING Hispanic: FBI arrest/hate-crime-offender data carries no ethnicity field)', 'Black or African American': 'black',
                    'American Indian or Alaska Native': 'aian', 'Asian': 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', 'Unknown': 'other (race not reported)',
                    'Multiple': 'multiracial (always 0 in NE, not emitted)', 'Asian, Native Hawaiian, or Other Pacific Islander (combined)': 'NOT emitted: 1991-2012 only reports the combined category, which cannot be split into canonical asian / nhpi',
                    'Anti-<group> hate-crime bias': 'race_group = TARGETED group (victim bias), Anti-Hispanic or Latino -> hispanic, Anti-Multiple Races -> multiracial'},
   'denominators': 'Census PEP race-ALONE population, Hispanics included, July 1 (2010-2019 vintage 2019 charagegroups; 2020-2025 vintage 2025 charv). Matches the FBI numerator definition. PEP vintage break at 2019/2020 shifts multiracial/other series (not used for rates).',
   'known_limits': ['OMAHA PD GAP (verified with /arrest/agency/NB0280200/all): Omaha PD (ORI NB0280200, CDE nibrs_start_date 2023-08-01) reports 0 arrests in 2021 and 2022 and only Aug-Dec in 2023. It accounts for ~40% of Nebraska Black arrests (2016-2020: 33,476 of 83,000+), so 2021-2023 state totals and Black/White ratios are biased (Black understated most). 2021-2023 rows carry omaha_pd_not_reporting_2021_to_jul2023_state_totals_incomplete and ALL rate rows for those years are suppressed (counts kept, flagged). CDE Percent of Population Coverage does NOT reveal this (96% in 2022).',
                    'Hispanic/Latino arrest counts and rates CANNOT be produced from FBI data (no ethnicity).',
                    'Agency participation changed (NIBRS transition): CDE Percent of Population Coverage = 73% (2021), 85% (2023) vs 93-99% other years; rows carry quality_flag and agency_population_coverage_pct; rates suppressed when coverage < 80% (2021).',
                    'Legacy summary-era race counts cover only ~71-90% of total arrests (agencies that do not report race): race_report_completeness_pct on every arrest row; rates are lower bounds in those years; RATIOS between races are less affected.',
                    'Counts are ARRESTS (events), not persons; a person arrested twice counts twice.'],
   'race_total_mismatch_years': notes.get('race_total_vs_monthly_total_mismatch_gt5pct'), 'asian_nhpi_combined_years_excluded': notes.get('asian_nhpi_combined_years_excluded')},
 'fbi_cde_county': {
   'source': 'FBI CDE agency-level arrests aggregated to county', 'endpoint': '/agency/byStateAbbr/NE (286 ORIs) + /arrest/agency/{ORI}/all?type=totals', 'windows': ['2016-2020', '2021-2025'],
   'pulled_at': T, 'script': '03_fbi_cde_agency.py + 07_build_justice_files.py', 'files': ['geo_indicators_criminal_justice_fbi_cde_county_2025.json'],
   'method': 'Single-county agencies summed to county (incl. State Patrol troops, sheriffs, city PDs). Rate = pooled arrests / sum of annual PEP race-alone populations over the window x 100,000 = average annual arrests per 100k. 3 multi-county city agencies (Randolph, Tilden, Emerson) + 1 agency with county "NOT SPECIFIED" are excluded from county rows (they are in state totals).',
   'excluded_agencies': notes.get('county_multi_county_or_unmapped_agencies_excluded'),
   'known_limits': ['Douglas County 2021-2025 window: Omaha PD missing 2021-Jul 2023 (see state note) -> rates suppressed and flagged; counts kept. Other late-NIBRS agencies (Henderson, Pierce SO, Yutan, Battle Creek, Atkinson, Hooper, Dodge Snyder, ...) flagged agency_nibrs_start_after_2021_possible_gap on their county rows.',
                    'Arrests are attributed to the county of the ARRESTING AGENCY, not the arrestee residence (county of arrest ≠ county of residence).',
                    'Agencies that did not report in a window show as zero arrests; county rows carry county_sheriff_reported_zero_arrests_possible_nonreporting when the sheriff reports 0.',
                    'Rates with an average race population < 100 are suppressed; < 1,000 flagged small_denominator_lt1000_unstable.',
                    'White includes Hispanic residents (FBI limitation) - compare with Census-based groups (White NH) only with care.']},
 'census_gq': {
   'source': 'US Census decennial: 2010 SF1 PCT20A-I (+P3,P5) and 2020 DHC PCT18A-I (+P8,P9)', 'endpoint': 'https://api.census.gov/data/2010/dec/sf1 , /2020/dec/dhc', 'pulled_at': T,
   'script': '04_census_decennial_gq.py + 07_build_justice_files.py', 'files': ['geo_indicators_criminal_justice_census_gq_2010_2020.json'],
   'race_mapping': 'Letter->race resolved from each table\'s own group description; canonical White = White alone NOT Hispanic (iteration I in decennial, H in ACS); Black/AIAN/Asian/NHPI/Other/Multiracial = race alone any ethnicity; Hispanic = any race.',
   'known_limits': ['People in prisons/jails are counted at the facility location (prison-gerrymandering): county rates with a prison are NOT residents\' incarceration rates; rates > 10% flagged prison_location_artifact.',
                    '2020 counts carry differential-privacy noise (small county x race cells).', '"Adult correctional facilities" GQ includes jails, state/federal prisons, military confinement.']},
 'acs5_civic': {
   'source': 'ACS 5-year race-iterated tables B05003A-I, C21001A-I, B16005A-I (+ C16002 all households)', 'endpoint': 'https://api.census.gov/data/{vintage}/acs/acs5', 'vintages': list(range(2015, 2025)),
   'pulled_at': T, 'script': '05_census_acs_civic.py + 07_build_justice_files.py', 'files': [f'geo_indicators_civic_acs5_race_{y}.json' for y in range(2015, 2025)],
   'method': 'Shares with ACS margins of error (proportion formula, 90% CI). Place level only for vintages 2019 and 2024; places with denominator < 30 dropped; county/state rows with denominator < 30 kept but suppressed. Race iteration letters resolved from descriptions (H=White NH, I=Hispanic in ACS).',
   'known_limits': ['C16002 (limited-English household) has no race breakdown in the ACS: emitted with race_group=all only; not available for vintage 2015 (API 404).', 'low_reliability_cv_gt40pct flags rows whose MOE-based CV exceeds 40%.'],
   'place_rows_dropped': notes.get('acs_place_rows_dropped_den_lt30')},
 'cps_voting': {
   'source': 'CPS Voting & Registration Supplement (Nov), Nebraska, Census API microdata', 'endpoint': 'https://api.census.gov/data/{year}/cps/voting/nov', 'years': [2008, 2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024],
   'pulled_at': T, 'script': '06_census_cps_voting.py + 07_build_justice_files.py', 'files': ['geo_indicators_civic_cps_voting_2008_2024.json'],
   'method': 'Weighted (PWSSWGT) share of citizens 18+ who voted (PES1) / registered (PES2); non-response counts as not voted/registered (Census table convention). Reproduces the site\'s existing Black/White series exactly (see validation). Pooled estimates give every election equal weight (weights normalised to 1 per year); presidential 2008-2024 and midterm 2010-2022.',
   'known_limits': ['State level only. No replicate weights via API: moe_95_approx = SRS formula x assumed design effect 2.0 (indicative).', 'Cells with n < 30 respondents suppressed (Nebraska Black n = 26-56 per election; NHPI n <= 3). The pre-existing geo_indicators_civic.json publishes Black 2022 (n=26) and 2024 (n=27) values that fail this threshold.']},
 'college_scorecard': {'source': 'US Dept of Education College Scorecard API (api.data.gov key)', 'endpoint': 'https://api.data.gov/ed/collegescorecard/v1/schools.json', 'script': '08_college_scorecard.py',
   'files': ['geo_indicators_education_college_scorecard_2012_2023.json'], 'pulled_at': T,
   'known_limits': ['Race breakdown exists only for completion rate (+cohort) and enrollment share; earnings, debt, net price are all-students only.', 'Completion race groups follow IPEDS: White/Black/Asian/AIAN/NHPI non-Hispanic single race, Hispanic any race, Two or more -> multiracial; cohort < 30 suppressed.',
                    'County/state completion = cohort-weighted mean of institutions LOCATED there (not residents).', 'Less-than-4-year completion-by-race fields returned no data for NE.']},
}
# ---- v2 overrides (supersede earlier wording above) ----
S['fbi_cde_state']['files'] += ['geo_indicators_criminal_justice_fbi_cde_offense_state_2025.json', 'geo_indicators_criminal_justice_fbi_cde_shr_state_2025.json', 'geo_indicators_criminal_justice_fbi_cde_hate_offender_state_2025.json']
S['fbi_cde_state']['known_limits'].append('V2: for Omaha-gap years (2021, 2022, 2023) BOTH counts and rates are SUPPRESSED (suppression_reason agency_not_reporting); the published raw number is kept in raw_value_suppressed. race_group=all = every race category reported (incl. Unknown) / PEP total population. Offense file: per-offense calls capture MORE race-attributed arrests than the all-offense call in legacy years (offense sum <= monthly total; ratio > 1 vs the all-offense race sum is expected).')
S['fbi_cde_state']['hate_crime_note'] = 'Hate-crime race_group = TARGETED group; offender race is in the separate hate_offender file (keyless cde.ucr.cjis.gov/LATEST route).'
S['fbi_cde_county']['known_limits'].append('V2: Douglas County 2021-2025 window counts AND rates suppressed (agency_not_reporting), raw count kept in raw_value_suppressed; race_group=all rows added (sum of all race categories / PEP total person-years).')
S['census_gq']['files'] = ['geo_indicators_criminal_justice_census_gq_2010_2020.json', 'geo_indicators_criminal_justice_census_gq_zcta_2010.json', 'geo_indicators_criminal_justice_census_gq_zcta_2020.json', 'geo_indicators_criminal_justice_census_gq_place_2010.json', 'geo_indicators_criminal_justice_census_gq_place_2020.json']
S['census_gq']['source'] += ' ; all-persons benchmark: 2010 PCT20 / 2020 PCT19 (race_group=all). ZCTA geography added (587 NE ZCTAs, complete grid).'
S['acs5_civic']['files'] = [f'geo_indicators_civic_acs5_race_{y}.json' for y in range(2015, 2025)] + ['geo_indicators_civic_acs5_place_race_2019.json', 'geo_indicators_civic_acs5_place_race_2024.json'] + [f'geo_indicators_civic_acs5_zcta_race_{y}.json' for y in range(2015, 2025)]
S['acs5_civic']['method'] = ('V2: complete grid (every geography x indicator x race x vintage present; missing cells are SUPPRESSED rows with suppression_reason, never dropped or zero-filled). Shares with ACS MOE (proportion formula, 90% CI). '
    'Races: 8 race-iteration tables + the all-persons table (B05003, B21001 for veterans, B16005). ZCTA: explicit NE ZCTA list (<=2019 vintages need in=state:31; 2020+ must not). Places 2019+2024 keyed City:<Name> (geo_place_bridge.json) with place_fips. '
    'Suppression: universe < 100 (data standard MIN_DENOMINATOR; raw estimate kept in raw_value_suppressed), share > 100 from independently estimated small-area cells -> high_moe. Veteran all-persons share uses LEAF age x sex rows only (B21001 has subtotals).')
S['acs5_civic']['known_limits'] = ['C16002 limited-English households is all-households only (no race cut); the 2015 vintage publishes it as B16002.', 'low_reliability_cv_gt40pct flags rows whose MOE-based CV exceeds 40%.',
    'ZCTA delineations change between 2010- and 2020-based vintages: ZCTAs absent from a vintage appear as api_no_estimate (geography_not_in_vintage_delineation) rows.', 'Independent spot-checks: 60/60 ZCTA checks (B05001, B05002, B29001, S2101, S1601, S1602, B05003B fresh calls) pass; state/county 15 checks pass.']
S['acs5_civic'].pop('place_rows_dropped', None)
S['cps_voting']['method'] = 'Weighted (PWSSWGT) share of citizens 18+ who voted (PES1) and who are registered = voted OR registered-nonvoter (PES1==1 or PES2==1; PES2 is asked only of non-voters - V1 mistakenly used PES2 alone). Non-response counts as not voted/registered. Pooled estimates give each election equal weight. sample_n shipped (no population denominator).'
S['college_scorecard']['files'] = ['geo_indicators_education_college_scorecard_2012_2023.json (state + county cohort-weighted completion by race; REGISTER)', 'geo_indicators_education_college_scorecard_institutions_2012_2023.json (institution level; DO NOT register)']
for k, v in S.items(): update_manifest(k, v)
print('manifest sources:', list(json.loads((MANIFEST_DIR / 'justice.json').read_text(encoding='utf8'))['sources']))
