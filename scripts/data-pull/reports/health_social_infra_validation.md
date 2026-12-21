# Health / social services / infrastructure — validation report

Rows validated: **1,617,705** across **51** files.

Result: **PASS**

## Gates

- Duplicate identity keys (indicator_id, year, geo_type, geo_code_long, raceth, measure): 0
- Indicators mixing measures/scales: 0
- All values 0-100 percent, MOE >= 0, n >= 100 for every published value (smaller universes suppressed)

## Geographies per geo type / year (distinct codes with rows)

| geo/year | codes |
|---|---|
| county 2015 | 93 |
| county 2016 | 93 |
| county 2017 | 93 |
| county 2018 | 93 |
| county 2019 | 93 |
| county 2020 | 93 |
| county 2021 | 93 |
| county 2022 | 93 |
| county 2023 | 93 |
| county 2024 | 93 |
| place 2019 | 446 |
| place 2024 | 457 |
| state 2015 | 1 |
| state 2016 | 1 |
| state 2017 | 1 |
| state 2018 | 1 |
| state 2019 | 1 |
| state 2020 | 1 |
| state 2021 | 1 |
| state 2022 | 1 |
| state 2023 | 1 |
| state 2024 | 1 |
| tract 2024 | 550 |
| zcta 2015 | 587 |
| zcta 2016 | 587 |
| zcta 2017 | 587 |
| zcta 2018 | 587 |
| zcta 2019 | 587 |
| zcta 2020 | 587 |
| zcta 2021 | 586 |
| zcta 2022 | 586 |
| zcta 2023 | 586 |
| zcta 2024 | 586 |

## Fresh-API re-derivation (C1), matches / checked per indicator

| indicator_id | match |
|---|---|
| acs5_b08141_workers_no_vehicle_pct | 8/8 |
| acs5_b08201_one_person_no_vehicle_pct | 8/8 |
| acs5_b08303_commute_45plus_min_pct | 8/8 |
| acs5_b08303_commute_60plus_min_pct | 8/8 |
| acs5_b09005_children_single_parent_households_pct | 8/8 |
| acs5_b09010_children_in_benefit_households_pct | 8/8 |
| acs5_b10051_grandparents_responsible_pct | 9/9 |
| acs5_b11001_female_householder_family_pct | 9/9 |
| acs5_b11001_living_alone_pct | 9/9 |
| acs5_b11001_married_couple_family_pct | 9/9 |
| acs5_b17010_family_child_poverty_pct | 9/9 |
| acs5_b17010_family_poverty_pct | 9/9 |
| acs5_b17010_single_mother_family_poverty_pct | 9/9 |
| acs5_b18101_disability_18_64_pct | 9/9 |
| acs5_b18101_disability_65plus_pct | 9/9 |
| acs5_b18101_disability_pct | 9/9 |
| acs5_b18101_disability_under18_pct | 9/9 |
| acs5_b19057_public_assistance_income_pct | 8/8 |
| acs5_b22003_poor_households_receiving_snap_pct | 8/8 |
| acs5_b22003_snap_households_below_poverty_pct | 8/8 |
| acs5_b25040_heat_electricity_pct | 8/8 |
| acs5_b25040_heat_fuel_oil_pct | 8/8 |
| acs5_b25040_heat_no_fuel_pct | 8/8 |
| acs5_b25040_heat_propane_pct | 8/8 |
| acs5_b25040_heat_utility_gas_pct | 8/8 |
| acs5_b25040_heat_wood_pct | 8/8 |
| acs5_b25044_no_vehicle_pct | 8/8 |
| acs5_b25044_owner_no_vehicle_pct | 8/8 |
| acs5_b25044_renter_no_vehicle_pct | 8/8 |
| acs5_b25047_lacking_plumbing_pct | 8/8 |
| acs5_b25051_lacking_kitchen_pct | 8/8 |
| acs5_b27002_private_coverage_pct | 8/8 |
| acs5_b27003_public_coverage_pct | 8/8 |
| acs5_b28002_broadband_any_pct | 8/8 |
| acs5_b28002_cellular_only_pct | 8/8 |
| acs5_b28002_no_internet_subscription_pct | 8/8 |
| acs5_b28003_households_computer_broadband_pct | 8/8 |
| acs5_b28003_households_computer_no_internet_pct | 8/8 |
| acs5_b28003_households_no_computer_pct | 8/8 |
| acs5_b28009_persons_computer_broadband_pct | 9/9 |
| acs5_b28009_persons_computer_no_internet_pct | 9/9 |
| acs5_b28009_persons_no_computer_pct | 9/9 |
| acs5_c27001_uninsured_19_64_pct | 9/9 |
| acs5_c27001_uninsured_pct | 9/9 |
| acs5_c27001_uninsured_under19_pct | 9/9 |
| acs5_c27007_medicaid_pct | 8/8 |
| acs5_commute_carpool_pct | 9/9 |
| acs5_commute_drove_alone_pct | 9/9 |
| acs5_commute_public_transit_pct | 9/9 |
| acs5_commute_walked_pct | 9/9 |
| acs5_commute_worked_from_home_pct | 9/9 |
| acs5_snap_receipt_pct | 5/5 |

