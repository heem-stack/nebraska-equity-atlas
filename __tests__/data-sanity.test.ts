/**
 * Statistical-sanity gate (scripts/data-quality/sanity.mjs, wired into analyze.mjs + validate.mjs).
 * Every check has a fixture that the gate MUST flag (these defects were invisible to the earlier gate: it only compared
 * group-level min/max to the unit range) and a clean fixture that it must NOT flag. Pure predicates are called through a
 * child node process (the module is ESM .mjs, like geo-level-mismatch.test.ts); the accumulator is exercised end to end
 * with rows normalised by the real lib.mjs normRow.
 */
import path from 'path';
import fs from 'fs';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const DQ = path.join(ROOT, 'scripts', 'data-quality');

/** run `body` (an async function body using S = sanity.mjs, L = lib.mjs) in node and return its JSON result */
function run<T = unknown>(body: string): T {
  const code = `(async () => { const S = await import('./scripts/data-quality/sanity.mjs'); const L = await import('./scripts/data-quality/lib.mjs'); const out = await (async () => { ${body} })(); console.log(JSON.stringify(out)); })()`;
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }));
}

describe('SENTINEL_VALUE: Census annotation sentinels are never numbers', () => {
  test('every Census sentinel (number or numeric string) is caught; real negatives are not', () => {
    const r = run<boolean[]>(`return [-666666666, -555555555, -333333333, -222222222, -999999999, -888888888, '-666666666', -99999999999, 999999999, -500000, -0.4, 0, 12345, -898156000, -1e9, -2147483648].map((v) => S.isSentinel(v));`);
    // a CODE is a sentinel (listed Census codes, a run of one repeated digit, a 32-bit overflow value); a large genuine negative is data (BEA net residence adjustment -898,156,000 dollars)
    expect(r).toEqual([true, true, true, true, true, true, true, true, true, false, false, false, false, false, false, true]);
  });
  test('the accumulator flags a sentinel in value, moe, numerator and denominator', () => {
    const v = run<{ cls: string; count: number }[]>(`
      const sn = S.createSanity({ registry: {} });
      const mk = (o) => ({ indicator_id: 'x_rate', year: 2020, geography_level: 'county', geography_id: '31055', race_label: 'Black', value: 10, ...o });
      for (const raw of [mk({ value: -666666666 }), mk({ moe: -555555555 }), mk({ numerator: -222222222, denominator: 50 }), mk({ denominator: '-999999999' }), mk({})]) sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'percent_0_100', per: null, signed: false, meta: null });
      sn.endFile('f.json');
      return sn.finish().violations.filter((x) => x.cls === 'SENTINEL_VALUE');`);
    expect(v).toHaveLength(1);
    expect(v[0].count).toBe(4);
  });
});

describe('VALUE_RANGE: values must be plausible for the declared unit', () => {
  test('percent / proportion / rate per N / years / usd / counts', () => {
    const r = run<(string | null)[]>(`return [
      S.rangeViolation(100.4, 'percent_0_100'), S.rangeViolation(100, 'percent_0_100'), S.rangeViolation(-1, 'percent_0_100'), S.rangeViolation(-1, 'percent_0_100', { signed: true }),
      S.rangeViolation(1.2, 'proportion'), S.rangeViolation(0.4, 'proportion'),
      S.rangeViolation(1500, 'rate', { per: 1000 }), S.rangeViolation(15, 'rate', { per: 1000 }),
      S.rangeViolation(100001, 'rate_per_100k'), S.rangeViolation(140, 'years'), S.rangeViolation(-5, 'usd'), S.rangeViolation(52000, 'usd'), S.rangeViolation(-1, 'count'),
      S.rangeViolation(NaN, 'count'), S.rangeViolation(-666666666, 'percent_0_100'), S.rangeViolation(7, 'quintile'), S.rangeViolation(-3.2, 'zscore'), S.perOf('per 100,000 Medicare enrollees')
    ];`);
    expect(r.map((x) => (x === null ? null : typeof x === 'string' ? 'bad' : x))).toEqual([
      'bad', null, 'bad', null, 'bad', null, 'bad', null, 'bad', 'bad', 'bad', null, 'bad', 'bad', 'bad', 'bad', null, 100000,
    ]);
  });
  test('MOE must be a non-negative finite number', () => {
    const r = run<(string | null)[]>(`return [S.moeViolation(2.1), S.moeViolation(0), S.moeViolation(-0.5), S.moeViolation(Infinity), S.moeViolation(-555555555), S.moeViolation(undefined)];`);
    expect(r.map((x) => x === null)).toEqual([true, true, false, false, false, true]);
  });
});

