/**
 * stat-grant-cna: the sentences the Grant Builder and the CNA print state only what their figures support.
 * Every case below fails on the code that shipped before this round (the old behaviour is named in each test).
 */
import fs from 'fs';
import path from 'path';
import {
  formatGapLine,
  formatKeyFigureLine,
  gapGeographyText,
  homeownershipClauseFromGaps,
  legacyGapRatio,
  type GapBase,
} from '../lib/grant-builder-gaps';
import { LEGISLATIVE_CONTEXT, benchmarkTargetText, firstSentence, parseLmiPercent, qctStatement } from '../lib/grant-builder-text';
import { classifyStrength, STRENGTH_ADJECTIVE } from '../lib/canonical/narrative-strength';
import { benchmarkLine, buildIndicatorList, disparityStrength, pairSummary, problemStatement, ratioVerdict, unverifiedCaveat, type BPRSIndicator } from '../components/cna-guards';
import type { CNAPageProps, HomeStats, StatewideSupplements } from '../components/cna-client';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const registry = createRegistry(read('indicator_registry.json') as IndicatorRegistry);
const FORBIDDEN = /\bNaN\b|\bundefined\b|\bInfinity\b|\bnull\b|\[object|0\.0 percentage points/;

const gap = (over: Partial<GapBase> = {}): GapBase => ({
  indicator_id: 'acs_poverty_rate_v2', label: 'Poverty rate', domain: 'economics', black: 24.1, white: 10.6, rate_ratio: 2.27,
  unit: 'percent_0_100', vintage: 'ACS 2020–2024', scope: 'zip', ...over,
});

describe('Grant Builder: every figure line names its geography (a statewide figure is never read as local)', () => {
  test('each scope has its own reader wording', () => {
    expect(gapGeographyText({ scope: 'statewide' })).toBe('Geography: Nebraska (statewide).');
    expect(gapGeographyText({ scope: 'zip' })).toBe('Geography: ZIP code.');
    expect(gapGeographyText({ scope: 'county' }, 'Douglas County')).toBe('Geography: County (Douglas County).');
    expect(gapGeographyText({})).toBe('Geography: Nebraska (statewide).'); // a legacy figure without a scope is statewide
  });
  test('formatGapLine carries it (the Word line used to say nothing about geography)', () => {
    const line = formatGapLine(gap({ scope: 'statewide' }), 1, 'Black/African American', 'Nebraska State Average', registry);
    expect(line).toContain('Geography: Nebraska (statewide).');
    expect(line).not.toMatch(FORBIDDEN);
  });
  test('a statewide key figure in a ZIP statement says it is not a measurement of that ZIP', () => {
    const line = formatKeyFigureLine(gap({ scope: 'statewide' }), 'Black/African American', 'Nebraska State Average', registry, 'ZIP 68104');
    expect(line).toMatch(/Nebraska statewide figure, not a measurement of ZIP 68104/);
  });
  test('a local key figure, or a statewide figure in a statewide statement, gets no such disclaimer', () => {
    expect(formatKeyFigureLine(gap({ scope: 'zip' }), 'A', 'B', registry, 'ZIP 68104')).not.toMatch(/not a measurement/);
    expect(formatKeyFigureLine(gap({ scope: 'statewide' }), 'A', 'B', registry, 'Nebraska (Statewide)')).not.toMatch(/not a measurement/);
  });
});

describe('Grant Builder: homeownership clause', () => {
  const own = (black: number, white: number): GapBase => gap({ indicator_id: 'acs_homeownership_rate', label: 'Homeownership rate', black, white, rate_ratio: black / white });
  test('a difference that rounds to 0.0 is not printed as a gap ("trails by 0.0 percentage points")', () => {
    const c = homeownershipClauseFromGaps([own(70.04, 70.0)], 'A', 'B', null)!;
    expect(c).not.toMatch(/trails/);
    expect(c).toMatch(/is not below/);
  });
  test('a real gap is printed once, with one decimal, and its geography', () => {
    const c = homeownershipClauseFromGaps([own(30.4, 66.5)], 'Black/African American', 'Nebraska State Average', null)!;
    expect(c).toContain('trails Nebraska State Average homeownership by 36.1 percentage points');
    expect(c).toContain('Geography: ZIP code.');
  });
});

describe('Grant Builder: QCT statement (was: "ZIP 68046 IS A QUALIFIED CENSUS TRACT" for any ZIP whose county holds a QCT)', () => {
  const crosswalk = read('geo_qct_crosswalk.json') as { county_fips: string; is_qct: boolean; county_name: string; qct_year: number }[];
  test('a ZIP is never called a QCT, and the designation year is stated', () => {
    for (const countyFips of [null, '055', '109', '999']) {
      const s = qctStatement({ zip: '68046', countyFips, crosswalk });
      expect(s.text).not.toMatch(/\bIS A QUALIFIED CENSUS TRACT\b/i);
      expect(s.text).not.toMatch(/ZIP 68046 is a QCT/i);
      expect(s.text).toMatch(/huduser\.gov/);
    }
  });
  // expected values come from the crosswalk itself (stat-datawriter refreshes it when HUD publishes a new year): nothing here pins 2024 / 62 / 39
  const designated = crosswalk.filter((e) => e.is_qct);
  const year = Math.max(...designated.map((e) => e.qct_year));
  const countyNames = [...new Set(designated.map((e) => e.county_name))].sort();
  const douglas = designated.filter((e) => e.county_fips === '055');
  test('without a known county the statement lists the counties that hold designated tracts and the year', () => {
    const s = qctStatement({ zip: '68104', countyFips: null, crosswalk });
    expect(s.verdict).toBe('unknown');
    expect(s.year).toBe(year);
    expect(s.text).toContain(`HUD ${year} designation`);
    expect(s.text).toContain('Douglas County');
    expect(s.text).toContain(`${designated.length} Nebraska tracts in ${countyNames.length} counties`);
  });
  test('a county with designated tracts reports their number and still refuses to call a ZIP or site a QCT', () => {
    const s = qctStatement({ zip: '', countyFips: '055', crosswalk, countyName: 'Douglas County' });
    expect(s.verdict).toBe('unknown'); // no zip given: nothing is claimed
    const c = qctStatement({ zip: '68104', countyFips: '055', crosswalk, countyName: 'Douglas County' });
    expect(c.verdict).toBe('county_has_qct');
    expect(c.countyQctTracts).toBe(douglas.length);
    expect(c.text).toContain(`Douglas County has ${douglas.length} Qualified Census Tracts`);
    expect(c.text).toMatch(/does not show that ZIP 68104/);
  });
  test('a county with none says so', () => {
    const withTracts = new Set(designated.map((e) => e.county_fips));
    const none = ['001', '003', '005', '007', '009', '011', '013'].find((f) => !withTracts.has(f))!;
    const c = qctStatement({ zip: '68901', countyFips: none, crosswalk, countyName: 'No-QCT County' });
    expect(c.verdict).toBe('county_has_none');
    expect(c.text).toMatch(/no Qualified Census Tract/);
  });
});

describe('Grant Builder: legislative context carries no typed bill count (was "1,847 tracked bills")', () => {
  test('no digits-with-comma counts', () => {
    for (const t of Object.values(LEGISLATIVE_CONTEXT)) expect(t).not.toMatch(/\d,\d{3}|tracked bills/);
  });
});

describe('CNA: direction-aware problem statement (was: "a modest racial disparity affecting Black residents" for ratios of 1.00 or Black fares better)', () => {
  const base: BPRSIndicator = {
    id: 'x', label: 'Test indicator', domain: 'Economics', domainSlug: 'economics', hp2030ObjectiveId: 'T-1', hp2030Target: 8, hp2030Year: 2030,
    hp2030Description: 'Reduce the test rate to 8%.', benchmarkType: 'hp2030', benchmarkDirection: 'decrease',
  };
  const withRatio = (ratio: number, dir: 'increase' | 'decrease' | undefined): BPRSIndicator => ({ ...base, benchmarkDirection: dir, pair: { black: 10, white: 10 / ratio, ratio, withheld: false } });
  test('lower is better and Black higher -> disparity affecting Black residents', () => {
    expect(problemStatement(withRatio(2.9, 'decrease'), 'Nebraska', 'Black', 'White')).toMatch(/a substantial racial disparity affecting Black residents/);
  });
  test('higher is better and Black lower -> disparity (homeownership-type)', () => {
    expect(problemStatement(withRatio(0.45, 'increase'), 'Nebraska', 'Black', 'White')).toMatch(/racial disparity affecting Black residents/);
  });
  test('lower is better and Black LOWER -> no disparity claim against Black residents', () => {
    const s = problemStatement(withRatio(0.5, 'decrease'), 'Nebraska', 'Black', 'White');
    expect(s).not.toMatch(/racial disparity affecting/);
    expect(s).toMatch(/fare better than White residents/);
  });
  test('ratio within 5% of parity -> "about the same", never "a modest disparity"', () => {
    const s = problemStatement(withRatio(1.0, 'decrease'), 'Nebraska', 'Black', 'White');
    expect(s).not.toMatch(/racial disparity affecting/);
    expect(s).toMatch(/about the same/);
  });
  test('direction unknown -> no judgment', () => {
    const s = problemStatement(withRatio(2.9, undefined), 'Nebraska', 'Black', 'White');
    expect(s).not.toMatch(/racial disparity affecting/);
    expect(s).toMatch(/does not classify whether a higher or lower value is better/);
  });
  test('ratioVerdict', () => {
    expect(ratioVerdict(1.04, 'decrease')).toBe('about_equal');
    expect(ratioVerdict(1.06, 'decrease')).toBe('group_worse');
    expect(ratioVerdict(0.9, 'decrease')).toBe('group_better');
    expect(ratioVerdict(0.9, 'increase')).toBe('group_worse');
    expect(ratioVerdict(Number.NaN, 'increase')).toBe('unknown');
    expect(ratioVerdict(0, 'increase')).toBe('unknown');
  });
});

describe('CNA: benchmark wording (was: every benchmark printed as "HP2030 Target ... by 2030")', () => {
  const ind = (over: Partial<BPRSIndicator>) => ({ benchmarkType: 'hp2030', hp2030ObjectiveId: 'SDOH-01', hp2030Year: 2030, hp2030Target: 8, ...over });
  test('a direct HP2030 objective keeps its year', () => {
    expect(benchmarkLine(ind({}), '8.0%')).toBe('HP2030 target (SDOH-01): 8.0% by 2030');
  });
  test('a parity benchmark or national comparison is never called an HP2030 target and has no year', () => {
    const l = benchmarkLine(ind({ benchmarkType: 'parity', hp2030ObjectiveId: 'PARITY-MHI', hp2030Year: null, hp2030Target: 78072 }), '$78,072');
    expect(l).toBe('Benchmark (not an HP2030 objective) (PARITY-MHI): $78,072');
    expect(l).not.toMatch(/HP2030 target|by null|by 20/);
  });
  test('an indicator with no target prints no target at all', () => {
    expect(benchmarkLine(ind({ hp2030Target: null, hp2030Year: null, benchmarkType: 'none' }), 'n/a')).toBe('No numeric target is published for this indicator');
  });
});

describe('CNA on the real data: all 20 indicators produce text with no NaN / undefined / null / sentinel, and the right labels', () => {
  const home = read('home_stats.json') as HomeStats;
  const hp = read('hp2030_benchmarks.json') as CNAPageProps['hp2030'];
  const supp = read('cna_hp2030_statewide_supplement.json') as StatewideSupplements;
  const domains = read('domains_meta.json') as CNAPageProps['domainsMeta'];
  const list = buildIndicatorList(hp, home, domains, supp, registry, false);
  test('20 indicators', () => {
    expect(list.length).toBe(20);
    expect(new Set(list.map((i) => i.id)).size).toBe(20);
  });
  for (const geo of ['Nebraska', 'Douglas County', 'Omaha', 'Lincoln', 'Hall County', 'Alvo']) {
    test(`problem statements for ${geo} are clean, scoped to the state, and never call a non-HP2030 benchmark an HP2030 objective`, () => {
      for (const ind of list) {
        const s = problemStatement(ind, geo, 'Black', 'White');
        expect(s).not.toMatch(FORBIDDEN);
        if (geo !== 'Nebraska') expect(s).toMatch(/Nebraska statewide figures, not a/);
        if (ind.benchmarkType !== 'hp2030') expect(s).not.toMatch(/HP2030 objective /);
        // a ratio the registry or guards withheld is never quoted
        if (ind.pair && typeof ind.pair.ratio !== 'number') expect(s).not.toMatch(/\d\.\d\d×/);
      }
    });
  }
  test('only the three real HP2030 objectives are typed hp2030; targets in the list are the corrected ones', () => {
    const hp2030 = list.filter((i) => i.benchmarkType === 'hp2030').map((i) => i.hp2030ObjectiveId).sort();
    expect(hp2030).toEqual(['AH-08', 'AHS-01', 'SDOH-01']);
    expect(list.find((i) => i.hp2030ObjectiveId === 'SDOH-01')!.hp2030Target).toBe(8);
    expect(list.filter((i) => i.hp2030Target == null).length).toBe(5);
  });
  test('the poverty pair is still published from home_stats and the problem statement states a worse-off verdict only when Black fares worse', () => {
    const pov = list.find((i) => i.id === 'economics.acs_ne_poverty_rate_black_vs_white_2023')!;
    expect(pov.pair!.ratio).toBeGreaterThan(2);
    expect(problemStatement(pov, 'Nebraska', 'Black', 'White')).toMatch(/racial disparity affecting Black residents/);
    // homeownership: Black rate is LOWER and higher is better -> worse
    const own = list.find((i) => i.id === 'economics.homeownership_2023')!;
    if (typeof own.pair?.ratio === 'number') expect(problemStatement(own, 'Nebraska', 'Black', 'White')).toMatch(/racial disparity affecting Black residents/);
  });
});

describe('Grant Builder: applicant-entered LMI percentage (was: parseFloat("abc") printed "NaN% (HUD CHAS, as entered by the applicant)")', () => {
  test('numbers in range pass; anything else is null', () => {
    expect(parseLmiPercent('51.2')).toBe(51.2);
    expect(parseLmiPercent(' 40% ')).toBe(40);
    expect(parseLmiPercent('0')).toBe(0);
    expect(parseLmiPercent('100')).toBe(100);
    for (const bad of ['abc', '', '  ', '101', '-5', '1e3', '12,5', 'NaN', 'Infinity', '5.5.5', null, undefined]) expect(parseLmiPercent(bad as string)).toBeNull();
  });
});

describe('Grant Builder Section F wording', () => {
  const e = (over = {}) => ({ target: 8, year: 2030, direction: 'decrease', benchmark_type: 'hp2030', objective_id: 'SDOH-01', description: 'Reduce poverty to 8.0% (HP2030 SDOH-01). National baseline 11.8% in 2018. More.', ...over });
  test('HP2030 objective vs other benchmark', () => {
    expect(benchmarkTargetText(e(), '8.0%')).toBe('HP2030 target (2030): ≤ 8.0%');
    expect(benchmarkTargetText(e({ benchmark_type: 'national_comparison', year: null, direction: 'increase' }), '65.0%')).toBe('Benchmark, not an HP2030 objective: ≥ 65.0%');
  });
  test('a description is shown by whole sentence, not cut at 90 characters inside a number', () => {
    const d = firstSentence(e().description);
    expect(d).toBe('Reduce poverty to 8.0% (HP2030 SDOH-01).');
    const real = JSON.parse(fs.readFileSync(path.join(DATA, 'hp2030_benchmarks.json'), 'utf8')) as Record<string, { description: string }>;
    for (const [k, v] of Object.entries(real)) if (k !== '_meta') expect(firstSentence(v.description)).toMatch(/[.!?)]$/);
  });
});

