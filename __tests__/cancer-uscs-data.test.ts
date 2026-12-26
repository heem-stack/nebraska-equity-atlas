/**
 * Cancer topic (CDC USCS + PLACES) staged-data tests. Reads only the staged files under public/data and the provenance manifests:
 * no network. Regression guard for the rules in scripts/data-pull/cancer/*.py: source-suppressed cells (codes 541/542, value -1/-3) are never
 * published as numbers, rates carry counts and 95% limits, counts are exact integers, derived late-stage shares equal their counts,
 * race codes are canonical, and anchor values re-verified against the live API on 2026-12-23 stay put.
 */
import fs from 'fs';
import path from 'path';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const MAN = path.resolve(__dirname, '..', 'scripts', 'data-pull', 'manifests');
const read = (f: string, dir = DATA) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''));

type Row = {
  indicator_id: string; indicator: string; geography_id: string; geography_level: string; race_group: string; year: number | string; value: number | null;
  unit: string; suppressed: boolean; suppression_reason?: string; suppression_flag?: number; numerator?: number; denominator?: number; ci_low?: number; ci_high?: number;
  source: string; sex?: string; race_note?: string;
};
const PUB = ['geo_indicators_cancer_uscs_incidence.json', 'geo_indicators_cancer_uscs_mortality.json', 'geo_indicators_cancer_uscs_stage.json'];
const SUP = ['geo_indicators_cancer_uscs_incidence_suppressed.json', 'geo_indicators_cancer_uscs_mortality_suppressed.json', 'geo_indicators_cancer_uscs_stage_suppressed.json'];
const published: Row[] = PUB.flatMap((f) => read(f));
const suppressed: Row[] = SUP.flatMap((f) => read(f));
const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi']);
const NE_COUNTY = /^31(00[1-9]|0[1-9]\d|1[0-7]\d|18[0-5])$/;