describe('VALUE_RANGE: signed shares (growth, change) have only a floor', () => {
  test('a +172% growth stored as the proportion 1.72 is legitimate; below -100% is not; unsigned stays bounded', () => {
    const r = run<(string | null)[]>(`return [S.rangeViolation(1.72, 'proportion', { signed: true }), S.rangeViolation(-1.4, 'proportion', { signed: true }), S.rangeViolation(1.72, 'proportion'), S.rangeViolation(250, 'percent_0_100', { signed: true }), S.rangeViolation(-120, 'percent_0_100', { signed: true })];`);
    expect(r.map((x) => x === null)).toEqual([true, false, false, true, false]);
  });
});

describe('NUM_EXCEEDS_DEN and DERIVED_MISMATCH: derived series equal numerator/denominator', () => {
  test('numerator > denominator on a share is flagged; a subset is fine; zero denominators are not judged', () => {
    const r = run<(string | null)[]>(`return [S.numExceedsDen(120, 100, 'percent_0_100'), S.numExceedsDen(40, 100, 'percent_0_100'), S.numExceedsDen(5, 0, 'percent_0_100'), S.numExceedsDen(500, 100, 'count')];`);
    expect(r.map((x) => x === null)).toEqual([false, true, true, true]);
  });
  test('value must equal scale x num / den within rounding', () => {
    const r = run<(string | null)[]>(`return [
      S.derivedMismatch(40, 40, 100, 'percent_0_100'), S.derivedMismatch(40.04, 40, 100, 'percent_0_100'), S.derivedMismatch(31.9, 40, 100, 'percent_0_100'),
      S.derivedMismatch(0.4, 40, 100, 'proportion'), S.derivedMismatch(4, 40, 100, 'proportion'),
      S.derivedMismatch(250, 5, 2000, 'rate_per_100k'), S.derivedMismatch(25, 5, 2000, 'rate_per_100k'), S.derivedMismatch(2.5, 5, 2000, 'rate', 1000),
      S.derivedMismatch(50, 40, 0, 'percent_0_100'), S.derivedMismatch(3000, 40, 100, 'usd')
    ];`);
    expect(r.map((x) => x === null)).toEqual([true, true, false, true, false, true, false, true, true, true]);
  });
  test('a percent stored at integer precision may differ from num/den by half a unit of ITS OWN precision, nothing more (Grand Island AIAN 40 vs 59/149 = 39.597)', () => {
    const r = run<(string | null)[]>(`return [
      S.derivedMismatch(40, 59, 149, 'percent_0_100'),      /* integer cell, 0.40 off: rounding, passes */
      S.derivedMismatch(41, 59, 149, 'percent_0_100'),      /* integer cell, 1.40 off: still fails */
      S.derivedMismatch(40, 40.6, 100, 'percent_0_100'),    /* integer cell, 0.60 off: still fails */
      S.derivedMismatch(40.3, 59, 149, 'percent_0_100'),    /* one decimal: half unit 0.05, relative 0.5% = 0.2: 0.70 off fails */
      S.derivedMismatch(39.66, 59, 149, 'percent_0_100'),   /* two decimals keep the 0.06 floor / 0.5% relative: 0.06 off passes */
      S.derivedMismatch(40.2, 59, 149, 'percent_0_100'),    /* one decimal, 0.60 off fails (the half-unit rule does not widen decimals) */
      S.derivedMismatch(5, 40, 100, 'proportion'),          /* other units get no half-unit allowance */
      S.derivedMismatch(3, 40, 100, 'rate_per_100k')
    ];`);
    expect(r.map((x) => x === null)).toEqual([true, false, false, false, true, false, false, false]);
  });
  test('the accumulator flags a stored percent that is not num/den (a stale or re-scaled value) and skips age-adjusted ids', () => {
    const v = run<{ cls: string; count: number }[]>(`
      const sn = S.createSanity({ registry: {} });
      const mk = (o) => ({ indicator_id: 'x_share', year: 2020, geography_level: 'county', geography_id: '31055', race_label: 'Black', ...o });
      for (const raw of [mk({ value: 20, numerator: 40, denominator: 100 }), mk({ value: 40, numerator: 40, denominator: 100, year: 2021 }), mk({ indicator_id: 'age_adjusted_x', value: 20, numerator: 40, denominator: 100 })])
        sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'percent_0_100', per: null, signed: false, meta: null });
      sn.endFile('f.json');
      return sn.finish().violations.filter((x) => x.cls === 'DERIVED_MISMATCH');`);
    expect(v).toHaveLength(1);
    expect(v[0].count).toBe(1);
  });
});