describe('Grant Builder: legacy gap ratios use one band (was < 100 / < 100 / < 20 and no lower bound)', () => {
  test('finite positive pairs inside (1/20, 20)', () => {
    expect(legacyGapRatio(24.1, 8.3)).toBeCloseTo(2.9036, 4);
    expect(legacyGapRatio(30, 70)).toBeCloseTo(0.4286, 4);
  });
  test('zero, negative, NaN, null and out-of-band ratios are dropped', () => {
    for (const [t, r] of [[0, 5], [5, 0], [-1, 5], [Number.NaN, 5], [5, Number.POSITIVE_INFINITY], [null, 5], [5, undefined], [60, 1], [0.4, 100]] as const) expect(legacyGapRatio(t as number, r as number)).toBeNull();
  });
});

describe('One ratio, one word: the CNA and the Grant Builder narrative use the same strength classifier (was: 2.5x "severe" in the CNA, "substantial" in the Grant Builder)', () => {
  test.each([1.0, 1.1, 1.29, 1.3, 1.99, 2.0, 2.5, 2.99, 3.0, 8, 0.7, 0.5, 0.4, 1 / 3, 0.2])('ratio %p', (r) => {
    const tier = classifyStrength(r, true);
    expect(tier).not.toBe('insufficient_data');
    expect(disparityStrength(r)).toBe(`a ${STRENGTH_ADJECTIVE[tier as keyof typeof STRENGTH_ADJECTIVE]}`);
  });
  test('2.5x is substantial and 3x is severe in both', () => {
    expect(disparityStrength(2.5)).toBe('a substantial');
    expect(disparityStrength(3)).toBe('a severe');
    expect(disparityStrength(1 / 2.5)).toBe('a substantial');
  });
});