describe('USCS cancer staged rows: suppression and numbers', () => {
  test('published rows: finite non-negative value, flag 540, not suppressed', () => {
    for (const r of published) {
      expect(r.suppressed).toBe(false);
      expect(r.suppression_flag).toBe(540);
      expect(typeof r.value).toBe('number');
      expect(Number.isFinite(r.value as number)).toBe(true);
      expect(r.value as number).toBeGreaterThanOrEqual(0); // the source's -1 / -3 sentinels must never leak
    }
  });
  test('suppressed rows: value null, reason, source code above 540', () => {
    expect(suppressed.length).toBeGreaterThan(50000);
    for (const r of suppressed) {
      expect(r.suppressed).toBe(true);
      expect(r.value).toBeNull();
      expect(r.suppression_reason).toMatch(/low_n|count_withheld_small_n/);
      expect(r.suppression_flag).toBeGreaterThan(540);
    }
  });
  test('no duplicate (indicator, geography, year, race) key across all files', () => {
    const seen = new Set<string>();
    for (const r of [...published, ...suppressed]) {
      const k = [r.indicator_id, r.geography_id, r.year, r.race_group].join('|');
      expect(seen.has(k)).toBe(false);
      seen.add(k);
    }
  });
  test('geography ids: state is 31, counties are Nebraska FIPS; race codes canonical; never summed groups', () => {
    for (const r of [...published, ...suppressed]) {
      if (r.geography_level === 'state') expect(r.geography_id).toBe('31');
      else { expect(r.geography_level).toBe('county'); expect(r.geography_id).toMatch(NE_COUNTY); }
      expect(CANON.has(r.race_group)).toBe(true);
    }
  });
  test('rates carry counts and 95% limits that bracket the rate; numerator <= denominator', () => {
    const rates = published.filter((r) => r.unit === 'rate_per_100k');
    expect(rates.length).toBeGreaterThan(6000); // state years before 2010 are not staged
    for (const r of rates) {
      expect(r.numerator).toBeGreaterThanOrEqual(16); // USCS suppresses below 16 cases
      expect(r.denominator as number).toBeGreaterThanOrEqual(r.numerator as number);
      expect(r.ci_low as number).toBeLessThanOrEqual(r.value as number);
      expect(r.ci_high as number).toBeGreaterThanOrEqual(r.value as number);
      expect(r.value as number).toBeLessThan(3000); // source values: small-population AI/AN county rates reach ~1,750 (CI 1,261-2,352); anything above 3,000 is a unit/scale error
    }
  });
  test('moe is the half-width of the 95% interval so shard builds that carry only moe/num/den can classify reliability', () => {
    const rates = published.filter((r) => r.unit === 'rate_per_100k') as (Row & { moe?: number })[];
    for (const r of rates) expect(r.moe).toBeCloseTo(((r.ci_high as number) - (r.ci_low as number)) / 2, 2);
  });
  test('counts are integers >= 16', () => {
    for (const r of published.filter((x) => x.unit === 'count')) {
      expect(Number.isInteger(r.value)).toBe(true);
      expect(r.value as number).toBeGreaterThanOrEqual(16);
    }
  });
  test('Asian is flagged as Asian+Pacific Islander combined for all incidence and for mortality before 2018 only', () => {
    const inc = published.filter((r) => r.indicator_id.startsWith('cancer.incidence') && r.race_group === 'asian');
    expect(inc.length).toBeGreaterThan(0);
    expect(inc.every((r) => /Pacific Islander combined/.test(r.race_note ?? ''))).toBe(true);
    const mort = published.filter((r) => r.indicator_id.startsWith('cancer.mortality') && r.race_group === 'asian');
    const early = mort.filter((r) => typeof r.year === 'number' && r.year < 2018);
    expect(early.length).toBeGreaterThan(0); // 2010-2017 state series from the combined group (RaceID 13)
    expect(early.every((r) => r.geography_level === 'state' && (r.year as number) >= 2010 && /Pacific Islander combined/.test(r.race_note ?? ''))).toBe(true);
    expect(mort.filter((r) => !early.includes(r)).every((r) => r.race_note === undefined)).toBe(true);
  });
  test('no staged state annual row before 2010 (published or suppressed)', () => {
    for (const r of [...published, ...suppressed]) {
      if (r.indicator_id.startsWith('cancer.') && typeof r.year === 'number') expect(r.year).toBeGreaterThanOrEqual(2010);
    }
  });
});

describe('USCS anchors verified against the live API (2026-12-23)', () => {
  const find = (id: string, geo: string, year: string | number, race: string) =>
    published.find((r) => r.indicator_id === id && r.geography_id === geo && String(r.year) === String(year) && r.race_group === race);
  test('Nebraska all cancers, all races, both sexes: 2023 = 446.5 per 100,000 (437.9-455.3, 10,689 cases); 2019-2023 pool = 446.5 (442.6-450.5, 52,263 cases)', () => {
    expect(find('cancer.incidence_rate.all_sites', '31', 2023, 'all')).toMatchObject({ value: 446.5, ci_low: 437.9, ci_high: 455.3, numerator: 10689 });
    expect(find('cancer.incidence_rate_5yr.all_sites', '31', '2019-2023', 'all')).toMatchObject({ value: 446.5, ci_low: 442.6, ci_high: 450.5, numerator: 52263 });
    expect(find('cancer.incidence_count_5yr.all_sites', '31', '2019-2023', 'all')?.value).toBe(52263);
  });
  test('sex-specific sites carry only their own sex under the base id (no _female / _male suffix)', () => {
    const ids = new Set(published.map((r) => r.indicator_id));
    expect(ids.has('cancer.incidence_rate_5yr.female_breast')).toBe(true);
    expect(ids.has('cancer.incidence_rate_5yr.prostate')).toBe(true);
    for (const id of ids) expect(id).not.toMatch(/(female_breast|cervix|ovary|uterine_corpus|prostate|testis)(_[a-z0-9_]+)?_(fe)?male$/);
  });
  test('Nebraska Black all cancers 2019-2023: 471.6 per 100,000 from 1,924 cases', () => {
    const r = find('cancer.incidence_rate_5yr.all_sites', '31', '2019-2023', 'black');
    expect(r).toMatchObject({ value: 471.6, numerator: 1924, ci_low: 449.7, ci_high: 494.3 });
  });
  test('state all-sites cancer deaths 2010 and 2017 equal the NCHS counts already in the atlas (3,438 and 3,502)', () => {
    expect(find('cancer.mortality_rate.all_sites', '31', 2010, 'all')?.numerator).toBe(3438);
    expect(find('cancer.mortality_rate.all_sites', '31', 2017, 'all')?.numerator).toBe(3502);
  });
});

