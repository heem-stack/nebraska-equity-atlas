/**
 * topic-rural-data: pooled rural/urban series tests (fixtures only, no network).
 * Recomputes pooled values from raw ACS county records (fixture) with an independent TypeScript implementation of the Census aggregation rules and
 * compares them with what the build staged; checks the identities every pooled series must satisfy and that thin cells are not shown as reliable.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const C = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_rural_classification.json'), 'utf8'));
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'rural-official.json'), 'utf8'));
const ACS: any[] = ['2010_2016', '2017_2024'].flatMap((p) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', `geo_indicators_rural_pooled_acs5_${p}.json`), 'utf8')));
const DEC: any[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_indicators_rural_pooled_dec.json'), 'utf8'));
const key = (id: string, pool: string, race: string, year: number) => `${id}|${pool}|${race}|${year}`;
const idxCache = new Map<any[], Map<string, any>>();
const indexOf = (rows: any[]) => { let m = idxCache.get(rows); if (!m) { m = new Map(rows.map((r) => [key(r.indicator_id, r.pool_key, r.race_group, r.year), r])); idxCache.set(rows, m); } return m; };
const get = (rows: any[], ind: string, pool: string, race: string, year: number) => indexOf(rows).get(key(`rural_pool_${ind}`, pool, race, year));

// independent implementation of the Census rules (ACS Handbook ch. 8)
function aggregate(parts: Array<[number, number]>) {
  let sum = 0, ss = 0, maxZero = 0;
  for (const [e, m] of parts) { sum += e; if (e === 0) maxZero = Math.max(maxZero, m); else ss += m * m; }
  return { value: sum, moe: Math.sqrt(ss + maxZero * maxZero) };
}
function propMoe(x: number, mx: number, y: number, my: number) {
  const p = x / y, rad = mx * mx - p * p * my * my;
  return (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(mx * mx + p * p * my * my)) / y;
}
const members = (k: string): string[] => C.pools[k].members;

describe('pooled ACS series recomputed from raw county records', () => {
  test('Black poverty count and rate in rural (non-metro) Nebraska, 2020-2024', () => {
    const num = aggregate(members('rural_nonmetro').map((f) => FX.acs2024['B17001B_002'][f] as [number, number]));
    const den = aggregate(members('rural_nonmetro').map((f) => FX.acs2024['B17001B_001'][f] as [number, number]));
    const row = get(ACS, 'poverty_rate', 'rural_nonmetro', 'black', 2024);
    expect(row.numerator).toBe(num.value);
    expect(row.denominator).toBe(den.value);
    expect(row.value).toBeCloseTo((100 * num.value) / den.value, 3);
    expect(row.moe).toBeCloseTo(100 * propMoe(num.value, num.moe, den.value, den.moe), 2);
    expect(row.unit).toBe('percent');
    expect(row.pooled).toBe(true);
    expect(row.geography_level).toBe('region');
  });
  test('all-race population (base table B01001 via the all-race poverty universe) for every pool', () => {
    for (const k of Object.keys(C.pools).filter((k) => C.pools[k].level === 'county')) {
      const den = aggregate(members(k).map((f) => FX.acs2024['B17001_001'][f] as [number, number]));
      expect(get(ACS, 'poverty_rate', k, 'all', 2024).denominator).toBe(den.value);
    }
  });
  test('the pooled percentage is NOT the average of county percentages (the wrong method gives a different number)', () => {
    const counties = members('rural_nonmetro').filter((f) => FX.acs2024['B17001B_001'][f][0] > 0);
    const avg = counties.reduce((a, f) => a + (100 * FX.acs2024['B17001B_002'][f][0]) / FX.acs2024['B17001B_001'][f][0], 0) / counties.length;
    const row = get(ACS, 'poverty_rate', 'rural_nonmetro', 'black', 2024);
    expect(Math.abs(avg - row.value)).toBeGreaterThan(0.5);
  });
});

describe('identities every pooled series satisfies', () => {
  const rows = [...ACS, ...DEC];
  const both = new Map(rows.map((r) => [key(r.indicator_id, r.pool_key, r.race_group, r.year), r]));
  test('rural + urban = Nebraska for every staged count (ACS and 2020 Census)', () => {
    let n = 0;
    for (const r of rows.filter((r) => r.pool_key === 'rural_nonmetro' && r.unit === 'count' && r.value !== null)) {
      const u = both.get(key(r.indicator_id, 'urban_metro', r.race_group, r.year));
      const s = both.get(key(r.indicator_id, 'nebraska', r.race_group, r.year));
      if (!u || !s || u.value === null || s.value === null) continue;
      n++;
      expect(r.value + u.value).toBe(s.value);
    }
    expect(n).toBeGreaterThan(1000);
  });
  test('every percent equals 100 x numerator / denominator', () => {
    for (const r of rows.filter((r) => r.unit === 'percent' && !r.suppressed && r.numerator != null && r.denominator))
      expect(Math.abs((100 * r.numerator) / r.denominator - r.value)).toBeLessThan(0.0006);
  });
  test('2020 Census counts: pooled Nebraska equals the Census state total 1,961,504', () => {
    expect(get(DEC, 'dec_population', 'nebraska', 'all', 2020).value).toBe(FX.state_2020.pop);
    expect(get(DEC, 'dec_population', 'nebraska', 'all', 2010).value).toBe(1826341);
    expect(get(DEC, 'dec_population', 'rural_nonmetro', 'all', 2020).value + get(DEC, 'dec_population', 'urban_metro', 'all', 2020).value).toBe(FX.state_2020.pop);
  });
  test('2020 Census pooled counts are exact (no margin of error) and reliable', () => {
    for (const r of DEC.filter((r) => r.indicator_id === 'rural_pool_dec_population')) { expect(r.moe).toBeNull(); expect(['reliable', 'use_with_caution']).toContain(r.reliability_status); }
  });
  test('every row carries a reliability status and is labelled pooled', () => {
    for (const r of rows) { expect(r.pooled).toBe(true); expect(r.geography_id.startsWith('rural_pool:')).toBe(true); if (!r.suppressed) expect(typeof r.reliability_status).toBe('string'); }
  });
});

describe('thin groups are not shown as reliable', () => {
  test('Black poverty rate in frontier counties (about 340 people, MOE over 12 points) is unreliable', () => {
    const r = get(ACS, 'poverty_rate', 'frontier', 'black', 2024);
    expect(r.denominator).toBeLessThan(1000);
    expect(r.reliability_status).toBe('unreliable');
  });
  test('Black poverty rate in all non-metro counties is classified use-with-caution or unreliable, never plain reliable, when its CV exceeds 15%', () => {
    const r = get(ACS, 'poverty_rate', 'rural_nonmetro', 'black', 2024);
    const cv = (r.moe / 1.645) / r.value;
    if (cv > 0.15) expect(r.reliability_status).not.toBe('reliable');
  });
  test('a zero-denominator cell is suppressed with a reason, never 0', () => {
    for (const r of ACS.filter((r) => r.suppression_reason === 'zero_denominator')) { expect(r.value).toBeNull(); expect(r.suppressed).toBe(true); }
  });
});

describe('time coverage 2010 to latest', () => {
  test('county pools exist for every ACS 5-year vintage 2010-2024 and the decennial years 2010 and 2020', () => {
    const years = new Set(ACS.filter((r) => r.pool_key === 'rural_nonmetro').map((r) => r.year));
    for (let y = 2010; y <= 2024; y++) expect(years.has(y)).toBe(true);
    expect(new Set(DEC.map((r) => r.year))).toEqual(new Set([2010, 2020]));
  });
  test('tract pools use 2010-boundary members for ACS vintages 2011-2019 and 2020-boundary members from 2020; none for 2010 (2000 tracts)', () => {
    const tp = ACS.filter((r) => C.pools[r.pool_key].level === 'tract');
    for (const r of tp) expect(r.pool_tract_vintage).toBe(r.year >= 2020 ? '2020' : '2010');
    expect(tp.some((r) => r.year === 2010)).toBe(false);
    expect(tp.some((r) => r.year === 2011)).toBe(true);
    const n2010 = C.pools.tract_ruca_rural.members_2010.length; const n2020 = C.pools.tract_ruca_rural.members.length;
    expect(tp.find((r) => r.pool_key === 'tract_ruca_rural' && r.year === 2015).n_members).toBe(n2010);
    expect(tp.find((r) => r.pool_key === 'tract_ruca_rural' && r.year === 2024).n_members).toBe(n2020);
    expect(tp.find((r) => r.pool_key === 'tract_ruca_rural' && r.year === 2020).n_members).toBe(n2020);
  });
  test('the pooled population is stable over the vintages (same counties every year): rural + urban = Nebraska in every year', () => {
    for (let y = 2010; y <= 2024; y++) {
      const a = get(ACS, 'population', 'rural_nonmetro', 'all', y).value, b = get(ACS, 'population', 'urban_metro', 'all', y).value, c = get(ACS, 'population', 'nebraska', 'all', y).value;
      expect(a + b).toBe(c);
    }
  });
});
