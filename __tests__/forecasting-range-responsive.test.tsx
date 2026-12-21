/**
 * /analyze/forecasting (live-test FC-1, FC-2):
 *  FC-1 the year range in the subtitle, tab label and source line comes from the trend data, never hand-typed;
 *  FC-2 the trend-chart grid can shrink to a 375 px viewport (the cards had a fixed 560 px minimum, so the chart was
 *       wider than the screen: x-axis clipped after 2020, legend cut off).
 */
import React, { act } from 'react';
import fs from 'fs';
import path from 'path';
import { createRoot } from 'react-dom/client';
import trendsRaw from '../public/data/canonical_trends_allrace.json';
import hp2030Raw from '../public/data/hp2030_benchmarks.json';
import ForecastingClient from '../components/forecasting-client';
import { trendYearRange, formatYearRange } from '../app/analyze/forecasting/year-range';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Recharts' ResponsiveContainer observes its parent; jsdom has no ResizeObserver.
(global as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };

const rows = trendsRaw as unknown as { year: number }[];
const ROOT = path.resolve(__dirname, '..');

describe('FC-1 year range is derived from the data', () => {
  test('trendYearRange returns the min and max year present', () => {
    expect(trendYearRange([{ year: 2016 }, { year: 2012 }, { year: 2020 }])).toEqual({ min: 2012, max: 2020 });
    expect(trendYearRange([])).toBeNull();
    expect(formatYearRange(trendYearRange([{ year: 2012 }, { year: 2020 }]))).toBe('2012–2020');
    expect(formatYearRange(trendYearRange([{ year: 2020 }]))).toBe('2020');
    expect(formatYearRange(null)).toBe('');
  });

  test('the range of the shipped trends file is what the page prints', () => {
    const years = rows.map((r) => r.year);
    expect(formatYearRange(trendYearRange(rows))).toBe(`${Math.min(...years)}–${Math.max(...years)}`);
  });

  test('page subtitle no longer hand-types a year range', () => {
    const src = fs.readFileSync(path.join(ROOT, 'app', 'analyze', 'forecasting', 'page.tsx'), 'utf8');
    expect(src).not.toMatch(/2019[–-]2023/);
    expect(src).toMatch(/formatYearRange\(/);
  });

  test('client tab label and source line print the data range', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => {
      createRoot(container).render(
        <ForecastingClient
          trendsData={trendsRaw as unknown as Parameters<typeof ForecastingClient>[0]['trendsData']}
          hp2030Data={hp2030Raw as unknown as Parameters<typeof ForecastingClient>[0]['hp2030Data']}
        />,
      );
    });
    const range = formatYearRange(trendYearRange(rows));
    expect(container.textContent).toContain(`Trends (${range})`);
    expect(container.textContent).toContain(`ACS 5-Year Estimates, ${range}`);
  });
});

describe('FC-2 trend cards can shrink to a 375 px viewport', () => {
  const src = fs.readFileSync(path.join(ROOT, 'components', 'forecasting-client.tsx'), 'utf8');
  test('the chart grid never forces a card wider than its container', () => {
    expect(src).not.toMatch(/minmax\(\s*560px/);
    expect(src).toMatch(/minmax\(\s*min\(100%,\s*560px\)/);
  });
  test('the chart cards allow their content to shrink (min-width: 0)', () => {
    expect(src).toMatch(/minWidth:\s*0/);
  });
});
