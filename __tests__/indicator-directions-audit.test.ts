/**
 * Direction-table corrections from the stat-disparity audit (2026-12-23). Evidence per entry is in
 * fix-reports/stat-disparity.md and fix-reports/stat-disparity-direction-ledger.csv.
 */
import { getIndicatorDirection } from '@/lib/indicator-directions';

describe('indicator direction corrections', () => {
  test.each([
    // demographic descriptors have no better/worse
    ['acs5_2024.median_age', 'neutral'],
    ['median_age', 'neutral'],
    ['acs5_2024.population', 'neutral'],
    ['nea_median_age_20221117', 'neutral'],
    ['nea_diversity_index_20230109', 'neutral'],
    // survey-question category shares are a composition, not an outcome
    ['nea_health_brfss_age', 'neutral'],
    ['nea_health_brfss_education', 'neutral'],
    ['nea_health_brfss_employment', 'neutral'],
    ['nea_health_brfss_income', 'neutral'],
    ['nea_health_brfss_marital_status', 'neutral'],
    ['nea_health_brfss_number_of_children', 'neutral'],
    ['nea_health_brfss_overall_health', 'neutral'],
    ['nea_health_brfss_veteran_status', 'neutral'],
    ['nea_sj_affh_tenants_public_housing', 'neutral'],
    // inverted before: the adverse answer / the adverse group
    ['nea_health_brfss_fruit_consumption', 'lower_better'], // "consumed fruit LESS than one time per day"
    ['nea_car_access_20230113', 'lower_better'],            // zero-vehicle households
    ['brfss.household_income_under_25000', 'lower_better'], // share with income under $25,000
    ['cdc_brfss_under_65_coverage', 'higher_better'],        // holds the share WITH coverage (White NE 90.5%)
    // stat-datawriter decisions (batch 2): SNAP receipt tracks need and access; take-up of the eligible is better when higher; HIV testing is protective
    ['acs_snap_receipt_rate', 'neutral'],
    ['SS003', 'neutral'],
    ['nea_sj_snap_takeup_proxy', 'neutral'],
    ['nea_sj_snap_takeup_rate', 'higher_better'],
    ['brfss_q.hivtst6', 'higher_better'],
    ['brfss_q.hivtst7', 'higher_better'],
    ['nea_health_brfss_hiv_test', 'higher_better'],
  ])('%s -> %s', (id, want) => { expect(getIndicatorDirection(id)).toBe(want); });

  test('unmapped ids stay neutral (never a guess)', () => {
    expect(getIndicatorDirection('not_a_real_indicator_id_zzz')).toBe('neutral');
  });
});
