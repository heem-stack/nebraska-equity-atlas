/**
 * Live re-test fixes for /budget (Release 1, commit 94c0359):
 *  - placeholder State Contracting figures are labelled as placeholders in the headline itself
 *  - a tiny real contracting ratio is never shown as "0.0×"
 *  - "most underserved" respects the direction of the domain (criminal justice = system cost)
 *  - the year sliders and Focal / vs. selects have accessible names
 *  - tables that scroll sideways are keyboard-focusable named regions with a visible hint
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import BudgetClient from '../components/budget-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = path.join(__dirname, '..', 'public', 'data');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const FILES: Record<string, unknown> = {};

beforeAll(() => {
  // recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks
  (global as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  FILES['budget_federal_spending.json'] = read('budget_federal_spending.json');
  FILES['budget_state_appropriations.json'] = read('budget_state_appropriations.json');
  FILES['budget_state_contracting.json'] = read('budget_state_contracting.json');
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const name = String(url).split('/').pop() as string;
    if (name in FILES) return { ok: true, status: 200, json: async () => FILES[name] };
    return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
  };
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => jest.restoreAllMocks());

let container: HTMLElement;
let root: Root;

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<BudgetClient />); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
afterEach(() => { act(() => root.unmount()); container.remove(); });

function click(el: Element) {
  return act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
function setSelect(el: HTMLSelectElement, value: string) {
  return act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;

/** the accessible name of a form control: aria-label, aria-labelledby, <label for>, or a wrapping label */
function accessibleName(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria.trim();
  const by = el.getAttribute('aria-labelledby');
  if (by) return by.split(/\s+/).map((id) => container.querySelector(`[id="${id}"]`)?.textContent ?? '').join(' ').trim();
  const id = el.getAttribute('id');
  if (id) {
    const l = container.querySelector(`label[for="${id}"]`);
    if (l) return (l.textContent ?? '').trim();
  }
  const wrap = el.closest('label');
  return (wrap?.textContent ?? '').trim();
}

