"""Per-indicator registry metadata (definition + direction) for the health / social services / infrastructure pull.

Consumed by assemble.py -> scripts/data-pull/manifests/health_social_infra.json -> build-registry.mjs (provider manifest).
direction: higher_better | lower_better | neutral.  neutral = a descriptive share where neither direction is an outcome
(program participation, household composition, commute mode, heating fuel). data-integrity may override in registry-overrides.json.
Every indicator is a share stored 0-100 (unit percent_0_100, 1 decimal).
"""
HB, LB, N = 'higher_better', 'lower_better', 'neutral'

# id -> (direction, definition)
META = {
    'acs5_c27001_uninsured_pct': (LB, 'Percent of the civilian noninstitutionalized population (all ages) with no health insurance coverage, by race/ethnicity of the person (ACS C27001A-I). Race basis: White = White alone non-Hispanic (iteration H), Hispanic = any race (iteration I); Black, AIAN, Asian, NHPI, Other and Two or more races are race alone, any Hispanic origin (Census publishes no non-Hispanic version of those iterations).'),
    'acs5_c27001_uninsured_under19_pct': (LB, 'Percent of children under 19 with no health insurance coverage, by race/ethnicity. Available from the 2017 vintage on (earlier vintages published an under-18 band).'),
    'acs5_c27001_uninsured_19_64_pct': (LB, 'Percent of adults 19 to 64 with no health insurance coverage, by race/ethnicity. Available from the 2017 vintage on.'),
    'acs5_b18101_disability_pct': (LB, 'Percent of the civilian noninstitutionalized population (all ages) with one or more disabilities (hearing, vision, cognitive, ambulatory, self-care, independent living), by race/ethnicity (ACS B18101A-I).'),
    'acs5_b18101_disability_under18_pct': (LB, 'Percent of children under 18 with a disability, by race/ethnicity.'),
    'acs5_b18101_disability_18_64_pct': (LB, 'Percent of adults 18 to 64 with a disability, by race/ethnicity.'),
    'acs5_b18101_disability_65plus_pct': (LB, 'Percent of adults 65 and over with a disability, by race/ethnicity.'),
    'acs5_c27007_medicaid_pct': (N, 'Percent of the civilian noninstitutionalized population covered by Medicaid or other means-tested public coverage (ACS C27007, all races combined).'),
    'acs5_b27002_private_coverage_pct': (HB, 'Percent of the civilian noninstitutionalized population with private (employer, direct-purchase or TRICARE) health insurance (ACS B27002, all races combined).'),
    'acs5_b27003_public_coverage_pct': (N, 'Percent of the civilian noninstitutionalized population with public health coverage (Medicare, Medicaid, VA) (ACS B27003, all races combined).'),
    'acs5_snap_receipt_pct': (N, 'Percent of households that received Food Stamps/SNAP in the past 12 months, by race/ethnicity of the householder (ACS B22005B-I; All = B22003).'),
    'acs5_b22003_snap_households_below_poverty_pct': (N, 'Percent of SNAP-receiving households whose income is below the poverty level (ACS B22003, all households). Composition measure.'),
    'acs5_b22003_poor_households_receiving_snap_pct': (HB, 'Percent of households below the poverty level that received SNAP (take-up among poor households, ACS B22003).'),
    'acs5_b19057_public_assistance_income_pct': (LB, 'Percent of households with cash public assistance income (TANF/general assistance) in the past 12 months (ACS B19057, all households).'),
    'acs5_b17010_family_poverty_pct': (LB, 'Percent of families with income below the poverty level, by race/ethnicity of the householder (ACS B17010A-I). Families, not persons; distinct from person-level poverty rates.'),
    'acs5_b17010_family_child_poverty_pct': (LB, 'Percent of families with related children under 18 that are below the poverty level, by race/ethnicity of the householder (ACS B17010).'),
    'acs5_b17010_single_mother_family_poverty_pct': (LB, 'Percent of female-householder (no spouse present) families with related children under 18 that are below the poverty level, by race/ethnicity (ACS B17010).'),
    'acs5_b10051_grandparents_responsible_pct': (N, 'Percent of grandparents living with their own grandchildren under 18 who are responsible for those grandchildren (ACS B10051).'),
    'acs5_b11001_married_couple_family_pct': (N, 'Percent of households that are married-couple families (ACS B11001).'),
    'acs5_b11001_female_householder_family_pct': (N, 'Percent of households that are family households with a female householder and no spouse present (ACS B11001).'),
    'acs5_b11001_living_alone_pct': (N, 'Percent of households consisting of one person living alone (ACS B11001).'),
    'acs5_b09010_children_in_benefit_households_pct': (LB, 'Percent of children under 18 living in households that received SSI, cash public assistance or SNAP in the past 12 months (ACS B09010).'),
    'acs5_b09005_children_single_parent_households_pct': (N, 'Percent of children under 18 living in households where the householder has no spouse or unmarried partner present (ACS B09005).'),
    'acs5_b28009_persons_computer_broadband_pct': (HB, 'Percent of people living in households that have a computer and a broadband Internet subscription, by race/ethnicity of the householder (ACS B28009A-I; persons, not households; All = sum of race-alone tables).'),
    'acs5_b28009_persons_no_computer_pct': (LB, 'Percent of people living in households with no computer, by race/ethnicity of the householder (ACS B28009A-I).'),
    'acs5_b28009_persons_computer_no_internet_pct': (LB, 'Percent of people living in households that have a computer but no Internet subscription, by race/ethnicity (ACS B28009A-I).'),
    'acs5_b28003_households_computer_broadband_pct': (HB, 'Percent of households with a computer and a broadband Internet subscription (ACS B28003, all households).'),
    'acs5_b28003_households_no_computer_pct': (LB, 'Percent of households with no computer (ACS B28003).'),
    'acs5_b28003_households_computer_no_internet_pct': (LB, 'Percent of households with a computer but no Internet subscription (ACS B28003).'),
    'acs5_b28002_broadband_any_pct': (HB, 'Percent of households with a broadband Internet subscription of any type (cable, fiber, DSL, cellular data plan, satellite) (ACS B28002).'),
    'acs5_b28002_no_internet_subscription_pct': (LB, 'Percent of households with no Internet subscription (ACS B28002).'),
    'acs5_b28002_cellular_only_pct': (LB, 'Percent of households whose only Internet is a cellular data plan, with no other subscription (ACS B28002).'),
    'acs5_b25044_no_vehicle_pct': (LB, 'Percent of occupied housing units (households) with no vehicle available (ACS B25044).'),
    'acs5_b25044_renter_no_vehicle_pct': (LB, 'Percent of renter-occupied households with no vehicle available (ACS B25044).'),
    'acs5_b25044_owner_no_vehicle_pct': (LB, 'Percent of owner-occupied households with no vehicle available (ACS B25044).'),
    'acs5_b08201_one_person_no_vehicle_pct': (LB, 'Percent of one-person households with no vehicle available (ACS B08201).'),
    'acs5_b08141_workers_no_vehicle_pct': (LB, 'Percent of workers 16 and over (in households) with no vehicle available to the household (ACS B08141).'),
    'acs5_commute_drove_alone_pct': (N, 'Percent of workers 16+ who commute by driving alone in a car, truck or van, by race/ethnicity (ACS B08105A-I; All = B08301).'),
    'acs5_commute_carpool_pct': (N, 'Percent of workers 16+ who carpool, by race/ethnicity (ACS B08105A-I; All = B08301).'),
    'acs5_commute_public_transit_pct': (N, 'Percent of workers 16+ who commute by public transportation (excluding taxicab), by race/ethnicity.'),
    'acs5_commute_walked_pct': (N, 'Percent of workers 16+ who walk to work, by race/ethnicity.'),
    'acs5_commute_worked_from_home_pct': (N, 'Percent of workers 16+ who work from home, by race/ethnicity.'),
    'acs5_b08303_commute_60plus_min_pct': (LB, 'Percent of workers 16+ not working from home whose commute is 60 minutes or longer (ACS B08303).'),
    'acs5_b08303_commute_45plus_min_pct': (LB, 'Percent of workers 16+ not working from home whose commute is 45 minutes or longer (ACS B08303).'),
    'acs5_b25047_lacking_plumbing_pct': (LB, 'Percent of ALL housing units (occupied and vacant) lacking complete plumbing facilities (ACS B25047, all units).'),
    'acs5_b25051_lacking_kitchen_pct': (LB, 'Percent of ALL housing units (occupied and vacant) lacking complete kitchen facilities (ACS B25051, all units).'),
    'acs5_b25040_heat_utility_gas_pct': (N, 'Percent of occupied housing units heated mainly with utility (piped) gas (ACS B25040).'),
    'acs5_b25040_heat_electricity_pct': (N, 'Percent of occupied housing units heated mainly with electricity (ACS B25040).'),
    'acs5_b25040_heat_propane_pct': (N, 'Percent of occupied housing units heated mainly with bottled, tank or LP gas (ACS B25040).'),
    'acs5_b25040_heat_fuel_oil_pct': (N, 'Percent of occupied housing units heated mainly with fuel oil or kerosene (ACS B25040).'),
    'acs5_b25040_heat_wood_pct': (N, 'Percent of occupied housing units heated mainly with wood (ACS B25040).'),
    'acs5_b25040_heat_no_fuel_pct': (LB, 'Percent of occupied housing units that use no heating fuel (ACS B25040).'),
    'sahie_uninsured_under65_pct': (LB, 'Model-based percent of people under 65 with no health insurance (Census SAHIE). State rows by race/ethnicity (non-Hispanic race groups + Hispanic); county rows all races only.'),
    'sahie_uninsured_under19_pct': (LB, 'Model-based percent of children under 19 with no health insurance (Census SAHIE), all races, state and county.'),
}
# aliases excluded from the published files (same measure already published under another id) -- kept only as validator cross-checks
EXCLUDE_IDS = {'acs5_b08201_no_vehicle_pct'}  # == acs5_b25044_no_vehicle_pct (B08201 vs B25044 cross-check, agree on 3,109 geo-years)