## Cross-source checks vs independent Census products (C2), year 2024

| indicator_id | matches/checked |
|---|---|
| acs5_b10051_grandparents_responsible_pct | 4/4 |
| acs5_b17010_family_child_poverty_pct | 4/4 |
| acs5_b17010_family_poverty_pct | 4/4 |
| acs5_b17010_single_mother_family_poverty_pct | 4/4 |
| acs5_b18101_disability_pct | 12/12 |
| acs5_b19057_public_assistance_income_pct | 4/4 |
| acs5_b25040_heat_electricity_pct | 4/4 |
| acs5_b25040_heat_fuel_oil_pct | 4/4 |
| acs5_b25040_heat_no_fuel_pct | 4/4 |
| acs5_b25040_heat_propane_pct | 4/4 |
| acs5_b25040_heat_utility_gas_pct | 4/4 |
| acs5_b25040_heat_wood_pct | 4/4 |
| acs5_b25044_no_vehicle_pct | 4/4 |
| acs5_b28002_broadband_any_pct | 4/4 |
| acs5_c27001_uninsured_pct | 12/12 |
| acs5_commute_walked_pct | 4/4 |

## Reconciliation: race-alone tables A..G sum to all-race universe (B)

| table | year | geo | sum(A..G) | all-race total | ok |
|---|---|---|---|---|---|
| C27001 | 2024 | state 31 | 1,950,854 | 1,950,854 | yes |
| B28009 | 2024 | state 31 | 1,931,011 | 1,931,011 | yes |
| B22005 | 2024 | state 31 | 797,847 | 797,847 | yes |
| B17010 | 2024 | state 31 | 500,016 | 500,016 | yes |
| B18101 | 2024 | state 31 | 1,950,854 | 1,950,854 | yes |
| B11001 | 2024 | state 31 | 797,847 | 797,847 | yes |
| B10051 | 2024 | state 31 | 24,053 | 24,052 | yes |
| B08105 | 2024 | state 31 | 1,013,728 | 1,013,728 | yes |
| C27001 | 2024 | county 31055 | 584,484 | 584,484 | yes |
| B28009 | 2024 | county 31055 | 578,844 | 578,844 | yes |
| B22005 | 2024 | county 31055 | 238,430 | 238,430 | yes |
| B17010 | 2024 | county 31055 | 143,327 | 143,327 | yes |
| B18101 | 2024 | county 31055 | 584,484 | 584,484 | yes |
| B11001 | 2024 | county 31055 | 238,430 | 238,430 | yes |
| B10051 | 2024 | county 31055 | 8,870 | 8,869 | yes |
| B08105 | 2024 | county 31055 | 304,027 | 304,027 | yes |
| C27001 | 2024 | county 31109 | 321,844 | 321,844 | yes |
| B28009 | 2024 | county 31109 | 313,307 | 313,307 | yes |
| B22005 | 2024 | county 31109 | 134,126 | 134,126 | yes |
| B17010 | 2024 | county 31109 | 78,277 | 78,277 | yes |
| B18101 | 2024 | county 31109 | 321,844 | 321,844 | yes |
| B11001 | 2024 | county 31109 | 134,126 | 134,126 | yes |
| B10051 | 2024 | county 31109 | 3,087 | 3,087 | yes |
| B08105 | 2024 | county 31109 | 173,735 | 173,735 | yes |
| C27001 | 2024 | county 31015 | 1,661 | 1,661 | yes |
| B28009 | 2024 | county 31015 | 1,656 | 1,656 | yes |
| B22005 | 2024 | county 31015 | 744 | 744 | yes |
| B17010 | 2024 | county 31015 | 514 | 514 | yes |
| B18101 | 2024 | county 31015 | 1,661 | 1,661 | yes |
| B11001 | 2024 | county 31015 | 744 | 744 | yes |
| B10051 | 2024 | county 31015 | 9 | 9 | yes |
| B08105 | 2024 | county 31015 | 754 | 754 | yes |
| C27001 | 2019 | state 31 | 1,884,850 | 1,884,850 | yes |
| B28009 | 2019 | state 31 | 1,862,842 | 1,862,842 | yes |
| B22005 | 2019 | state 31 | 759,176 | 759,176 | yes |
| B17010 | 2019 | state 31 | 483,908 | 483,908 | yes |
| B18101 | 2019 | state 31 | 1,884,850 | 1,884,850 | yes |
| B11001 | 2019 | state 31 | 759,176 | 759,176 | yes |
| B10051 | 2019 | state 31 | 26,031 | 26,031 | yes |
| B08105 | 2019 | state 31 | 987,673 | 987,673 | yes |
| C27001 | 2019 | county 31055 | 553,559 | 553,559 | yes |
| B28009 | 2019 | county 31055 | 547,705 | 547,705 | yes |
| B22005 | 2019 | county 31055 | 218,061 | 218,061 | yes |
| B17010 | 2019 | county 31055 | 134,664 | 134,664 | yes |
| B18101 | 2019 | county 31055 | 553,559 | 553,559 | yes |
| B11001 | 2019 | county 31055 | 218,061 | 218,061 | yes |
| B10051 | 2019 | county 31055 | 8,282 | 8,282 | yes |
| B08105 | 2019 | county 31055 | 289,258 | 289,258 | yes |
| C27001 | 2019 | county 31109 | 308,643 | 308,643 | yes |
| B28009 | 2019 | county 31109 | 299,827 | 299,827 | yes |
| B22005 | 2019 | county 31109 | 124,324 | 124,324 | yes |
| B17010 | 2019 | county 31109 | 73,722 | 73,722 | yes |
| B18101 | 2019 | county 31109 | 308,643 | 308,643 | yes |
| B11001 | 2019 | county 31109 | 124,324 | 124,324 | yes |
| B10051 | 2019 | county 31109 | 3,612 | 3,612 | yes |
| B08105 | 2019 | county 31109 | 170,036 | 170,036 | yes |
| C27001 | 2019 | county 31015 | 1,909 | 1,909 | yes |
| B28009 | 2019 | county 31015 | 1,909 | 1,909 | yes |
| B22005 | 2019 | county 31015 | 904 | 904 | yes |
| B17010 | 2019 | county 31015 | 579 | 579 | yes |
| B18101 | 2019 | county 31015 | 1,909 | 1,909 | yes |
| B11001 | 2019 | county 31015 | 904 | 904 | yes |
| B10051 | 2019 | county 31015 | 13 | 13 | yes |
| B08105 | 2019 | county 31015 | 979 | 979 | yes |