describe('CNA: a typed pair that could not be verified says so wherever it is printed (was: HMDA 22.7/12.2 and HUD PIT shown with no caveat because pair cards did not render the note)', () => {
  const home = read('home_stats.json') as HomeStats;
  const hp = read('hp2030_benchmarks.json') as CNAPageProps['hp2030'];
  const supp = read('cna_hp2030_statewide_supplement.json') as StatewideSupplements;
  const domains = read('domains_meta.json') as CNAPageProps['domainsMeta'];
  const list = buildIndicatorList(hp, home, domains, supp, registry, false);
  test('every supplement-backed indicator carries its verification status; unverified pairs have a caveat in the .txt/.docx line', () => {
    const typedPairs = list.filter((i) => i.pair && i.verification);
    expect(typedPairs.map((i) => i.id).sort()).toEqual([
      'economics.acs_ne_median_home_value_black_vs_white_2023',
      'economics.hmda_ne_2023_denial_rate_black_vs_white',
      'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023',
      'education.acs_ne_less_than_hs_black_vs_white_nh_2023',
      'education.nde_ne_graduation_rate_state_2024_2025',
      'health.hud_pit_ne_black_homelessness_rate',
      'health.usda_lila_black_share',
    ]);
    for (const i of typedPairs) {
      const line = pairSummary(i.pair!, i.unit, 'Black', 'White', unverifiedCaveat(i));
      if (i.verification === 'unverified') expect(line).toMatch(/not independently verified against its source/);
      else expect(line).not.toMatch(/not independently verified/);
      expect(line).not.toMatch(FORBIDDEN);
    }
    expect(list.find((i) => i.id === 'health.hud_pit_ne_black_homelessness_rate')!.verification).toBe('unverified');
    expect(list.find((i) => i.id === 'economics.hmda_ne_2023_denial_rate_black_vs_white')!.verification).toBe('served_shard');
    expect(list.find((i) => i.id === 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023')!.verification).toBe('census_api');
  });
});

describe('CNA: the Black population share is not gated by the White reference group flags (was: gated on white_suppressed / white_moe)', () => {
  const home = read('home_stats.json') as HomeStats;
  const hp = read('hp2030_benchmarks.json') as CNAPageProps['hp2030'];
  const domains = read('domains_meta.json') as CNAPageProps['domainsMeta'];
  const key = 'social_justice.vera_ne_jail_population_black_vs_white';
  test('a suppressed or wide-MOE White flag leaves the population share and the over-representation ratio intact', () => {
    const supp = JSON.parse(JSON.stringify(read('cna_hp2030_statewide_supplement.json'))) as StatewideSupplements;
    (supp[key] as unknown as Record<string, unknown>).white_suppressed = true;
    (supp[key] as unknown as Record<string, unknown>).white_moe = 99;
    const ind = buildIndicatorList(hp, home, domains, supp, registry, false).find((i) => i.id === key)!;
    expect(ind.supplement!.blackPopulationShare).toBe((supp[key] as { blackPopulationShare: number }).blackPopulationShare);
    expect(typeof ind.supplement!.overRepresentationRatio).toBe('number');
  });
  test('the entry\'s own suppressed flag still withholds it', () => {
    const supp = JSON.parse(JSON.stringify(read('cna_hp2030_statewide_supplement.json'))) as StatewideSupplements;
    (supp[key] as unknown as Record<string, unknown>).suppressed = true;
    const ind = buildIndicatorList(hp, home, domains, supp, registry, false).find((i) => i.id === key)!;
    expect(ind.supplement!.blackPopulationShare).toBeNull();
    expect(ind.supplement!.overRepresentationRatio).toBeNull();
  });
});
