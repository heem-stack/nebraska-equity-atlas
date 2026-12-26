/**
 * topic-education (assess): the non-obvious rules of the EDFacts range pooling and the NDE absence suppression. No network.
 * __tests__/fixtures/education-assess-pooling.json holds raw EDFacts school rows (n, low, high) for 21 units (2017 math, state and county) and the staged cell the Python generator wrote for each;
 * the reference implementation below (independent TypeScript) must reproduce every staged cell.
 */
import fs from 'fs';
import path from 'path';

type Item = [number | null, number | null, number | null];
type Pooled = { N: number; low: number | null; high: number | null; nSup: number };

/** EDFacts publishes the share proficient as a whole-percent RANGE (exact above 300 students) and -3 when withheld. Bounds over ALL students with a known n:
 *  students whose range is withheld count 0 for the lower and 100 for the upper bound. Percentages are never averaged: bound = sum(n x bound) / sum(n). */
export function poolRanges(items: Item[]): Pooled {
  let nPub = 0, nSup = 0, lo = 0, hi = 0;
  for (const [n, low, high] of items) {
    if (n === null || n < 0) continue;
    if (low !== null && high !== null && low >= 0 && high >= 0) { nPub += n; lo += n * low; hi += n * high; }
    else if (n > 0) nSup += n;
  }
  const N = nPub + nSup;
  if (N === 0) return { N: 0, low: null, high: null, nSup };
  return { N, low: lo / N, high: (hi + 100 * nSup) / N, nSup };
}
export function stageCell(p: Pooled) {
  if (p.low === null || p.high === null) return null;
  const lowN = p.N < 100, wide = p.high - p.low > 20;
  const suppressed = lowN || wide;
  return { suppressed, reason: lowN ? 'low_n' : wide ? 'range_wider_than_20_points' : null, value: suppressed ? null : Math.round(((p.low + p.high) / 2) * 100) / 100, low: Math.round(p.low * 100) / 100, high: Math.round(p.high * 100) / 100 };
}
/** NDE cell rule (build_nde_absence.py mkrow): '*' masked -> suppressed; count above membership -> suppressed (source defect); membership below 100 -> low_n. */
export function ndeCell(cnt: number | '*' | null, mem: number | '*' | null) {
  if (mem === null || mem === '*' || cnt === null) return { value: null, suppressed: true, reason: 'not_reported' };
  if (cnt === '*') return { value: null, suppressed: true, reason: 'source_asterisk_small_count' };
  if (cnt > mem) return { value: null, suppressed: true, reason: 'count_exceeds_membership_in_source' };
  if (mem < 100) return { value: null, suppressed: true, reason: 'low_n' };
  return { value: Math.round((100 * cnt / mem) * 10000) / 10000, suppressed: false, reason: null };
}

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'education-assess-pooling.json'), 'utf8')) as {
  cases: { level: string; geography_id: string; race: string; items: Item[]; expected: { value: number | null; range_low: number; range_high: number; denominator: number; suppressed: boolean; suppression_reason?: string | null; value_is_midpoint?: boolean } }[] };

describe('EDFacts range pooling reproduces the staged cells', () => {
  test('fixture has state and county cases, suppressed and published', () => {
    expect(FX.cases.length).toBeGreaterThanOrEqual(20);
    expect(FX.cases.some((c) => c.level === 'state')).toBe(true);
    expect(FX.cases.some((c) => c.expected.suppressed)).toBe(true);
    expect(FX.cases.some((c) => !c.expected.suppressed)).toBe(true);
  });
  test.each(FX.cases.map((c, i) => [i, `${c.level} ${c.geography_id} ${c.race}`, c] as const))('case %i: %s', (_i, _n, c) => {
    const p = poolRanges(c.items);
    const s = stageCell(p)!;
    expect(p.N).toBe(c.expected.denominator);
    expect(s.low).toBeCloseTo(c.expected.range_low, 2);
    expect(s.high).toBeCloseTo(c.expected.range_high, 2);
    expect(s.suppressed).toBe(c.expected.suppressed);
    if (c.expected.suppressed) { expect(s.reason).toBe(c.expected.suppression_reason); expect(c.expected.value).toBeNull(); }
    else expect(s.value).toBeCloseTo(c.expected.value as number, 2);
  });
});

describe('pooling rules', () => {
  test('pools counts and bounds, never averages percentages', () => {
    // school A: 1000 students at exactly 50; school B: 10 students at exactly 100. Average of percents = 75; pooled = (50000+1000)/1010 = 50.495
    const p = poolRanges([[1000, 50, 50], [10, 100, 100]]);
    expect(p.low).toBeCloseTo(50.495, 3);
    expect(p.high).toBeCloseTo(50.495, 3);
  });
  test('withheld ranges widen the bounds to 0 and 100 for those students', () => {
    const p = poolRanges([[100, 60, 69], [100, -3, -3]]);
    expect(p.N).toBe(200);
    expect(p.low).toBeCloseTo(30, 6);       // (100*60 + 0) / 200
    expect(p.high).toBeCloseTo(84.5, 6);    // (100*69 + 100*100) / 200
    expect(stageCell(p)!.suppressed).toBe(true);   // 54.5 points wide
  });
  test('a unit with fewer than 100 tested students is suppressed even when exact', () => {
    const s = stageCell(poolRanges([[60, 40, 40]]))!;
    expect(s.suppressed).toBe(true); expect(s.reason).toBe('low_n'); expect(s.value).toBeNull();
  });
  test('rows with an unknown n are skipped, a missing range with students counts as withheld', () => {
    expect(poolRanges([[null, 50, 60]]).N).toBe(0);
    expect(poolRanges([[30, null, null]]).high).toBe(100);
  });
  test('midpoint is the middle of the pooled bounds', () => {
    const s = stageCell(poolRanges([[400, 60, 69]]))!;
    expect(s.value).toBe(64.5);
  });
});

