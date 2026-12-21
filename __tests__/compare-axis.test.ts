/**
 * CMP-2: the compare chart's value axis printed duplicate ticks ("3, 3") on small ranges. Root cause: the old chart
 * (components/race-comparison-chart.tsx, a hand-rolled SVG, not Recharts) divides the maximum into five equal steps and
 * rounds each tick to a whole number (val.toFixed(0)), so a maximum of 3.3 gives 0, 1, 1, 2, 3, 3 as labels.
 * The fix: nice step sizes, and enough decimals for the step, so every tick label is distinct.
 */
import { niceTicks, formatTick } from '../lib/compare-axis';

const labels = (max: number, unit = '') => niceTicks(max).ticks.map((t) => formatTick(t, niceTicks(max).decimals, unit));

describe('niceTicks', () => {
  test.each([0.004, 0.049, 0.4, 1.2, 3, 3.3, 5.5, 9.9, 12, 47.5, 99.99, 250, 1234, 40000, 118000, 1234567])('max %p: distinct ticks and distinct labels, covering the maximum', (max) => {
    const { ticks, max: top, decimals } = niceTicks(max);
    expect(ticks[0]).toBe(0);
    expect(new Set(ticks).size).toBe(ticks.length);
    for (let i = 1; i < ticks.length; i++) expect(ticks[i]).toBeGreaterThan(ticks[i - 1]);
    expect(top).toBeGreaterThanOrEqual(max);
    expect(ticks[ticks.length - 1]).toBe(top);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks.length).toBeLessThanOrEqual(8);
    expect(decimals).toBeGreaterThanOrEqual(0);
    const l = labels(max);
    expect(new Set(l).size).toBe(l.length);
  });

  test('the case from the live report: a maximum near 3 gives 0, 1, 2, 3 or finer, never 3 twice', () => {
    const l = labels(3.3);
    expect(l.filter((x) => x === '3')).toHaveLength(1);
  });

  test('a zero or missing maximum still gives a usable axis', () => {
    for (const bad of [0, -1, NaN, Infinity]) {
      const { ticks } = niceTicks(bad);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      expect(new Set(ticks).size).toBe(ticks.length);
    }
  });
});

describe('formatTick', () => {
  test('thousands separators and the unit symbol', () => {
    expect(formatTick(40000, 0, 'usd')).toBe('$40,000');
    expect(formatTick(1234567, 0, 'count')).toBe('1,234,567');
    expect(formatTick(25, 0, 'percent_0_100')).toBe('25%');
    expect(formatTick(0.5, 1, 'percent_0_100')).toBe('0.5%');
    expect(formatTick(2.5, 1, '')).toBe('2.5');
  });
});

describe('niceTicks with negative values (a county that lost population)', () => {
  test('the axis reaches below zero, keeps 0 as a tick, and no two labels match', () => {
    for (const [max, min] of [[3.1, -4.2], [0, -4.2], [12.5, -0.3], [0.05, -0.8], [250, -1200]]) {
      const ax = niceTicks(max, 5, min);
      expect(ax.min).toBeLessThanOrEqual(min);
      expect(ax.max).toBeGreaterThanOrEqual(max);
      expect(ax.ticks).toContain(0);
      expect(ax.ticks[0]).toBe(ax.min);
      expect(ax.ticks[ax.ticks.length - 1]).toBe(ax.max);
      for (let i = 1; i < ax.ticks.length; i++) expect(ax.ticks[i]).toBeGreaterThan(ax.ticks[i - 1]);
      const l = ax.ticks.map((t) => formatTick(t, ax.decimals, ''));
      expect(new Set(l).size).toBe(l.length);
      expect(ax.ticks.length).toBeLessThanOrEqual(10);
    }
  });
  test('a non-negative range is unchanged: min is 0', () => {
    expect(niceTicks(3.3).min).toBe(0);
  });
});