describe('/budget live re-test fixes', () => {
  it('(1) State Contracting headline says it is placeholder data, in the headline itself', async () => {
    await mount();
    await click(button('State Contracting'));
    const banner = container.querySelector('[data-testid="contracting-placeholder-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.getAttribute('role')).toBe('note');
    expect(banner!.textContent).toMatch(/not actual contract awards/i);
    // the total tile itself is labelled, so a screenshot of just the tile is still honest
    const tile = Array.from(container.querySelectorAll('section div')).find((d) => /Total Contracts/.test(d.textContent ?? '') && d.children.length === 3);
    expect(tile).toBeDefined();
    expect(tile!.textContent).toMatch(/illustrative/i);
    expect(tile!.textContent).toMatch(/not actual/i);
  });

  it('(2) a tiny real contracting ratio is not shown as 0.0×', async () => {
    await mount();
    await click(button('State Contracting'));
    const selects = Array.from(container.querySelectorAll('select')) as HTMLSelectElement[];
    const focal = selects.find((s) => /focal/i.test(accessibleName(s)))!;
    await setSelect(focal, 'nhpi');
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\b0\.0×/);
    expect(text).not.toMatch(/<0\.01×/);
  });

  it('(R3-1) NHPI contracting ratios are distinguishable across the 9 domains, with no stray quote or < before the number', async () => {
    await mount();
    await click(button('State Contracting'));
    const selects = Array.from(container.querySelectorAll('select')) as HTMLSelectElement[];
    await setSelect(selects.find((s) => /focal/i.test(accessibleName(s)))!, 'nhpi');
    const table = Array.from(container.querySelectorAll('table')).find((t) => /contract \$/.test(t.textContent ?? ''))!;
    const badges = Array.from(table.querySelectorAll('tbody tr')).map((tr) => (tr.lastElementChild!.textContent ?? '').trim());
    expect(badges.length).toBe(9);
    const values = badges.map((b) => b.split('—')[0].trim());
    for (const v of values) expect(v).toMatch(/^0\.\d{3,4}×$/);
    // the column can rank the domains: not every row shows the same number
    expect(new Set(values).size).toBeGreaterThanOrEqual(5);
    // underlying shares are shown to two decimals when under 1%
    const shares = Array.from(table.querySelectorAll('tbody tr')).map((tr) => (tr.children[4].textContent ?? '').trim());
    for (const s of shares) expect(s).toMatch(/^\d\.\d{2}%$/);
  });

  it('(R3-3) the State Contracting view leads with the contracting KPIs, not the federal ones', async () => {
    await mount();
    await click(button('State Contracting'));
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Total Federal \(filtered\)/);
    const total = text.indexOf('Total Contracts');
    expect(total).toBeGreaterThan(-1);
    // the federal tiles are still there on the Spending view
    await click(button('Spending'));
    expect(container.textContent).toMatch(/Total Federal \(filtered\)/);
  });

  it('(R3-2) the ranked-gap column header is direction-neutral', async () => {
    await mount();
    const head = Array.from(container.querySelectorAll('span')).find((s) => /MOST UNDERSERVED/i.test(s.textContent ?? '') && s.children.length === 0);
    expect(head).toBeDefined();
    expect(head!.textContent).toMatch(/underserved/i);
    expect(head!.textContent).toMatch(/highest system cost/i);
  });

  it('(R3-4) dollar amounts in the per-capita matrix use thousands separators', async () => {
    await mount();
    // per cell (a page-wide text match would run neighbouring cells together): any 4+ digit dollar figure is grouped
    const cells = Array.from(container.querySelectorAll('td')).map((td) => (td.textContent ?? '').trim()).filter((t) => /^\$/.test(t));
    expect(cells.length).toBeGreaterThan(20);
    for (const c of cells) expect(c).not.toMatch(/^\$\d{4,}/);
    expect(cells.some((c) => /^\$\d{1,3},\d{3}$/.test(c))).toBe(true);
  });

  it('(2b) the focal group name is not repeated in every cell of the contracting table', async () => {
    await mount();
    await click(button('State Contracting'));
    const selects = Array.from(container.querySelectorAll('select')) as HTMLSelectElement[];
    await setSelect(selects.find((s) => /focal/i.test(accessibleName(s)))!, 'nhpi');
    const table = Array.from(container.querySelectorAll('table')).find((t) => /Their %|share/i.test(t.textContent ?? ''))!;
    const cells = Array.from(table.querySelectorAll('tbody td')).map((td) => td.textContent ?? '');
    expect(cells.filter((c) => /Native Hawaiian/.test(c)).length).toBe(0);
  });

  it('(3) criminal justice does not name the lowest-cost group as most underserved', async () => {
    await mount();
    const rows = Array.from(container.querySelectorAll('div')).filter((d) => d.children.length === 5 && /Criminal Justice/.test(d.children[0]?.textContent ?? ''));
    expect(rows.length).toBe(1);
    const cell = rows[0].children[4].textContent ?? '';
    expect(cell).toMatch(/highest system cost/i);
    expect(cell).not.toMatch(/^\s*Asian\s*$/);
    // an investment domain still shows its lowest-per-capita group as "most underserved"
    const health = Array.from(container.querySelectorAll('div')).find((d) => d.children.length === 5 && /^\s*Health/.test(d.children[0]?.textContent ?? ''));
    expect(health).toBeDefined();
    expect(health!.children[4].textContent).not.toMatch(/highest system cost/i);
  });

  it('(3b) total-investment bars are proportional to dollars', async () => {
    await mount();
    const bars = Array.from(container.querySelectorAll('div')).filter((d) => d.children.length === 5 && d.querySelector('div[style*="width"]'));
    const widths = bars.map((b) => {
      const w = (b.children[1].children[0]?.children[0] as HTMLElement | undefined)?.style.width ?? '0%';
      return parseFloat(w);
    });
    // exactly one bar is full width (the largest domain), the others are strictly shorter
    expect(widths.filter((w) => w >= 99.9).length).toBe(1);
    expect(Math.min(...widths)).toBeLessThan(50);
  });

  it('(4) the year sliders and the Focal / vs. selects have accessible names', async () => {
    await mount();
    const ranges = Array.from(container.querySelectorAll('input[type="range"]'));
    expect(ranges.length).toBe(2);
    expect(accessibleName(ranges[0])).toMatch(/first fiscal year/i);
    expect(accessibleName(ranges[1])).toMatch(/last fiscal year/i);
    const selects = Array.from(container.querySelectorAll('select'));
    const names = selects.map(accessibleName);
    expect(names.some((n) => /focal/i.test(n))).toBe(true);
    expect(names.some((n) => /compared with|reference|vs/i.test(n))).toBe(true);
  });

  it('(6) every sideways-scrolling table sits in a focusable, named region with a visible hint', async () => {
    await mount();
    const scrollers = Array.from(container.querySelectorAll('div')).filter((d) => d.style.overflowX === 'auto');
    expect(scrollers.length).toBeGreaterThanOrEqual(3);
    for (const s of scrollers) {
      expect(s.getAttribute('tabindex')).toBe('0');
      expect(s.getAttribute('role')).toBe('region');
      expect((s.getAttribute('aria-label') ?? '').length).toBeGreaterThan(3);
    }
    expect(container.textContent).toMatch(/Scroll sideways/i);
  });
});
