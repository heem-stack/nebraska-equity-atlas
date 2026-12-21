/**
 * CMP-2 at the component: the chart's value axis never prints the same label twice, whatever the range, and it shows
 * every race group it is given (the old shared chart knew eight of them).
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CompareChart from '../app/analyze/compare/compare-chart';
import { niceTicks } from '../lib/compare-axis';
import type { SeriesCell } from '../lib/compare-data';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cell = (race: string, value: number): SeriesCell => ({ race, label: race, value, moe: null, suppressed: false });

async function render(cells: SeriesCell[], unit = '') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const axis = niceTicks(Math.max(...cells.map((c) => c.value ?? 0)));
  await act(async () => {
    root.render(<CompareChart cells={cells} title="Test indicator" unit={unit} axis={axis} formatValue={(v) => String(v)} />);
  });
  return { container, done: () => { act(() => root.unmount()); container.remove(); } };
}

describe('CompareChart value axis', () => {
  test.each([
    [[3.3, 2.6, 3.0, 1.2]],
    [[0.4, 0.31, 0.2]],
    [[2.9, 3.1]],
    [[0.0049, 0.003]],
    [[118000, 94000, 40250]],
  ])('range %p: every tick label is distinct', async (values) => {
    const cells = values.map((v, i) => cell(['black', 'white', 'hispanic', 'asian'][i], v));
    const { container, done } = await render(cells);
    const ticks = Array.from(container.querySelectorAll('[data-testid="y-tick"]')).map((t) => t.textContent);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(new Set(ticks).size).toBe(ticks.length);
    done();
  });

  test('all eleven race groups can be drawn, each named once', async () => {
    const races = ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'people_of_color', 'unknown', 'all'];
    const { container, done } = await render(races.map((r, i) => cell(r, 5 + i)));
    expect(container.querySelectorAll('[data-testid="bar"]')).toHaveLength(11);
    done();
  });

  test('has an accessible description of the bars, not just a picture', async () => {
    const { container, done } = await render([cell('black', 10), cell('white', 20)]);
    const img = container.querySelector('[role="img"]')!;
    expect(img.getAttribute('aria-label')).toMatch(/Test indicator/);
    expect(container.textContent).toMatch(/black/);
    done();
  });
});

describe('CompareChart with a negative value', () => {
  test('a loss is a real bar below the zero line, proportional to a gain, never a 2 px stub', async () => {
    const cells = [cell('black', -4.2), cell('white', 2.1)];
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    const axis = niceTicks(2.1, 5, -4.2);
    await act(async () => { root.render(<CompareChart cells={cells} title="Population change" unit="percent_0_100" axis={axis} formatValue={(v) => `${v}%`} />); });
    const bars = Array.from(container.querySelectorAll('[data-testid="bar"] rect')) as SVGRectElement[];
    const [loss, gain] = bars.map((r) => ({ y: Number(r.getAttribute('y')), h: Number(r.getAttribute('height')) }));
    expect(loss.h).toBeGreaterThan(40);
    expect(loss.h / gain.h).toBeGreaterThan(1.8);
    expect(loss.h / gain.h).toBeLessThan(2.2);
    expect(loss.y).toBeCloseTo(gain.y + gain.h, 0); // the loss hangs from the same zero line the gain stands on
    const ticks = Array.from(container.querySelectorAll('[data-testid="y-tick"]')).map((t) => t.textContent);
    expect(new Set(ticks).size).toBe(ticks.length);
    expect(ticks.some((t) => /^-/.test(t ?? ''))).toBe(true);
    act(() => root.unmount()); container.remove();
  });
});
