"""Indicator definitions for every ACS source table in the health / social-services / infrastructure pull.

Each SPEC = one source table family. `num`/`den` are lists of line numbers (int) or label regexes;
the share is sum(num)/sum(den) * 100 with Census-formula MOE. `checks` pin the line-number -> label
meaning so a renumbered vintage is skipped (and logged) instead of silently mis-computed.
Every indicator_id carries exactly one measure and one scale (percent 0-100) -- never mixed.
"""
H, HI, SS, INF = 'health', 'health_insurance', 'social_services', 'infrastructure'


def ind(i, label, measure, domain, num, den, checks=None, **kw):
    d = dict(id=i, label=label, measure=measure, domain=domain, num=num, den=den, checks=checks or {})
    d.update(kw)
    return d


IT = lambda t: [{'table': t, 'iterated': True}]
ALL = lambda t: [{'table': t, 'race': ('all', 'All')}]

SPECS = {}

# ---------------- HEALTH ----------------
SPECS['c27001'] = dict(name='c27001_health_insurance_by_race', tables=IT('C27001'), indicators=[
    ind('acs5_c27001_uninsured_pct', 'Uninsured rate, all ages (%)', 'pct_uninsured', HI, [4, 7, 10], [1],
        {4: 'Under 1[89].*No health', 7: '1[89] to 64.*No health', 10: '65 years.*No health'}),  # age bands moved 18->19 in 2017; sum is all-ages either way
    ind('acs5_c27001_uninsured_under19_pct', 'Uninsured rate, children under 19 (%)', 'pct_uninsured_under19', HI, [4], [2],
        {2: 'Under 19 years:$', 4: 'Under 19.*No health'}),
    ind('acs5_c27001_uninsured_19_64_pct', 'Uninsured rate, adults 19-64 (%)', 'pct_uninsured_19_64', HI, [7], [5],
        {5: '19 to 64 years:$', 7: '19 to 64.*No health'}),
])
SPECS['b18101'] = dict(name='b18101_disability_by_race', tables=IT('B18101'), indicators=[
    ind('acs5_b18101_disability_pct', 'Population with a disability, all ages (%)', 'pct_disability', H, [3, 6, 9], [1],
        {3: 'Under 18.*With a disability', 6: '18 to 64.*With a disability', 9: '65 years.*With a disability'}),
    ind('acs5_b18101_disability_under18_pct', 'Children under 18 with a disability (%)', 'pct_disability_under18', H, [3], [2], {2: 'Under 18 years:$'}),
    ind('acs5_b18101_disability_18_64_pct', 'Adults 18-64 with a disability (%)', 'pct_disability_18_64', H, [6], [5], {5: '18 to 64 years:$'}),
    ind('acs5_b18101_disability_65plus_pct', 'Adults 65+ with a disability (%)', 'pct_disability_65plus', H, [9], [8], {8: '65 years and over:$'}),
])
# All-race ("All") rows for the two race-iterated health families (C27001A-I and B18101A-I have no all-race total in the same layout).
# B27001 / B18101 are the all-race tables over the same universe (civilian noninstitutionalized population); age bands are summed to match.
_NO_M = [5, 8, 11, 14, 17, 20, 23, 26, 29]; _NO_F = [n + 28 for n in _NO_M]   # "No health insurance coverage" lines, male / female
_TOT_M = [3, 6, 9, 12, 15, 18, 21, 24, 27]; _TOT_F = [n + 28 for n in _TOT_M]  # age-band totals, male / female
SPECS['b27001'] = dict(name='b27001_health_insurance_all', tables=ALL('B27001'), indicators=[
    ind('acs5_c27001_uninsured_pct', 'Uninsured rate, all ages (%)', 'pct_uninsured', HI, _NO_M + _NO_F, [1],
        {5: 'Under 6.*No health', 29: '75 years.*No health', 33: 'Under 6.*No health', 57: '75 years.*No health'}),
    ind('acs5_c27001_uninsured_under19_pct', 'Uninsured rate, children under 19 (%)', 'pct_uninsured_under19', HI, [5, 8, 33, 36], [3, 6, 31, 34],
        {6: '6 to 18 years', 8: '6 to 18.*No health', 34: '6 to 18 years', 36: '6 to 18.*No health'}),
    ind('acs5_c27001_uninsured_19_64_pct', 'Uninsured rate, adults 19-64 (%)', 'pct_uninsured_19_64', HI, [11, 14, 17, 20, 23, 39, 42, 45, 48, 51], [9, 12, 15, 18, 21, 37, 40, 43, 46, 49],
        {9: '19 to 25 years', 23: '55 to 64.*No health', 37: '19 to 25 years', 51: '55 to 64.*No health'}),
])
SPECS['b18101all'] = dict(name='b18101_disability_all', tables=ALL('B18101'), indicators=[
    ind('acs5_b18101_disability_pct', 'Population with a disability, all ages (%)', 'pct_disability', H, [4, 7, 10, 13, 16, 19, 23, 26, 29, 32, 35, 38], [1],
        {4: 'Under 5.*With a disability', 19: '75 years.*With a disability', 23: 'Under 5.*With a disability', 38: '75 years.*With a disability'}),
    ind('acs5_b18101_disability_under18_pct', 'Children under 18 with a disability (%)', 'pct_disability_under18', H, [4, 7, 23, 26], [3, 6, 22, 25],
        {6: '5 to 17 years', 7: '5 to 17.*With a disability', 25: '5 to 17 years', 26: '5 to 17.*With a disability'}),
    ind('acs5_b18101_disability_18_64_pct', 'Adults 18-64 with a disability (%)', 'pct_disability_18_64', H, [10, 13, 29, 32], [9, 12, 28, 31],
        {9: '18 to 34 years', 13: '35 to 64.*With a disability', 31: '35 to 64 years', 32: '35 to 64.*With a disability'}),
    ind('acs5_b18101_disability_65plus_pct', 'Adults 65+ with a disability (%)', 'pct_disability_65plus', H, [16, 19, 35, 38], [15, 18, 34, 37],
        {15: '65 to 74 years', 18: '75 years', 34: '65 to 74 years', 37: '75 years'}),
])
SPECS['c27007'] = dict(name='c27007_medicaid_coverage', tables=ALL('C27007'), indicators=[
    ind('acs5_c27007_medicaid_pct', 'Covered by Medicaid/means-tested public coverage (%)', 'pct_medicaid', HI,
        [r'With Medicaid/means-tested public coverage$'], [1]),
])
SPECS['b27002'] = dict(name='b27002_private_coverage', tables=ALL('B27002'), indicators=[
    ind('acs5_b27002_private_coverage_pct', 'Covered by private health insurance (%)', 'pct_private_coverage', HI,
        [r'With private health insurance$'], [1]),
])
SPECS['b27003'] = dict(name='b27003_public_coverage', tables=ALL('B27003'), indicators=[
    ind('acs5_b27003_public_coverage_pct', 'Covered by public health insurance (%)', 'pct_public_coverage', HI,
        [r'With public coverage$'], [1]),
])