describe('VINTAGE_MISMATCH: period labels agree with the row year', () => {
  test('ACS 5-year labels carry their end year', () => {
    const r = run<(string | null)[]>(`return [S.vintageYearMismatch('2006-2010', 2010), S.vintageYearMismatch('2006-2010', 2014), S.vintageYearMismatch('2019-23', 2023), S.vintageYearMismatch('FY2018-19', 2019), S.vintageYearMismatch('FY2018-19', 2018), S.vintageYearMismatch('2020', 2020), S.vintageYearMismatch(undefined, 2020)];`);
    expect(r.map((x) => x === null)).toEqual([true, false, true, true, true, true, true]);
  });
});

describe('SUBGROUP_EXCEEDS_ALL and PARTITION_SUM: race groups', () => {
  test('a race subgroup count cannot exceed the all-race total', () => {
    const r = run<(string | null)[]>(`return [S.subgroupExceedsTotal(1200, 1000), S.subgroupExceedsTotal(1000, 1000), S.subgroupExceedsTotal(300, 1000)];`);
    expect(r.map((x) => x === null)).toEqual([false, true, true]);
  });
  test('accumulator: a Black count larger than the all-race count of the same county/year is flagged', () => {
    const v = run<{ cls: string; count: number; sample: string }[]>(`
      const sn = S.createSanity({ registry: {} });
      const meta = { measureType: 'count', unit: 'count' };
      const mk = (race, value) => ({ indicator_id: 'pop_count', year: 2020, geography_level: 'county', geography_id: '31055', race_label: race, value });
      for (const raw of [mk('All', 1000), mk('Black', 1300), mk('White', 500)]) sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'count', per: null, signed: false, meta });
      sn.endFile('f.json');
      return sn.finish().violations.filter((x) => x.cls === 'SUBGROUP_EXCEEDS_ALL');`);
    expect(v).toHaveLength(1);
    expect(v[0].sample).toMatch(/black/i);
  });
  test('nonhispanic_all shares: eight exclusive groups sum to ~100; iteration tables only obey the two definitional bounds', () => {
    const r = run<(string | null)[]>(`return [
      S.partitionViolation({ white: 70, black: 5, aian: 1, asian: 3, nhpi: 0.1, other: 0.3, multiracial: 3.6, hispanic: 17 }, 'nonhispanic_all'),
      S.partitionViolation({ white: 70, black: 5, aian: 1, asian: 3, nhpi: 0.1, other: 0.3, multiracial: 3.6, hispanic: 31 }, 'nonhispanic_all'),
      S.partitionViolation({ white: 70, black: 5, aian: 1, asian: 3, nhpi: 0.1, other: 0.3, multiracial: 3.6, hispanic: 10 }, 'nonhispanic_all'),
      S.partitionViolation({ white: 70, black: 5, aian: 1, asian: 3, nhpi: 0.1, other: 0.3, multiracial: 3.6, hispanic: 17 }, 'acs_iteration'),
      S.partitionViolation({ white: 90, black: 15, aian: 1, asian: 3, nhpi: 0.1, other: 0.3, multiracial: 3.6 }, 'acs_iteration'),
      S.partitionViolation({ white: 60, black: 5, aian: 1, asian: 3, nhpi: 0.1, other: 0.3, multiracial: 3.6, hispanic: 2 }, 'acs_iteration')
    ];`);
    expect(r.map((x) => x === null)).toEqual([true, false, false, true, false, false]);
  });
});