## Notes

- 14 SAHIE county rows have a model universe <100 (SAHIE is a modeled product; suppression rule not applied, MOE published)
- 43493 unsuppressed rows are exactly 0 or 100 with 100<=n<300 (kept; MOE retained)
- 107 all-race indicator-years have <93 counties with data (e.g. [(('acs5_b18101_disability_under18_pct', 2019, 'all'), 91), (('acs5_c27001_uninsured_under19_pct', 2019, 'all'), 91)])
- C2 acs5_snap_receipt_pct all state 31: no unsuppressed row in file (skipped)
- C2 acs5_commute_drove_alone_pct all state 31: no unsuppressed row in file (skipped)
- C2 acs5_commute_carpool_pct all state 31: no unsuppressed row in file (skipped)
- C2 acs5_commute_public_transit_pct all state 31: no unsuppressed row in file (skipped)
- C2 acs5_commute_worked_from_home_pct all state 31: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct black state 31: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct white state 31: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct hispanic state 31: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct asian state 31: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct all county 31055: no unsuppressed row in file (skipped)
- C2 acs5_commute_drove_alone_pct all county 31055: no unsuppressed row in file (skipped)
- C2 acs5_commute_carpool_pct all county 31055: no unsuppressed row in file (skipped)
- C2 acs5_commute_public_transit_pct all county 31055: no unsuppressed row in file (skipped)
- C2 acs5_commute_worked_from_home_pct all county 31055: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct black county 31055: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct white county 31055: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct hispanic county 31055: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct asian county 31055: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct all county 31109: no unsuppressed row in file (skipped)
- C2 acs5_commute_drove_alone_pct all county 31109: no unsuppressed row in file (skipped)
- C2 acs5_commute_carpool_pct all county 31109: no unsuppressed row in file (skipped)
- C2 acs5_commute_public_transit_pct all county 31109: no unsuppressed row in file (skipped)
- C2 acs5_commute_worked_from_home_pct all county 31109: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct black county 31109: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct white county 31109: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct hispanic county 31109: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct asian county 31109: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct all county 31153: no unsuppressed row in file (skipped)
- C2 acs5_commute_drove_alone_pct all county 31153: no unsuppressed row in file (skipped)
- C2 acs5_commute_carpool_pct all county 31153: no unsuppressed row in file (skipped)
- C2 acs5_commute_public_transit_pct all county 31153: no unsuppressed row in file (skipped)
- C2 acs5_commute_worked_from_home_pct all county 31153: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct black county 31153: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct white county 31153: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct hispanic county 31153: no unsuppressed row in file (skipped)
- C2 acs5_snap_receipt_pct asian county 31153: no unsuppressed row in file (skipped)
- B08201 vs B25044 no-vehicle agree on 0 geo-years