# ---------------- SOCIAL SERVICES ----------------
SNAP_ID, SNAP_LAB = 'acs5_snap_receipt_pct', 'Households receiving SNAP/Food Stamps (%)'
SPECS['b22005'] = dict(name='b22005_snap_by_race', tables=IT('B22005'), indicators=[
    ind(SNAP_ID, SNAP_LAB, 'pct_households_snap', SS, [2], [1], {2: 'received Food Stamps/SNAP'}),
])
SPECS['b22003'] = dict(name='b22003_snap_all', tables=ALL('B22003'), indicators=[
    ind(SNAP_ID, SNAP_LAB, 'pct_households_snap', SS, [2], [1], {2: 'received Food Stamps/SNAP.*:$'}),
    ind('acs5_b22003_snap_households_below_poverty_pct', 'SNAP households with income below poverty (%)', 'pct_snap_households_below_poverty', SS,
        [3], [2], {3: 'received Food Stamps.*below poverty'}),
    ind('acs5_b22003_poor_households_receiving_snap_pct', 'Households below poverty that receive SNAP (%)', 'pct_poor_households_snap', SS,
        [3], [3, 6], {3: 'received Food Stamps.*below poverty', 6: 'did not receive.*below poverty'}),
])
SPECS['b19057'] = dict(name='b19057_public_assistance', tables=ALL('B19057'), indicators=[
    ind('acs5_b19057_public_assistance_income_pct', 'Households with cash public assistance income (%)', 'pct_households_public_assistance', SS,
        [2], [1], {2: 'With public assistance income'}),
])
SPECS['b17010'] = dict(name='b17010_family_poverty_by_race', tables=IT('B17010') + ALL('B17010'), indicators=[
    ind('acs5_b17010_family_poverty_pct', 'Families below poverty (%)', 'pct_families_poverty', SS, [2], [1], {2: 'below poverty level:$'}),
    ind('acs5_b17010_family_child_poverty_pct', 'Families with related children under 18 below poverty (%)', 'pct_families_with_children_poverty', SS,
        [4, 11, 17], [4, 11, 17, 24, 31, 37],
        {4: 'below poverty.*Married-couple.*With related children', 11: 'below poverty.*Male householder.*With related children',
         17: 'below poverty.*Female householder.*With related children', 24: 'at or above.*Married-couple.*With related children',
         31: 'at or above.*Male householder.*With related children', 37: 'at or above.*Female householder.*With related children'}),
    ind('acs5_b17010_single_mother_family_poverty_pct', 'Female-householder families with children below poverty (%)', 'pct_single_mother_families_poverty', SS,
        [17], [17, 37], {17: 'below poverty.*Female householder.*With related children', 37: 'at or above.*Female householder.*With related children'}),
])
SPECS['b10051'] = dict(name='b10051_grandparents', tables=IT('B10051') + ALL('B10051'), indicators=[
    ind('acs5_b10051_grandparents_responsible_pct', 'Grandparents responsible for their grandchildren (% of grandparents living with grandchildren)',
        'pct_grandparents_responsible', SS, [2], [1], {2: 'Grandparent responsible for own grandchildren under 18 years:$'}),
])
SPECS['b11001'] = dict(name='b11001_household_type', tables=IT('B11001') + ALL('B11001'), indicators=[
    ind('acs5_b11001_married_couple_family_pct', 'Households that are married-couple families (%)', 'pct_married_couple_families', SS, [3], [1], {3: 'Married-couple family'}),
    ind('acs5_b11001_female_householder_family_pct', 'Households that are female-householder families, no spouse (%)', 'pct_female_householder_families', SS, [6], [1],
        {6: 'Female householder, no (spouse|husband) present'}),
    ind('acs5_b11001_living_alone_pct', 'Households with a person living alone (%)', 'pct_living_alone', SS, [8], [1], {8: 'Householder living alone'}),
])
SPECS['b09010'] = dict(name='b09010_child_benefit_receipt', tables=ALL('B09010'), indicators=[
    ind('acs5_b09010_children_in_benefit_households_pct', 'Children in households receiving SSI, cash assistance or SNAP (%)', 'pct_children_benefit_households', SS,
        [2], [1], {2: 'Living in household with Supplemental Security Income.*Food Stamps/SNAP.*:$|Living in household with Supplemental Security Income.*:$'}),
])
SPECS['b09005'] = dict(name='b09005_children_household_type', tables=ALL('B09005'), indicators=[
    ind('acs5_b09005_children_single_parent_households_pct', 'Children in households with no spouse/partner of the householder (%)', 'pct_children_single_parent', SS,
        [4, 5], [1], {4: 'male householder, no spouse/partner', 5: 'female householder, no spouse/partner'}),
])