describe('NDE absence cell rules', () => {
  test.each([
    [41, 309414, false, 'ok'], ['*', 500, true, 'source_asterisk_small_count'], [1660, 1311, true, 'count_exceeds_membership_in_source'], [12, 90, true, 'low_n'], [null, 500, true, 'not_reported'],
  ] as const)('count %s of %s', (cnt, mem, suppressed, reason) => {
    const r = ndeCell(cnt as never, mem as never);
    expect(r.suppressed).toBe(suppressed);
    if (suppressed) { expect(r.value).toBeNull(); expect(r.reason).toBe(reason); } else expect(r.value).toBeCloseTo(100 * 41 / 309414, 4);
  });
});

describe('staged state files (read from disk, no network)', () => {
  const DATA = path.resolve(__dirname, '..', 'public', 'data');
  const CANON = new Set(['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);
  const FILES = ['geo_indicators_education_assess_edfacts_assessments_state_2009_2020.json', 'geo_indicators_education_assess_edfacts_acgr_state_2010_2019.json',
    'geo_indicators_education_assess_edfacts_chronic_state_2020_2022.json', 'geo_indicators_education_assess_nde_absence_state_2014_2025.json'];
  const UNITS = new Set(['percent_0_100', 'count']);
  describe.each(FILES)('%s', (f) => {
    const rows = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Record<string, any>[];
    test('shape: ids, canonical race slug, unit, domain, period, state id', () => {
      expect(rows.length).toBeGreaterThan(50);
      for (const r of rows) {
        expect(r.indicator_id).toMatch(/^nea_edu_(edfacts|nde)_/);
        expect(CANON.has(r.race_group)).toBe(true);
        expect(UNITS.has(r.unit)).toBe(true);
        expect(r.domain).toBe('education');
        expect(r.geography_id).toBe('31'); expect(r.geography_level).toBe('state');
        if (r.pooled) {   // pooled multi-year ids: period spells the window, year = fall year of its LAST collection, id says so, definition carried
          expect(r.indicator_id).toMatch(/_pooled3yr$/); expect(r.period).toMatch(/^\d{4}-\d{2} to \d{4}-\d{2}$/);
          expect(r.year).toBe(Number(String(r.period).split(' to ')[1].slice(0, 4))); expect(typeof r.pool_definition).toBe('string');
        } else {
          expect(r.indicator_id).not.toMatch(/_pooled/); expect(r.period).toMatch(/^\d{4}-\d{2}$/);
          expect(r.year).toBe(Number(String(r.period).slice(0, 4)));   // year = fall year of the school year
        }
        expect(typeof r.suppressed).toBe('boolean');
      }
    });
    test('suppressed rows carry null value and a reason, never 0; published percents are within 0-100 and carry denominators', () => {
      for (const r of rows) {
        if (r.suppressed) { expect(r.value).toBeNull(); expect(typeof r.suppression_reason).toBe('string'); }
        else { expect(typeof r.value).toBe('number'); if (r.unit === 'percent_0_100') { expect(r.value).toBeGreaterThanOrEqual(0); expect(r.value).toBeLessThanOrEqual(100); expect(r.denominator).toBeGreaterThan(0); } }
      }
    });
    test('no duplicate keys', () => {
      const k = new Set(rows.map((r) => [r.indicator_id, r.race_group, r.year].join('|')));
      expect(k.size).toBe(rows.length);
    });
  });
  test('EDFacts ranges: midpoint rows carry the bounds; value lies inside them', () => {
    const rows = JSON.parse(fs.readFileSync(path.join(DATA, FILES[0]), 'utf8')) as Record<string, any>[];
    expect(rows.some((x) => x.pooled)).toBe(true);
    for (const r of rows.filter((x) => x.unit === 'percent_0_100' && !x.suppressed)) {
      expect(r.range_low).toBeLessThanOrEqual(r.value + 1e-9); expect(r.range_high).toBeGreaterThanOrEqual(r.value - 1e-9);
      expect(r.range_high - r.range_low).toBeLessThanOrEqual(20);
      expect(r.value_is_midpoint).toBe(r.range_high - r.range_low > 1e-9);
    }
  });
  test('NDE state absence reproduces the published 2022-23 workbook totals', () => {
    const rows = JSON.parse(fs.readFileSync(path.join(DATA, FILES[3]), 'utf8')) as Record<string, any>[];
    const all = rows.find((r) => r.indicator_id === 'nea_edu_nde_absent_gt20_days_pct' && r.race_group === 'all' && r.year === 2022)!;
    expect(all.numerator).toBe(45730); expect(all.denominator).toBe(309414);
    const black = rows.find((r) => r.indicator_id === 'nea_edu_nde_absent_gt20_days_pct' && r.race_group === 'black' && r.year === 2022)!;
    expect(black.numerator).toBe(6712); expect(black.denominator).toBe(20366);
  });
});
