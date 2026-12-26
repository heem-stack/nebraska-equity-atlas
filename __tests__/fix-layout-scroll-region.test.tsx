/**
 * fix-layout D7 (live re-test of Phase 1): at 375 px the wide tables of Grant Builder section C scrolled sideways inside a 266 px box with the
 * Ratio column cut off, the Reading column hidden and no cue. ScrollableTable is the shared wrapper: a keyboard-focusable named scroll region,
 * an edge shadow on the side that has more, and a visible hint that exists only while the table is actually wider than its box.
 * jsdom has no layout, so the measurements are stubbed through scrollWidth / clientWidth / scrollLeft.
 */
import fs from 'fs';
import path from 'path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ScrollableTable from '../components/scrollable-table';

(globalThis as unknown as { React: typeof React }).React = React;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');

type Dims = { scrollWidth: number; clientWidth: number; scrollLeft?: number };
function stubDims(d: Dims) {
  const sw = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => d.scrollWidth);
  const cw = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => d.clientWidth);
  const sl = jest.spyOn(HTMLElement.prototype, 'scrollLeft', 'get').mockImplementation(() => d.scrollLeft ?? 0);
  return () => { sw.mockRestore(); cw.mockRestore(); sl.mockRestore(); };
}

async function mount(label = 'Poverty rate: every race group, ACS 2020-2024') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(
      <ScrollableTable label={label}>
        <table><thead><tr><th>Race group</th><th>Value</th><th>Ratio</th><th>Reading</th></tr></thead><tbody><tr><td>White</td><td>1</td><td>2</td><td>3</td></tr></tbody></table>
      </ScrollableTable>,
    );
  });
  const region = () => container.querySelector('[role="region"]') as HTMLElement;
  const hint = () => container.querySelector('[data-testid="scroll-hint"]') as HTMLElement | null;
  const wrap = () => container.querySelector('.scroll-region-wrap') as HTMLElement;
  return { container, root, region, hint, wrap, done: () => { act(() => root.unmount()); container.remove(); } };
}

describe('ScrollableTable', () => {
  test('is a focusable scroll region with an accessible name, whatever the width', async () => {
    const restore = stubDims({ scrollWidth: 200, clientWidth: 300 });
    const m = await mount();
    expect(m.region()).not.toBeNull();
    expect(m.region().getAttribute('tabindex')).toBe('0');
    expect(m.region().getAttribute('aria-label')).toBe('Poverty rate: every race group, ACS 2020-2024');
    expect(m.region().querySelector('table')).not.toBeNull();
    m.done(); restore();
  });

  test('a table that fits shows no hint and no edge shadow', async () => {
    const restore = stubDims({ scrollWidth: 300, clientWidth: 300 });
    const m = await mount();
    expect(m.hint()).toBeNull();
    expect(m.wrap().getAttribute('data-more-right')).toBeNull();
    expect(m.wrap().getAttribute('data-more-left')).toBeNull();
    m.done(); restore();
  });

  test('a table wider than its box (1,421 px in a 266 px box) shows the hint and the right-edge shadow', async () => {
    const restore = stubDims({ scrollWidth: 1421, clientWidth: 266 });
    const m = await mount();
    expect(m.hint()).not.toBeNull();
    expect(m.hint()!.textContent).toBe('Scroll sideways to see all columns');
    expect(m.wrap().getAttribute('data-more-right')).toBe('true');
    expect(m.wrap().getAttribute('data-more-left')).toBeNull();
    // the hint is tied to the region so a screen-reader user hears it with the region name
    expect(m.region().getAttribute('aria-describedby')).toBe(m.hint()!.id);
    m.done(); restore();
  });

  test('scrolling moves the shadow: left appears, right goes at the far end', async () => {
    const dims: Dims = { scrollWidth: 1000, clientWidth: 300, scrollLeft: 0 };
    const restore = stubDims(dims);
    const m = await mount();
    dims.scrollLeft = 200;
    await act(async () => { m.region().dispatchEvent(new Event('scroll', { bubbles: false })); });
    expect(m.wrap().getAttribute('data-more-left')).toBe('true');
    expect(m.wrap().getAttribute('data-more-right')).toBe('true');
    dims.scrollLeft = 700; // 700 + 300 = 1000: the end
    await act(async () => { m.region().dispatchEvent(new Event('scroll', { bubbles: false })); });
    expect(m.wrap().getAttribute('data-more-left')).toBe('true');
    expect(m.wrap().getAttribute('data-more-right')).toBeNull();
    m.done(); restore();
  });

  test('a window resize that makes the table fit removes the hint again', async () => {
    const dims: Dims = { scrollWidth: 800, clientWidth: 300 };
    const restore = stubDims(dims);
    const m = await mount();
    expect(m.hint()).not.toBeNull();
    dims.clientWidth = 900;
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(m.hint()).toBeNull();
    m.done(); restore();
  });

  test('opening a closed <details> re-measures (the table has no width while the disclosure is shut)', async () => {
    const dims: Dims = { scrollWidth: 0, clientWidth: 0 };
    const restore = stubDims(dims);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<details><summary>s</summary><ScrollableTable label="t"><table><tbody><tr><td>x</td></tr></tbody></table></ScrollableTable></details>); });
    expect(container.querySelector('[data-testid="scroll-hint"]')).toBeNull();
    dims.scrollWidth = 900; dims.clientWidth = 266;
    await act(async () => { container.querySelector('details')!.dispatchEvent(new Event('toggle')); });
    expect(container.querySelector('[data-testid="scroll-hint"]')).not.toBeNull();
    act(() => root.unmount()); container.remove(); restore();
  });
});

describe('CSS and wiring', () => {
  const css = read('app/globals.css').replace(/\/\*[\s\S]*?\*\//g, '');

  test('globals.css defines the region: max-width 100%, horizontal scroll, a visible focus ring and both edge shadows', () => {
    expect(css).toMatch(/\.scroll-region-wrap\s*\{[^}]*position:\s*relative[^}]*max-width:\s*100%/);
    expect(css).toMatch(/\.scroll-region\s*\{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/\.scroll-region:focus-visible\s*\{[^}]*outline:\s*2px solid/);
    expect(css).toMatch(/\.scroll-region-wrap\[data-more-right="true"\]::after\s*\{[^}]*opacity:\s*1/);
    expect(css).toMatch(/\.scroll-region-wrap\[data-more-left="true"\]::before\s*\{[^}]*opacity:\s*1/);
    expect(css).toMatch(/\.scroll-region-wrap::after[^{]*\{[^}]*pointer-events:\s*none/);
  });

  test('every wide table of the Grant Builder goes through the wrapper; no bare overflowX wrapper is left', () => {
    const gb = read('components/grant-builder-client.tsx');
    expect(gb).toMatch(/import ScrollableTable from '@\/components\/scrollable-table'/);
    expect((gb.match(/<ScrollableTable\b/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(gb).not.toMatch(/overflowX:\s*'auto'/);
  });
});