describe('stage at diagnosis', () => {
  const stage = read('geo_indicators_cancer_uscs_stage.json') as Row[];
  test('state level only, period 2019-2023 as titled by the source chart', () => {
    for (const r of stage) {
      expect(r.geography_level).toBe('state');
      expect(r.year).toBe('2019-2023');
      expect((r as unknown as { year_basis: string }).year_basis).toBe('source_chart_title');
    }
  });
  test('every published share equals 100 x numerator / denominator (to the published decimal)', () => {
    let n = 0;
    for (const r of stage) {
      if (r.numerator === undefined || !r.denominator) continue;
      n++;
      expect(Math.abs((r.value as number) - (100 * r.numerator) / r.denominator)).toBeLessThanOrEqual(0.051);
      expect(r.value as number).toBeLessThanOrEqual(100);
    }
    expect(n).toBeGreaterThan(300);
  });
  test('precision counts: every published share carries its numerator; the denominator is missing only where the source withholds a sibling stage count; stage metadata lists exactly the published ids with precision_basis counts', () => {
    const noDen = stage.filter((r) => r.denominator === undefined || r.denominator === null);
    for (const r of stage) expect(typeof r.numerator).toBe('number');
    for (const r of noDen) expect(r.suppressed).toBe(false);
    expect(noDen.length).toBeLessThanOrEqual(66); // 66 of 454 rows on 2026-12-24 (40 series); a rise means a new gap
    const smd = read('cancer_stage_indicator_metadata.json', MAN) as Record<string, { precision_basis?: string }>;
    expect(new Set(Object.keys(smd))).toEqual(new Set(stage.map((r) => r.indicator_id)));
    for (const m of Object.values(smd)) expect(m.precision_basis).toBe('counts');
  });
  test('female breast Nebraska: staged shares match the verified live payload (localized 68.7, regional 26.0, distant 5.3)', () => {
    const g = (id: string) => stage.find((r) => r.indicator_id === id && r.race_group === 'all');
    expect(g('cancer.stage_localized_pct.female_breast')?.value).toBe(68.7);
    expect(g('cancer.stage_regional_pct.female_breast')?.value).toBe(26);
    expect(g('cancer.stage_distant_pct.female_breast')?.value).toBe(5.3);
    expect(g('cancer.late_stage_pct.female_breast')?.value).toBe(Math.round(((1882 + 385) / (4976 + 1882 + 385)) * 1000) / 10);
  });
});

describe('metadata and manifests', () => {
  const md = { ...read('cancer_indicator_metadata.json', MAN), ...read('cancer_stage_indicator_metadata.json', MAN), ...read('cancer_places_indicator_metadata.json', MAN) };
  test('every published USCS indicator id has metadata with label, unit, direction, race basis (ids with only suppressed rows carry none)', () => {
    const ids = new Set(published.map((r) => r.indicator_id));
    expect(ids.size).toBeGreaterThan(350);
    for (const id of ids) {
      expect(md[id]).toBeDefined();
      expect(md[id].label.length).toBeGreaterThan(10);
      expect(['lower_better', 'higher_better', 'neutral']).toContain(md[id].direction);
      expect(md[id].race_basis).toBeDefined();
    }
  });
  test('counts are never comparable across races and never lower/higher better', () => {
    for (const [id, m] of Object.entries(md) as [string, { unit: string; comparableAcrossRaces: boolean; direction: string }][]) {
      if (id.includes('_count_')) { expect(m.unit).toBe('count'); expect(m.comparableAcrossRaces).toBe(false); expect(m.direction).toBe('neutral'); }
    }
  });
  test('labels are readable in full: no year in the label, pooled series say so', () => {
    for (const [id, m] of Object.entries(md) as [string, { label: string }][]) {
      expect(m.label).not.toMatch(/\b(19|20)\d{2}\b/);
      if (id.includes('_5yr.')) expect(m.label).toMatch(/5-year/);
    }
  });
});