# ---------------- INFRASTRUCTURE ----------------
# B28009A-I universe = POPULATION IN HOUSEHOLDS (persons); B28003 universe = HOUSEHOLDS. They are different measures, so
# they get different indicator ids (a shared id mixed persons and households -- caught by the A..G reconciliation gate).
P = 'Population in households '
SPECS['b28009'] = dict(name='b28009_computer_internet_by_race', tables=IT('B28009') + [{'table': 'B28009', 'sum_all': True}], indicators=[
    ind('acs5_b28009_persons_computer_broadband_pct', P + 'with a computer and broadband subscription (%)', 'pct_persons_computer_and_broadband', INF, [4], [1],
        {4: 'broadband Internet subscription'}),
    ind('acs5_b28009_persons_no_computer_pct', P + 'with no computer in the household (%)', 'pct_persons_no_computer', INF, [6], [1], {6: 'No [Cc]omputer'}),
    ind('acs5_b28009_persons_computer_no_internet_pct', P + 'with a computer but no Internet subscription (%)', 'pct_persons_computer_no_internet', INF, [5], [1],
        {5: 'Without an Internet subscription'}),
])
SPECS['b28003'] = dict(name='b28003_computer_internet_households', tables=ALL('B28003'), indicators=[
    ind('acs5_b28003_households_computer_broadband_pct', 'Households with a computer and broadband subscription (%)', 'pct_households_computer_and_broadband', INF, [4], [1],
        {4: 'broadband Internet subscription'}),
    ind('acs5_b28003_households_no_computer_pct', 'Households with no computer (%)', 'pct_households_no_computer', INF, [6], [1], {6: 'No [Cc]omputer'}),
    ind('acs5_b28003_households_computer_no_internet_pct', 'Households with a computer but no Internet subscription (%)', 'pct_households_computer_no_internet', INF, [5], [1],
        {5: 'Without an Internet subscription'}),
])
SPECS['b28002'] = dict(name='b28002_internet_subscriptions', tables=ALL('B28002'), indicators=[
    ind('acs5_b28002_broadband_any_pct', 'Households with broadband of any type (%)', 'pct_broadband_any', INF, [4], [1], {4: 'Broadband of any type'}),
    ind('acs5_b28002_no_internet_subscription_pct', 'Households with no Internet subscription (%)', 'pct_no_internet_subscription', INF, [12, 13], [1],
        {12: 'Internet access without a subscription', 13: 'No Internet access'}),
    ind('acs5_b28002_cellular_only_pct', 'Households whose only Internet is a cellular data plan (%)', 'pct_cellular_only', INF, [6], [1],
        {6: 'Cellular data plan with no other'}),
])
SPECS['b25044'] = dict(name='b25044_vehicles_by_tenure', tables=ALL('B25044'), indicators=[
    ind('acs5_b25044_no_vehicle_pct', 'Households with no vehicle available (%)', 'pct_no_vehicle', INF, [3, 10], [1],
        {3: 'Owner occupied.*No vehicle', 10: 'Renter occupied.*No vehicle'}),
    ind('acs5_b25044_renter_no_vehicle_pct', 'Renter households with no vehicle available (%)', 'pct_renter_no_vehicle', INF, [10], [9],
        {9: 'Renter occupied:$', 10: 'Renter occupied.*No vehicle'}),
    ind('acs5_b25044_owner_no_vehicle_pct', 'Owner households with no vehicle available (%)', 'pct_owner_no_vehicle', INF, [3], [2],
        {2: 'Owner occupied:$', 3: 'Owner occupied.*No vehicle'}),
])
SPECS['b08201'] = dict(name='b08201_vehicles_by_household_size', tables=ALL('B08201'), indicators=[
    ind('acs5_b08201_one_person_no_vehicle_pct', 'One-person households with no vehicle (%)', 'pct_one_person_no_vehicle', INF, [8], [7],
        {7: '1-person household:$', 8: '1-person.*No vehicle'}),
    ind('acs5_b08201_no_vehicle_pct', 'Households with no vehicle available (%) [B08201 cross-check of B25044]', 'pct_no_vehicle_b08201', INF, [2], [1],
        {2: 'No vehicle available'}),
])
SPECS['b08141'] = dict(name='b08141_workers_vehicles', tables=ALL('B08141'), indicators=[
    ind('acs5_b08141_workers_no_vehicle_pct', 'Workers (16+) in households with no vehicle (%)', 'pct_workers_no_vehicle', INF, [2], [1], {2: 'No vehicle available'}),
])
SPECS['b08105'] = dict(name='b08105_commute_mode_by_race', tables=IT('B08105'), indicators=[
    ind('acs5_commute_drove_alone_pct', 'Workers who drive alone to work (%)', 'pct_drove_alone', INF, [2], [1], {2: 'drove alone'}),
    ind('acs5_commute_carpool_pct', 'Workers who carpool to work (%)', 'pct_carpool', INF, [3], [1], {3: 'carpooled'}),
    ind('acs5_commute_public_transit_pct', 'Workers who commute by public transportation (%)', 'pct_public_transit', INF, [4], [1], {4: 'Public transportation'}),
    ind('acs5_commute_walked_pct', 'Workers who walk to work (%)', 'pct_walked', INF, [5], [1], {5: 'Walked'}),
    ind('acs5_commute_worked_from_home_pct', 'Workers who work from home (%)', 'pct_worked_from_home', INF, [7], [1], {7: 'Worked (from home|at home)'}),
])
SPECS['b08301'] = dict(name='b08301_commute_mode_all', tables=ALL('B08301'), indicators=[
    ind('acs5_commute_drove_alone_pct', 'Workers who drive alone to work (%)', 'pct_drove_alone', INF, [3], [1], {3: 'drove alone'}),
    ind('acs5_commute_carpool_pct', 'Workers who carpool to work (%)', 'pct_carpool', INF, [4], [1], {4: 'carpooled'}),
    ind('acs5_commute_public_transit_pct', 'Workers who commute by public transportation (%)', 'pct_public_transit', INF, [10], [1], {10: 'Public transportation'}),
    ind('acs5_commute_walked_pct', 'Workers who walk to work (%)', 'pct_walked', INF, [19], [1], {19: 'Walked'}),
    ind('acs5_commute_worked_from_home_pct', 'Workers who work from home (%)', 'pct_worked_from_home', INF, [21], [1], {21: 'Worked (from home|at home)'}),
])
SPECS['b08303'] = dict(name='b08303_travel_time', tables=ALL('B08303'), indicators=[
    ind('acs5_b08303_commute_60plus_min_pct', 'Workers with a commute of 60+ minutes (%)', 'pct_commute_60plus', INF, [12, 13], [1],
        {12: '60 to 89', 13: '90 or more'}),
    ind('acs5_b08303_commute_45plus_min_pct', 'Workers with a commute of 45+ minutes (%)', 'pct_commute_45plus', INF, [11, 12, 13], [1],
        {11: '45 to 59', 12: '60 to 89', 13: '90 or more'}),
])
SPECS['b25047'] = dict(name='b25047_plumbing', tables=ALL('B25047'), indicators=[
    ind('acs5_b25047_lacking_plumbing_pct', 'Housing units lacking complete plumbing (%)', 'pct_lacking_plumbing', INF, [3], [1], {3: 'Lacking complete plumbing'}),
])
SPECS['b25051'] = dict(name='b25051_kitchen', tables=ALL('B25051'), indicators=[
    ind('acs5_b25051_lacking_kitchen_pct', 'Housing units lacking complete kitchen facilities (%)', 'pct_lacking_kitchen', INF, [3], [1], {3: 'Lacking complete kitchen'}),
])
SPECS['b25040'] = dict(name='b25040_heating_fuel', tables=ALL('B25040'), indicators=[
    ind('acs5_b25040_heat_utility_gas_pct', 'Homes heated with utility gas (%)', 'pct_heat_utility_gas', INF, [2], [1], {2: 'Utility gas'}),
    ind('acs5_b25040_heat_electricity_pct', 'Homes heated with electricity (%)', 'pct_heat_electricity', INF, [4], [1], {4: 'Electricity'}),
    ind('acs5_b25040_heat_propane_pct', 'Homes heated with bottled/tank gas (propane) (%)', 'pct_heat_propane', INF, [3], [1], {3: 'Bottled.*gas'}),
    ind('acs5_b25040_heat_fuel_oil_pct', 'Homes heated with fuel oil or kerosene (%)', 'pct_heat_fuel_oil', INF, [5], [1], {5: 'Fuel oil'}),
    ind('acs5_b25040_heat_wood_pct', 'Homes heated with wood (%)', 'pct_heat_wood', INF, [7], [1], {7: 'Wood'}),
    ind('acs5_b25040_heat_no_fuel_pct', 'Homes with no heating fuel used (%)', 'pct_heat_no_fuel', INF, [10], [1], {10: 'No fuel used'}),
])