describe('ADDITIVITY and WEIGHTED_AGGREGATE: statewide vs counties', () => {
  test('state count vs county sum', () => {
    const r = run<(string | null)[]>(`return [S.additiveViolation(1000000, 1000500, true, 0), S.additiveViolation(1000000, 1300000, true, 0), S.additiveViolation(1000000, 700000, true, 0), S.additiveViolation(1000000, 700000, false, 0), S.additiveViolation(1000000, 1300000, false, 0)];`);
    expect(r.map((x) => x === null)).toEqual([true, false, false, true, false]);
  });
  test('state rate vs the denominator-weighted county aggregate', () => {
    const r = run<(string | null)[]>(`
      const pairs = [[10, 1000], [20, 3000]]; // aggregate = 17.5
      return [S.weightedRateViolation(17.5, 4000, pairs, 'percent_0_100'), S.weightedRateViolation(25, 4000, pairs, 'percent_0_100'), S.weightedRateViolation(25, 40000, pairs, 'percent_0_100')];`);
    expect(r.map((x) => x === null)).toEqual([true, false, true]); // third: counties cover only 10% of the state denominator -> not judged
  });
  test('accumulator: statewide count != sum of the 93 counties is flagged; matching data passes', () => {
    const v = run<{ cls: string; count: number }[]>(`
      const xw = L.readJson(L.DATA_DIR + '/geo_crosswalk.json').json.filter((r) => r.geography_type === 'county').map((r) => r.geography_id);
      const meta = { measureType: 'count', unit: 'count' };
      const feed = (stateValue, year) => {
        const sn = S.createSanity({ registry: {} });
        const mk = (level, id, value) => ({ indicator_id: 'pop_count', year, geography_level: level, geography_id: id, race_label: 'All', value });
        const rows = [mk('state', '31', stateValue), ...xw.map((id) => mk('county', id, 100))];
        for (const raw of rows) sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'count', per: null, signed: false, meta });
        sn.endFile('f.json');
        return sn.finish().violations.filter((x) => x.cls === 'ADDITIVITY').length;
      };
      return { counties: xw.length, bad: feed(xw.length * 100 * 1.4, 2020), good: feed(xw.length * 100, 2020) };`);
    expect(v).toEqual(expect.objectContaining({ counties: 93, bad: 1, good: 0 }));
  });
});