describe('PLACES cancer extension (data years 2018-2021)', () => {
  for (const level of ['county', 'place', 'tract', 'zcta']) {
    test(`${level}: values 0-100 with 95% limits around them, race all, only 2018-2021`, () => {
      const rows = read(`geo_indicators_cancer_places_${level}_2018_2021.json`) as (Row & { moe?: number })[];
      expect(rows.length).toBeGreaterThan(900);
      for (const r of rows) {
        expect(r.race_group).toBe('all');
        expect(Number(r.year)).toBeGreaterThanOrEqual(2018);
        expect(Number(r.year)).toBeLessThanOrEqual(2021);
        if (!r.suppressed) {
          expect(r.value as number).toBeGreaterThanOrEqual(0);
          expect(r.value as number).toBeLessThanOrEqual(100);
          if (r.ci_low !== undefined) { expect(r.ci_low).toBeLessThanOrEqual(r.value as number); expect(r.ci_high as number).toBeGreaterThanOrEqual(r.value as number); }
        } else expect(r.value).toBeNull();
      }
    });
  }
  test('cervical screening exists only for data years 2018 and 2020', () => {
    const rows = read('geo_indicators_cancer_places_county_2018_2021.json') as Row[];
    const yrs = new Set(rows.filter((r) => r.indicator_id === 'places_cervical_crude_pct').map((r) => Number(r.year)));
    expect([...yrs].sort()).toEqual([2018, 2020]);
  });
});

describe('2010 floor back-fill (BRFSS 2010 and 500 Cities)', () => {
  const brfss = read('geo_indicators_cancer_brfss_2010.json') as (Row & { moe?: number })[];
  test('BRFSS 2010: state rows, year 2010, n = Yes + No responses, numerator <= n, suppressed below n=100', () => {
    expect(brfss.length).toBe(36);
    for (const r of brfss) {
      expect(r.year).toBe(2010);
      expect(r.geography_id).toBe('31');
      expect(r.denominator as number).toBeGreaterThan(0);
      if (r.suppressed) { expect(r.value).toBeNull(); if (r.suppression_reason === 'low_n') expect(r.denominator as number).toBeLessThan(100); else expect(r.suppression_reason).toBe('api_no_estimate'); }
      else { expect(r.denominator as number).toBeGreaterThanOrEqual(100); expect(r.numerator as number).toBeLessThanOrEqual(r.denominator as number); expect(r.value as number).toBeGreaterThan(0); expect(r.value as number).toBeLessThanOrEqual(100); }
    }
  });
  test('BRFSS 2010 overall mammography 40+ = 71.5% from n = 8,395 (verified live)', () => {
    const r = brfss.find((x) => x.indicator_id === 'brfss_q.rfmam2y' && x.race_group === 'all');
    expect(r).toMatchObject({ value: 71.5, numerator: 5712, denominator: 8395 });
  });
  const cities = read('geo_indicators_cancer_500cities_place_2014_2017.json') as (Row & { ci_not_published?: boolean })[];
  test('500 Cities: only Omaha and Lincoln, years 2014-2017, intervals only when the source gives a real one', () => {
    expect(new Set(cities.map((r) => r.geography_id))).toEqual(new Set(['City:Omaha', 'City:Lincoln']));
    for (const r of cities) {
      expect(r.year as number).toBeGreaterThanOrEqual(2014); expect(r.year as number).toBeLessThanOrEqual(2017);
      if (r.ci_low !== undefined) expect(r.ci_high as number).toBeGreaterThan(r.ci_low as number);
      else expect(r.ci_not_published).toBe(true);
    }
  });
});
