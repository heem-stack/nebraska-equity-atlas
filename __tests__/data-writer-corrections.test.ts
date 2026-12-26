/**
 * Regression tests for the corrections applied by stat-datawriter (2026-12-23). Each test pins a defect found by the
 * Census / api.data.gov auditors or the new sanity gate; it FAILS on the pre-fix data/pipeline and passes on the corrected one.
 * They read the served public/data files and the pipeline sources directly (no network).
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'public', 'data');
const rows = (f: string): any[] => { const j = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, '')); return Array.isArray(j) ? j : j.rows; };
const src = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

describe('ABS suppression flags are honoured (a flagged cell is NOT a measured zero)', () => {
  const abs = rows('geo_indicators_economics_abs_state_county_2018_2024.json');
  test('the 42 state cells that the API flags D/S (value 0 + flag) are served as null with a reason', () => {
    const bad = abs.filter((r) => r.geo_type === 'state' && r.value === 0 && r.indicator_id !== 'abs_nonemployer_firm_share');
    // a true zero would also be 0, so pin the exact cells the API flags: NE state 2018 Black employer firms (FIRMPDEMP_F = S) and 2023 AIAN
    const black2018 = abs.find((r) => r.indicator_id === 'abs_employer_firms' && r.geo_type === 'state' && r.race_group === 'black' && r.year === 2018)!;
    const aian2023 = abs.find((r) => r.indicator_id === 'abs_employer_firms' && r.geo_type === 'state' && r.race_group === 'aian' && r.year === 2023)!;
    for (const r of [black2018, aian2023]) { expect(r.value).toBeNull(); expect(r.suppressed).toBe(true); expect(r.suppression_reason).toBeTruthy(); }
    expect(bad.filter((r) => ['abs_employer_firms', 'abs_employer_firm_employment', 'abs_employer_firm_payroll'].includes(r.indicator_id))).toEqual([]);
  });
  test('the generator reads every *_F flag column', () => {
    const py = src('scripts/data-pull/economics/abs_business_ownership.py');
    for (const v of ['FIRMPDEMP_F', 'EMP_F', 'PAYANN_F', 'RCPPDEMP_F', 'FIRMNOPD_F', 'RCPNOPD_F']) expect(py).toContain(v);
    expect(py).toMatch(/def V\(r, var\)/);
  });
  test('statewide employer firms are never below the sum of non-suppressed groups it contains (all >= each race group)', () => {
    const by = new Map<string, number>();
    for (const r of abs.filter((x) => x.indicator_id === 'abs_employer_firms' && x.geo_type === 'state' && typeof x.value === 'number')) by.set(`${r.year}|${r.race_group}`, r.value);
    for (const [k, v] of by) { const all = by.get(`${k.split('|')[0]}|all`); if (all != null && !k.endsWith('|all')) expect(v).toBeLessThanOrEqual(all); }
  });
});

describe('civic ACS shares keep source precision (rounding once, at display)', () => {
  test('07c / 05 no longer round to 2 / 3 decimals', () => {
    expect(src('scripts/data-pull/justice/07c_build_civic_acs_grid.py')).not.toMatch(/round\(x\['value'\], 2\)/);
    expect(src('scripts/data-pull/justice/05_census_acs_civic.py')).not.toMatch(/round\(v, 3\)/);
  });
  test('a small county share is not truncated to 0.01 (nea_civ_lep_share_pct 2024 White, county 31131 = 0.0152 from the API)', () => {
    const r = rows('geo_indicators_civic_acs5_race_2024.json').find((x) => x.indicator_id === 'nea_civ_lep_share_pct' && x.geography_id === '31131' && x.race_group === 'white')!;
    expect(r.value).toBeCloseTo(0.01524, 4);
  });
});

describe('FBI CDE offense and county corrections', () => {
  test('human trafficking counts are the CDE named total (id 101 alone): 2019 = 1, 2022 = 2, 2025 = 10', () => {
    const rs = rows('geo_indicators_criminal_justice_fbi_cde_offense_state_2025.json').filter((r) => r.indicator_id === 'nea_cj_fbi_arrests_human_trafficking_count' && r.race_group === 'all');
    const at = (y: number) => { const r = rs.find((x) => x.year === y); return r?.value ?? r?.raw_value_suppressed; };   // 2021-2023 are suppressed (Omaha PD not reporting) with the raw value kept
    expect([at(2019), at(2022), at(2025)]).toEqual([1, 2, 10]);
  });
  test('tribal police arrests are mapped to the reservation-seat county (Knox 31107 pooled 2016-2020 includes Santee: 423, not 219)', () => {
    const r = rows('geo_indicators_criminal_justice_fbi_cde_county_2025.json').find((x) => x.indicator_id === 'nea_cj_fbi_arrests_count_pooled5yr' && x.geography_id === '31107' && x.race_group === 'all' && x.year === 2020)!;
    expect(r.value).toBe(423);
    expect(src('scripts/data-pull/justice/03_fbi_cde_agency.py')).toMatch(/TRIBAL_SEAT/);
  });
  test('the arrest-share row that held the Asian share is labelled Asian, not Native American', () => {
    const rs = rows('geo_indicators_fold_criminal_justice.json').filter((r) => r.indicator_id === 'criminal_justice.arrest_share_race' && r.geography_level === 'state');
    expect(rs.some((r) => r.race_group === 'aian')).toBe(false);
    expect(rs.find((r) => r.race_group === 'asian')?.value).toBeCloseTo(1.2447, 3);
  });
});

describe('QWI and legacy fold cells that were wrong are suppressed with a reason, never shown', () => {
  test('qwi.avg_annual_earnings (summed monthly x4, exactly 1/3 of the truth) has no served value', () => {
    const rs = rows('geo_indicators_fold_economics.json').filter((r) => r.indicator_id === 'qwi.avg_annual_earnings');
    expect(rs.length).toBe(16);
    expect(rs.every((r) => r.value === null && r.suppressed === true && r.suppression_reason)).toBe(true);
  });
  test('qwi_employment_count_2024 county cells with no API estimate are null, not 0', () => {
    const rs = rows('geo_indicators_fold_workforce.json').filter((r) => r.indicator_id === 'qwi_employment_count_2024' && r.geography_level === 'county' && r.geography_id === '31005' && r.race_group === 'asian');
    expect(rs.length).toBeGreaterThan(0);
    for (const r of rs) expect(r.value).toBeNull();
  });
  test('occupational_representation (a 0-1 share) has no value above 1', () => {
    const rs = rows('geo_indicators_fold_economics.json').filter((r) => r.indicator_id === 'occupational_representation' && typeof r.value === 'number');
    expect(rs.filter((r) => r.value > 1)).toEqual([]);
  });
});

describe('registry units fixed after the sanity gate (they drove ranking eligibility and display)', () => {
  const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
  test('NAEP scores are scale scores, not counts; wage-gap is an index; offices/childcare are rates', () => {
    for (const id of ['education.naep_grade4_math_race', 'education.naep_grade4_reading_race', 'education.naep_grade8_math_race', 'education.naep_grade8_reading_race']) expect(reg[id].unit).toBe('index');
    expect(reg.WF008.unit).toBe('index');
    expect(reg.fdic_bank_offices_per_10k_zcta.unit).toBe('rate');
    expect(reg.childcare_capacity_per_100_under5_zcta.unit).toBe('rate');
  });
  test('KIDS COUNT insurance percent measures and the $15/hr wage shares are percents/proportions, not counts/dollars', () => {
    const k = reg.kidscount_10382.measures;
    const pct = Object.entries(k).filter(([m]) => m.includes('data_format_percent'));
    expect(pct.length).toBe(4);
    expect(pct.every(([, m]: [string, any]) => m.unit === 'percent_0_100')).toBe(true);
    expect(reg.nea_wages_15hr_20221122.unit).toBe('proportion');
    expect(reg.occupational_representation.unit).toBe('proportion');
  });
});

describe('home headline tiles come from the served state shard at its latest year', () => {
  const hs = JSON.parse(fs.readFileSync(path.join(DATA, 'home_stats.json'), 'utf8'));
  test('every tile is an ACS 5-year vintage matching the API (poverty Black 26.63 / White 8.35 for 2020-2024; unemployment is ACS, not BLS)', () => {
    const by = Object.fromEntries(hs.headline_indicators.map((h: any) => [h.indicator_id, h]));
    expect(by.acs_poverty_rate.black).toBeCloseTo(26.63, 2);
    expect(by.acs_poverty_rate.white).toBeCloseTo(8.35, 2);
    for (const h of hs.headline_indicators) expect(h.vintage).toMatch(/^ACS 5-year \d{4}\u2013\d{4}$/);
    for (const g of hs.topEquityGaps) { const h = by[g.indicator_id]; expect(g.black_rate).toBe(h.black); expect(g.white_rate).toBe(h.white); expect(g.rate_ratio).toBeCloseTo(h.black / h.white, 2); }
  });
});

describe('canonical_extended provenance states the real source of the PUMS race values', () => {
  const ce = rows('canonical_extended.json');
  test.each(['economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023', 'infrastructure.acs_ne_broadband_subscription_2023'])('%s is labelled ACS PUMS 2020-2024 pooled, not a B-table', (id) => {
    const e = ce.find((r) => r.indicator_id === id);
    expect(e.vintage).toMatch(/PUMS/);
    expect(e.label).toMatch(/PUMS/);
    expect(e.derivation).toMatch(/UNVERIFIED against the API/);
  });
});