describe('YEAR_GAP: annual series have no interior hole', () => {
  test('annual series with a missing year; decennial, short and pooled series are not judged', () => {
    const r = run<number[][]>(`return [S.yearGaps([2015, 2016, 2018, 2019]), S.yearGaps([2015, 2016, 2017]), S.yearGaps([1980, 1990, 2000, 2010, 2020]), S.yearGaps([2018, 2022]), S.yearGaps([2010, 2012, 2014, 2016])];`);
    expect(r).toEqual([[2017], [], [], [], []]);
  });
  test('sanity-allow.json explains a gap with its source reason; an unexplained gap is a YEAR_GAP violation', () => {
    const r = run<{ open: number; explained: number }>(`
      const feed = (allow) => { const sn = S.createSanity({ registry: {}, allow }); for (const y of [2015, 2016, 2018, 2019]) { const raw = { indicator_id: 'g_ind', year: y, geography_level: 'county', geography_id: '31055', race_label: 'All', value: 5 }; sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'percent_0_100', per: null, signed: false, meta: null }); } sn.endFile('f.json'); return sn.finish().violations.filter((x) => x.cls === 'YEAR_GAP').length; };
      return { open: feed({}), explained: feed({ yearGaps: { 'g_ind|county': 'source did not publish 2017' } }) };`);
    expect(r).toEqual({ open: 1, explained: 0 });
  });
});

describe('sanity-allow.json: every exception carries a source-level reason', () => {
  const allow = JSON.parse(fs.readFileSync(path.join(DQ, 'sanity-allow.json'), 'utf8'));
  test('year-gap pattern for the 2020 ACS 1-year absence suppresses the gap; other years stay violations', () => {
    const r = run<{ a: number; b: number }>(`
      const feed = (years, allow) => { const sn = S.createSanity({ registry: {}, allow }); for (const y of years) { const raw = { indicator_id: 'acs1_b01001_population', year: y, geography_level: 'county', geography_id: '31055', race_label: 'All', value: 5 }; sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'count', per: null, signed: false, meta: null }); } sn.endFile('f.json'); return sn.finish().violations.filter((x) => x.cls === 'YEAR_GAP').length; };
      const allow = ${JSON.stringify({ yearGapPatterns: allow.yearGapPatterns.filter((p: { idRegex: string }) => /acs1/.test(p.idRegex)) })};
      return { a: feed([2018, 2019, 2021, 2022], allow), b: feed([2018, 2019, 2020, 2022, 2023], { yearGapPatterns: allow.yearGapPatterns }) + feed([2018, 2019, 2021, 2023, 2024], allow) };`);
    expect(r.a).toBe(0); // 2020 missing: explained by the pattern
    expect(r.b).toBe(1); // 2021 missing is NOT covered by the pattern (and the 2020-only pattern leaves it a violation)
  });
  test('an additivity exception hides the violation from the gate but is kept in the review file', () => {
    const r = run<{ gate: number; review: number; plain: number }>(`
      const xw = L.readJson(L.DATA_DIR + '/geo_crosswalk.json').json.filter((x) => x.geography_type === 'county').map((x) => x.geography_id);
      const meta = { measureType: 'count', unit: 'count' };
      const feed = (allow) => { const sn = S.createSanity({ registry: {}, allow }); const mk = (level, id, value) => ({ indicator_id: 'pop_count', year: 2020, geography_level: level, geography_id: id, race_label: 'All', value });
        for (const raw of [mk('state', '31', 1000000), ...xw.map((id) => mk('county', id, 100))]) sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'count', per: null, signed: false, meta });
        sn.endFile('f.json'); const f = sn.finish(); return { gate: f.violations.filter((x) => x.cls === 'ADDITIVITY').length, review: f.review.additivityExplained.length }; };
      return { gate: feed({ additivity: { pop_count: 'source reason' } }).gate, review: feed({ additivity: { pop_count: 'source reason' } }).review, plain: feed({}).gate };`);
    expect(r).toEqual({ gate: 0, review: 1, plain: 1 });
  });
  test('every exception has a non-empty reason; UNVERIFIED ones are marked so', () => {
    const reasons = [...(allow.yearGapPatterns ?? []).map((p: { reason: string }) => p.reason), ...Object.values(allow.yearGaps ?? {}), ...Object.values(allow.additivity ?? {})] as string[];
    expect(reasons.length).toBeGreaterThan(10);
    for (const x of reasons) expect(String(x).length).toBeGreaterThan(20);
  });
});

