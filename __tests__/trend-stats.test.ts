import { compareVintages } from '@/lib/trend-stats';

describe('compareVintages (ACS overlapping windows, definition breaks, MOE rule)', () => {
  test('consecutive ACS 5-year vintages overlap: change reported, never tested', () => {
    const r = compareVintages({ year: 2023, value: 10, moe: 1 }, { year: 2024, value: 14, moe: 1 }, { windowYears: 5 });
    expect(r).toMatchObject({ status: 'overlapping_windows', change: 4, significant: null });
    expect(compareVintages({ year: 2019, value: 10, moe: 1 }, { year: 2023, value: 14, moe: 1 }, { windowYears: 5 }).status).toBe('overlapping_windows'); // 4 years apart still shares a year
  });
  test('non-overlapping windows are tested with sqrt(MOE_a^2 + MOE_b^2)', () => {
    const real = compareVintages({ year: 2014, value: 10, moe: 1 }, { year: 2019, value: 14, moe: 1 }, { windowYears: 5 });
    expect(real).toMatchObject({ status: 'tested', significant: true, change: 4 });
    expect(real.threshold).toBeCloseTo(Math.SQRT2, 12);
    expect(compareVintages({ year: 2014, value: 10, moe: 2 }, { year: 2019, value: 11, moe: 2 }, { windowYears: 5 }).significant).toBe(false);
  });
  test('a definition or boundary break makes the pair not comparable, whatever the numbers', () => {
    const r = compareVintages({ year: 2015, value: 10, moe: 1 }, { year: 2024, value: 30, moe: 1 }, { windowYears: 5, breakYears: [2020] });
    expect(r).toMatchObject({ status: 'definition_break', change: null, significant: null });
    expect(r.reason).toMatch(/2020/);
  });
  test('1-year or annual series: any two different years are independent; order does not matter', () => {
    expect(compareVintages({ year: 2022, value: 5, moe: 1 }, { year: 2021, value: 9, moe: 1 }).change).toBe(-4);
    expect(compareVintages({ year: 2021, value: 9, moe: 1 }, { year: 2022, value: 5, moe: 1 }).significant).toBe(true);
  });
  test('missing margins of error: untested; missing value or same year: no change', () => {
    expect(compareVintages({ year: 2010, value: 1 }, { year: 2020, value: 5 }, { windowYears: 5 }).status).toBe('untested');
    expect(compareVintages({ year: 2010, value: null }, { year: 2020, value: 5 }).status).toBe('missing');
    expect(compareVintages({ year: 2020, value: 1 }, { year: 2020, value: 5 }).status).toBe('same_year');
  });
});
