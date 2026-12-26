/**
 * stat-grant-cna: the typed (hand-entered) numbers behind the CNA builder and the Analyze page text are verified, labelled for what they are,
 * and never printed as something they are not. The Census-derived values are checked against scripts/cna-typed/census-snapshot-2023.json
 * (the raw api.census.gov ACS 2019-2023 results the generator pulled; no key in it); Healthy People 2030 targets against the objective pages.
 *
 * Each assertion fails on the data and text the site served before this fix:
 *  - SDOH-01 target 7.5 (HP2030: 8.0), AHS-01 7.7 (7.6), graduation filed as AH-R01 90.0 (AH-08 90.7),
 *  - HP2030 "targets" that do not exist: 83.7-year life expectancy (AH-01), 94.3% broadband (SDOH-04), 34.6% LILA ceiling (NWS-03),
 *  - NE owner cost burden 22.4 (that is the "Two or more races" row), unemployment of adults without a diploma 8.9 (ACS: 5.4),
 *  - NE Black population 74,000 (ACS: 94,131) and 5.0% (4.76%) used by the Analyze text and its excess-deaths estimate.
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const hp = read('hp2030_benchmarks.json') as Record<string, Record<string, any>>;
const sup = read('cna_hp2030_statewide_supplement.json') as Record<string, Record<string, any>>;
const an = read('analyze_supplemental_data.json') as Record<string, Record<string, any>>;
const SNAP_DIR = path.resolve(__dirname, '..', 'scripts', 'cna-typed');
// the snapshot of the ACS vintage the files were generated for (hp2030_benchmarks._meta.acs_vintage)
const snapFile = fs.readdirSync(SNAP_DIR).filter((f) => /^census-snapshot-\d{4}\.json$/.test(f)).find((f) => JSON.parse(fs.readFileSync(path.join(SNAP_DIR, f), 'utf8')).vintage === (hp as any)._meta.acs_vintage);
if (!snapFile) throw new Error('no census snapshot for the vintage of hp2030_benchmarks.json');
const snap = JSON.parse(fs.readFileSync(path.join(SNAP_DIR, snapFile), 'utf8'));
const V = snap.values;

const entries = Object.entries(hp).filter(([k]) => k !== '_meta');
const supEntries = Object.entries(sup).filter(([k]) => k !== '_meta');

describe('hp2030_benchmarks.json', () => {
  test('every entry has a numeric target, a known benchmark type, a direction and a verification status', () => {
    expect(entries.length).toBe(15);
    for (const [k, e] of entries) {
      expect(typeof e.target).toBe('number');
      expect(Number.isFinite(e.target)).toBe(true);
      expect(['hp2030', 'parity', 'national_comparison']).toContain(e.benchmark_type);
      expect(['increase', 'decrease']).toContain(e.direction);
      expect(['census_api', 'published_source', 'served_shard', 'unverified']).toContain(e.verification?.status);
      expect(k).toBeTruthy();
    }
  });

  test('Healthy People 2030 targets equal the published objectives', () => {
    expect(hp['economics.acs_ne_poverty_rate_black_vs_white_2023']).toMatchObject({ objective_id: 'SDOH-01', target: 8.0, baseline_national: 11.8, baseline_year: 2018, benchmark_type: 'hp2030' });
    expect(hp['health.acs_ne_uninsured_black_vs_white_nh_2023']).toMatchObject({ objective_id: 'AHS-01', target: 7.6, benchmark_type: 'hp2030' }); // 92.4% insured
    expect(hp['education.nde_ne_graduation_rate_state_2024_2025']).toMatchObject({ objective_id: 'AH-08', target: 90.7, baseline_national: 84.1, benchmark_type: 'hp2030' });
  });

  test('no objective id that is not what it was claimed to be, and nothing but a real HP2030 objective is typed hp2030', () => {
    const ids = entries.map(([, e]) => e.objective_id as string);
    for (const bad of ['AH-R01', 'AH-R01-inverse', 'NWS-03', 'SDOH-04', 'AH-01', 'HUD-NSP', 'Lumina-B50', 'BLS-FE', 'HUD-CB30', 'HUD-AllAmerican25']) expect(ids).not.toContain(bad);
    const realHp2030 = new Set(['SDOH-01', 'AHS-01', 'AH-08']);
    for (const [, e] of entries) if (e.benchmark_type === 'hp2030') expect(realHp2030.has(e.objective_id)).toBe(true);
  });

  test('a non-HP2030 benchmark never claims a target year and its description says it is not a goal or objective', () => {
    for (const [k, e] of entries) {
      if (e.benchmark_type === 'hp2030') { expect(e.year).toBe(2030); continue; }
      expect(e.year).toBeNull();
      expect(String(e.description)).toMatch(/not a goal|parity benchmark|national comparison|not a Healthy People 2030 objective/i);
      expect(String(e.description)).not.toMatch(/HUD Neighborhood Stabilization|National Housing Act|Lumina|NAIRU|AllAmerican/i);
      void k;
    }
  });

  test('the Census-derived targets and descriptions equal the Census API snapshot (White non-Hispanic parity, U.S. comparisons)', () => {
    expect(hp['economics.median_household_income_2023'].target).toBe(V.mhi.white_nh); // 78,072: White non-Hispanic, not White alone (77,418)
    expect(hp['economics.acs_ne_median_home_value_black_vs_white_2023'].target).toBe(V.homeValue.white_nh);
    expect(hp['education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023'].target).toBe(V.education.white_nh.bach);
    expect(hp['education.acs_ne_less_than_hs_black_vs_white_nh_2023'].target).toBe(V.education.white_nh.lesshs);
    expect(hp['economics.homeownership_2023'].target).toBe(V.homeownership.us_all);
    expect(hp['economics.acs_ne_rent_cost_burden_30plus_2023'].target).toBe(V.renter_burden.us_all);
    expect(hp['economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023'].target).toBe(V.owner_burden.us_all);
    expect(hp['economics.acs_ne_poverty_rate_black_vs_white_2023'].description).toContain(`${V.poverty.black}%`);
    expect(hp['health.acs_ne_uninsured_black_vs_white_nh_2023'].description).toContain(`${V.uninsured.black}%`);
  });

  test('no description contains broken text encoding', () => {
    for (const [, e] of entries) expect(String(e.description)).not.toMatch(/â€|Ã—|Ã|\uFFFD|â‰/);
  });

  test('the "Nebraska ... <number>" sentences are the ones lib/cna-display hides; the first sentence states the objective with its own target', () => {
    for (const [, e] of entries) {
      const first = String(e.description).split(/(?<=[.!?])\s+(?=[A-Z(])/)[0];
      expect(first).not.toMatch(/\bNebraska\b.*\d/);
    }
  });
});

describe('cna_hp2030_statewide_supplement.json', () => {
  test('exactly the 20 CNA indicators are covered: 15 with a numeric target in hp2030_benchmarks + 5 target-less ones carried here', () => {
    const noTarget = supEntries.filter(([, e]) => e.benchmark);
    expect(noTarget.map(([k]) => k).sort()).toEqual([
      'health.hud_pit_ne_black_homelessness_rate',
      'health.life_expectancy_tract_min',
      'health.usda_lila_black_share',
      'infrastructure.acs_ne_broadband_subscription_2023',
      'workforce.acs_ne_unemp_by_education_2023',
    ]);
    for (const [, e] of noTarget) {
      expect(e.benchmark.target).toBeNull();
      expect(e.benchmark.benchmark_type).toBe('none');
    }
    for (const k of Object.keys(hp)) if (k !== '_meta') expect(hp[k].target).not.toBeNull();
  });

  test('every entry says whether it was verified; an unverified one says so in the note a reader sees', () => {
    for (const [, e] of supEntries) {
      expect(['census_api', 'served_shard', 'published_source', 'unverified']).toContain(e.verification);
      if (e.verification === 'unverified') expect(String(e.note)).toMatch(/not independently verified/i);
    }
  });

  test('Census-derived values equal the Census API snapshot', () => {
    const g = (k: string) => sup[k];
    expect(g('education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023')).toMatchObject({ black: V.education.black.bach, white: V.education.white_nh.bach });
    expect(g('education.acs_ne_less_than_hs_black_vs_white_nh_2023')).toMatchObject({ black: V.education.black.lesshs, white: V.education.white_nh.lesshs });
    expect(g('economics.acs_ne_median_home_value_black_vs_white_2023')).toMatchObject({ black: V.homeValue.black, white: V.homeValue.white_nh });
    expect(g('infrastructure.acs_ne_broadband_subscription_2023').overall).toBe(V.broadband.all);
    expect(g('workforce.acs_ne_unemp_by_education_2023').overall).toBe(V.unemployment.all);
    expect(g('economics.acs_ne_rent_cost_burden_30plus_2023').overall).toBe(V.renter_burden.all);
    // was 22.4: the "Two or more races" row of the owner cost-burden series, not Nebraska overall
    expect(g('economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023').overall).toBe(V.owner_burden.all);
    expect(g('economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023').overall).not.toBe(22.4);
    expect(g('social_justice.vera_ne_jail_population_black_vs_white').blackPopulationShare).toBe(V.pop.black_share2);
  });

  test('the 8.9% "adults without a diploma" figure (ACS B23006 says 5.4) is gone', () => {
    const note = String(sup['workforce.acs_ne_unemp_by_education_2023'].note);
    expect(note).toContain(`${V.unemployment.lesshs_25_64}%`);
    expect(note).not.toContain('8.9%');
  });

  test('values taken from the served shard equal the snapshot (graduation by race, HMDA decided basis, CPS small sample, BJS jail share, USDA FARA)', () => {
    const sh = snap.served_shard;
    expect(sup['education.nde_ne_graduation_rate_state_2024_2025']).toMatchObject({ displayMode: 'black_white', black: sh.grad.black, white: sh.grad.white });
    // was black 87.9 = the ALL-students rate (Black is 79.04)
    expect(sup['education.nde_ne_graduation_rate_state_2024_2025'].black).not.toBe(87.9);
    expect(sup['education.nde_ne_graduation_rate_state_2024_2025'].black).toBeLessThan(sh.grad.all);
    // was 22.7 / 12.2 on an all-applications denominator
    expect(sup['economics.hmda_ne_2023_denial_rate_black_vs_white']).toMatchObject({ black: sh.hmda.black, white: sh.hmda.white });
    expect(sup['economics.hmda_ne_2023_denial_rate_black_vs_white'].black).not.toBe(22.7);
    expect(sup['civic.voter_registration'].black).toBe(sh.cps.reg);
    expect(sup['civic.voter_turnout'].black).toBe(sh.cps.turn);
    expect(String(sup['civic.voter_registration'].note)).toMatch(/fewer than 100 respondents/);
    expect(String(sup['civic.voter_registration'].note)).toMatch(/No gap is stated/);
    expect(sup['health.usda_lila_black_share']).toMatchObject({ displayMode: 'black_white', black: sh.lila.black, white: sh.lila.white });
    expect(sup['social_justice.vera_ne_jail_population_black_vs_white'].blackJailShare).toBe(sh.jail.share);
  });
  test('USDA LILA White share: the served 2019 cell 10.96 is the ALL-population share (stat-apidata audit), so it is flagged unverified until the shard carries 10.16', () => {
    const sh = snap.served_shard;
    const suspect = sh.lila.year === 2019 && Math.round(sh.lila.white * 100) / 100 === 10.96 || sh.lila.white === 11;
    expect(an['PH-5'].food_access_limited_black).toBe(sh.lila.black);
    if (suspect) {
      expect(sup['health.usda_lila_black_share'].verification).toBe('unverified');
      expect(an._verification['PH-5.food_access_limited_white'].status).toBe('unverified');
      expect(String(an._verification['PH-5.food_access_limited_white'].method)).toMatch(/10\.16/);
    } else {
      expect(sup['health.usda_lila_black_share'].verification).toBe('served_shard');
      expect(an._verification['PH-5.food_access_limited_white'].status).toBe('served_shard');
    }
  });

  test('the over-representation ratio equals jail share / population share (one rounding, at the end)', () => {
    const v = sup['social_justice.vera_ne_jail_population_black_vs_white'];
    expect(v.overRepresentationRatio).toBe(Math.round((v.blackJailShare / v.blackPopulationShare) * 10) / 10);
  });
});

describe('analyze_supplemental_data.json (typed constants the Analyze needs-statement text prints)', () => {
  test('NE Black population and its share equal ACS 2020-2024 B02001 (were 74,000 and 5.0)', () => {
    expect(an['GW-1'].ne_black_total_pop).toBe(snap.analyze.black_pop_2024);
    expect(an['GW-1'].ne_black_total_pop).toBeGreaterThan(90000);
    expect(an['CP-1'].ne_black_population_share_pct).toBe(snap.analyze.black_share_2024);
  });

  test('renter cost burden by race equals Census B25140B / B25140H (Atlas definition)', () => {
    expect(an['UP-5'].ne_black_cost_burden_pct).toBe(snap.analyze.ne_black_cost_burden_pct_2023);
    expect(an['UP-5'].ne_white_cost_burden_pct).toBe(snap.analyze.ne_white_cost_burden_pct_2023);
  });

  test('values corrected from the audit equal their sources (Census API ABS/ACS; served shard; published pages)', () => {
    expect(an['GW-1'].ne_black_urban_pop).toBe(snap.analyze.black_douglas_sarpy_2024); // was 24,000
    expect(an['CP-2'].white_employer_firms_est).toBe(snap.analyze.abs_2022.white); // was 11,000
    expect(an['CP-2'].black_market_share_pct).toBe(Math.round((10000 * snap.analyze.abs_2022.black) / snap.analyze.abs_2022.all) / 100); // was 3.8
    expect(an['CP-2'].black_market_share_pct).toBeLessThan(2);
    expect(an['EC-3'].sba_7a_total_loans).toBe(2118); // 22,968 is jobs supported
    expect(an['UP-1'].holc_total_zones).toBe(33);
    expect(an['CJ-4'].white_disparity).not.toBe(0.69); // 0.69 is the Asian value
    expect(an['CJ-4'].aian_disparity_max).toBeLessThan(1.6);
    expect(an['CP-5'].ne_living_wage_annual).toBe(45241);
    expect(an['PH-4'].hpsa_count).toBe(136);
    expect(an['UP-4'].geography).toBe('Nebraska statewide');
    expect(an['UP-5'].pre1940_all_housing_pct).toBeGreaterThan(20);
    expect(an['UP-5']).not.toHaveProperty('pre1940_black_pct'); // misnamed: it is the share of ALL housing units
  });

  test('the dissimilarity index is computed from the Census API over a named geography (was 65 with no geography or year)', () => {
    expect(an['UP-1'].dissimilarity_index).toBe(Math.round(snap.analyze.dissimilarity_douglas_2024.index));
    expect(an['UP-1'].dissimilarity_geography).toMatch(/Douglas County/);
    expect(String(an['UP-1'].dissimilarity_basis)).toMatch(/B02001/);
    expect(an._verification['UP-1.dissimilarity_index'].status).toBe('census_api');
    expect(an['UP-1'].black_concentration_pct).toBeGreaterThan(60);
    expect(an['UP-1'].black_concentration_pct).toBeLessThan(70);
  });

  test('derived constants agree with the figures they derive from', () => {
    expect(an['GW-4'].housing_wage - an['GW-4'].min_wage).toBeCloseTo(an['GW-4'].hourly_shortfall, 2);
    expect(Math.round(an['GW-4'].hourly_shortfall * an['GW-4'].annual_hours)).toBe(an['GW-4'].annual_shortfall);
    expect(an['CP-2'].black_employer_firms / (an['CP-2'].black_employer_firms + an['CP-2'].white_employer_firms_est) * 100).toBeCloseTo(an['CP-2'].black_market_share_pct, 0);
    expect(an['UP-1'].holc_hazardous_zones).toBeLessThanOrEqual(an['UP-1'].holc_total_zones);
  });

  test('every typed constant that no API serves is listed as unverified, so it is never presented as verified', () => {
    const v = an._verification as unknown as Record<string, { status: string }>;
    expect(Object.values(v).filter((x) => x.status === 'unverified').length).toBeGreaterThan(8);
    expect(v['GW-1.ne_black_total_pop'].status).toBe('census_api');
    expect(v['UP-5.ne_black_cost_burden_pct'].status).toBe('census_api');
  });
});