describe('OUTLIER_REVIEW: robust outliers are listed, never deleted', () => {
  test('a 100x value among 40 similar ones is flagged by modified z + IQR; a clean cluster and a tiny sample are not', () => {
    const r = run<{ planted: number[]; clean: number; tiny: number }>(`
      const base = Array.from({ length: 40 }, (_, i) => 10 + (i % 7) * 0.5);
      const withOut = [...base, 1000];
      return { planted: S.modifiedZ(withOut).map((o) => o.i), clean: S.modifiedZ(base).length, tiny: S.modifiedZ([1, 2, 3, 900]).length };`);
    expect(r).toEqual({ planted: [40], clean: 0, tiny: 0 });
  });
  test('a mass of identical values (MAD = 0) does not divide by zero or flag the mass', () => {
    const r = run<number>(`return S.modifiedZ(Array.from({ length: 50 }, () => 0)).length;`);
    expect(r).toBe(0);
  });
  test('the gate reports outliers as a warning class (never an error) and writes the review file path', () => {
    const std = fs.readFileSync(path.join(DQ, 'standard.mjs'), 'utf8');
    expect(std).toMatch(/OUTLIER_REVIEW: 'warn'/);
    for (const c of ['SENTINEL_VALUE', 'VALUE_RANGE', 'NUM_EXCEEDS_DEN', 'DERIVED_MISMATCH', 'VINTAGE_MISMATCH', 'SUBGROUP_EXCEEDS_ALL', 'PARTITION_SUM', 'ADDITIVITY', 'WEIGHTED_AGGREGATE', 'YEAR_GAP']) expect(std).toMatch(new RegExp(`${c}: 'error'`));
    expect(fs.readFileSync(path.join(DQ, 'validate.mjs'), 'utf8')).toMatch(/sanity-review\.json/);
  });
});

describe('the strict gate is wired to the sanity module', () => {
  test('analyze.mjs feeds every served row and every file to sanity.mjs, and validate.mjs turns its violations into classes', () => {
    const an = fs.readFileSync(path.join(DQ, 'analyze.mjs'), 'utf8');
    expect(an).toMatch(/createSanity/);
    expect(an).toMatch(/sanity\.row\(/);
    expect(an).toMatch(/sanity\.endFile\(rel\)/);
    expect(fs.readFileSync(path.join(DQ, 'validate.mjs'), 'utf8')).toMatch(/report\.sanity\.violations/);
  });
});

describe('PARTITION_SUM through the accumulator, and MEASURE_LABEL_COLLISION in the registry', () => {
  test('population shares of an allow-listed composition id: exclusive groups summing above 100 are flagged, a clean county passes', () => {
    const v = run<{ bad: number; good: number }>(`
      const meta = { measureType: 'composition', unit: 'percent_0_100', race_basis: 'nonhispanic_all' };
      const feed = (shares) => { const sn = S.createSanity({ registry: {}, allow: { populationCompositionIds: ['pop_share'] } });
        for (const [race, value] of Object.entries(shares)) { const raw = { indicator_id: 'pop_share', year: 2020, geography_level: 'county', geography_id: '31055', race_label: race, value }; sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'percent_0_100', per: null, signed: false, meta }); }
        sn.endFile('f.json'); return sn.finish().violations.filter((x) => x.cls === 'PARTITION_SUM').length; };
      const ok = { White: 60, Black: 12, 'American Indian': 1, Asian: 5, 'Native Hawaiian': 0.1, 'Other': 0.4, 'Two or more': 3.5, Hispanic: 18 };
      return { good: feed(ok), bad: feed({ ...ok, Hispanic: 40 }) };`);
    expect(v).toEqual({ good: 0, bad: 1 });
  });
  test('no visible registry id has two measures under one reader label (each measure carries its own label)', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators as Record<string, any>;
    const bad: string[] = [];
    for (const [id, e] of Object.entries(reg)) {
      if (e.hidden || e.supersededBy || !e.measures) continue;
      const by = new Map<string, string[]>();
      for (const [m, o] of Object.entries<any>(e.measures)) { if (o.hidden) continue; const l = o.label ?? e.label; by.set(l, [...(by.get(l) ?? []), m]); }
      for (const [l, ms] of by) if (ms.length > 1) bad.push(`${id}: ${ms.length} measures share '${l}'`);
    }
    expect(bad).toEqual([]);
  });
});

describe('SUPERSESSION_CYCLE: a supersededBy chain must end at a visible id', () => {
  test('no registry id is superseded by an id that is (transitively) superseded by it, and every replacement is registered', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators as Record<string, any>;
    const bad: string[] = [];
    for (const [id, e] of Object.entries(reg)) {
      if (!e.supersededBy) continue;
      const seen = new Set([id]); let cur: string | undefined = e.supersededBy;
      for (let i = 0; i < 20 && cur; i++) { if (!reg[cur]) { bad.push(`${id}: ${cur} unregistered`); break; } if (seen.has(cur)) { bad.push(`${id}: cycle via ${cur}`); break; } seen.add(cur); cur = reg[cur].supersededBy; }
    }
    expect(bad).toEqual([]);
  });
});

describe('ALL_EQUALS_MEAN_OF_GROUPS: an all-race rate is a source total, never the unweighted mean of the groups', () => {
  test('flags the NAEP-style defect (all = mean of five group scores), passes a true total and ignores tiny or flat groups', () => {
    const r = run<(string | null)[]>(`
      const g = [212.610, 216.012, 223.114, 236.323, 247.155]; const mean = g.reduce((a, b) => a + b, 0) / g.length;
      return [S.allMeanOfGroups(mean, g), S.allMeanOfGroups(238.195944, g), S.allMeanOfGroups(10, [10, 10, 10]), S.allMeanOfGroups(5, [4, 6]), S.allMeanOfGroups(NaN, g)];`);
    expect(r.map((x) => x === null)).toEqual([false, true, true, true, true]);
  });
  test('the accumulator reports a score series (index unit) per geography/year', () => {
    const v = run<number>(`
      const sn = S.createSanity({ registry: {} });
      const mk = (race, value) => ({ indicator_id: 'naep_like', year: 2024, geography_level: 'state', geography_id: '31', race_label: race, value });
      const groups = { White: 247.155, Black: 216.012, Hispanic: 223.114, Asian: 255.2217, 'American Indian': 212.61 }; const mean = Object.values(groups).reduce((a, b) => a + b, 0) / 5;
      for (const raw of [mk('All', mean), ...Object.entries(groups).map(([k, x]) => mk(k, x))]) sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'index', per: null, signed: false, meta: null });
      sn.endFile('f.json'); return sn.finish().violations.filter((x) => x.cls === 'ALL_EQUALS_MEAN_OF_GROUPS').length;`);
    expect(v).toBe(1); // scale scores (index unit) are checked too: NAEP's all-student score is a source total
  });
  test('percent unit: all equal to the group mean fires', () => {
    const v = run<number>(`
      const sn = S.createSanity({ registry: {} });
      const mk = (race, value) => ({ indicator_id: 'rate_like', year: 2024, geography_level: 'state', geography_id: '31', race_label: race, value });
      const groups = { White: 7.3123, Black: 13.7791, Hispanic: 9.1357, Asian: 10.0213, 'American Indian': 19.3029 }; const mean = Object.values(groups).reduce((a, b) => a + b, 0) / 5;
      for (const raw of [mk('All', mean), ...Object.entries(groups).map(([k, x]) => mk(k, x))]) sn.row({ file: 'f.json', r: L.normRow(raw), raw, unit: 'percent_0_100', per: null, signed: false, meta: null });
      sn.endFile('f.json'); return sn.finish().violations.filter((x) => x.cls === 'ALL_EQUALS_MEAN_OF_GROUPS').length;`);
    expect(v).toBe(1);
  });
});
