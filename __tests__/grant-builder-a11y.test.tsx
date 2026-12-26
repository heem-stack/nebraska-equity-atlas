/**
 * A11Y-01 (WCAG 1.3.1 / 4.1.2): every control on /grant-builder, the 32 checkboxes above all, has a programmatic name
 * that matches its visible text, through an explicit <label for> + aria-label (not only a wrapping <label>), and a
 * `value` that is not the browser default "on" (some accessibility trees fall back to the value and announced "checkbox on").
 * RATIO / UI-02: Section C prints, for every gap, who is compared with whom and whether higher or lower is better.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import GrantBuilderClient, { SectionCContent } from '../components/grant-builder-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async () => ({ ok: false, status: 404, json: async () => { throw new Error('404'); } });
});

async function mount(el: React.ReactElement): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

/** accessible name by the accname order that matters here: aria-labelledby, aria-label, <label for>, wrapping <label> */
function nameOf(el: Element): string {
  const doc = el.ownerDocument;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = by.split(/\s+/).map((i) => doc.getElementById(i)?.textContent?.trim() ?? '').join(' ').trim();
    if (t) return t;
  }
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria;
  const id = el.getAttribute('id');
  if (id) {
    const lab = Array.from(doc.querySelectorAll('label')).find((l) => l.getAttribute('for') === id);
    if (lab?.textContent?.trim()) return lab.textContent.trim();
  }
  return el.closest('label')?.textContent?.trim() ?? '';
}

describe('A11Y-01: every grant-builder control is explicitly named', () => {
  let container: HTMLElement; let root: Root;
  beforeAll(async () => { ({ container, root } = await mount(<GrantBuilderClient />)); });
  afterAll(async () => { await act(async () => root.unmount()); container.remove(); });

  const checkboxes = () => Array.from(container.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));

  test('there are 32 checkboxes: 13 domains, 10 population groups, 4 export formats, 5 readiness items', () => {
    expect(checkboxes()).toHaveLength(32);
  });

  test('each checkbox has its own id, a <label for> pointing at it, and an aria-label equal to the visible label text start', () => {
    for (const cb of checkboxes()) {
      const id = cb.getAttribute('id');
      expect({ id: !!id }).toEqual({ id: true });
      const lab = container.querySelector(`label[for="${id}"]`);
      expect(lab).not.toBeNull();
      const aria = cb.getAttribute('aria-label') ?? '';
      expect(aria).not.toBe('');
      expect((lab as HTMLElement).textContent!.trim().startsWith(aria)).toBe(true); // WCAG 2.5.3: the name is contained in the visible label
    }
  });

  test('no checkbox keeps the default value "on", and ids are unique', () => {
    const cbs = checkboxes();
    for (const cb of cbs) expect(cb.getAttribute('value')).toBeTruthy();
    for (const cb of cbs) expect(cb.getAttribute('value')).not.toBe('on');
    const ids = cbs.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('every input, select, textarea and button has a non-empty accessible name', () => {
    const controls = Array.from(container.querySelectorAll('input:not([type=hidden]), select, textarea, button'));
    expect(controls.length).toBeGreaterThan(40);
    const unnamed = controls.filter((c) => c.tagName === 'BUTTON' ? !(c.textContent?.trim() || c.getAttribute('aria-label')) : !nameOf(c));
    expect(unnamed.map((c) => c.outerHTML.slice(0, 120))).toEqual([]);
  });

  test('the domain and population names are the visible labels', () => {
    const names = checkboxes().map(nameOf);
    for (const n of ['Education', 'Housing & Infrastructure', 'Child & Family Welfare', 'Nebraska State Average', 'Black/African American', 'Composite of groups of color (definition not published by the source)', 'Word Document (.docx)', 'GeoJSON (mapping)']) {
      expect(names).toContain(n);
    }
  });
});

describe('RATIO: Section C labels the direction', () => {
  const gaps = [
    { indicator_id: 'acs_poverty_rate', label: 'Poverty Rate', domain: 'economics', black: 40, white: 18.3, rate_ratio: 2.19, unit: 'percent_0_100', vintage: 'ACS 2020–2024', scope: 'statewide' as const, source: 'U.S. Census Bureau, American Community Survey 5-Year Estimates' },
    { indicator_id: 'acs_homeownership_rate', label: 'Homeownership Rate', domain: 'housing', black: 30, white: 66, rate_ratio: 0.45, unit: 'percent_0_100', vintage: 'ACS 2020–2024', scope: 'statewide' as const },
  ];
  test('each row names the groups, the direction and who fares worse', async () => {
    const { container, root } = await mount(
      <SectionCContent gaps={gaps} progLabel="HUD" compLabel="Black/African American, Nebraska State Average" scopeNotice={null} builtRaces={['Nebraska State Average', 'Black/African American']} />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('Black/African American rate is 2.19× the Nebraska State Average rate. Lower is better, so Black/African American fares worse.');
    expect(text).toContain('Black/African American rate is 0.45× the Nebraska State Average rate. Higher is better, so Black/African American fares worse.');
    expect(container.querySelectorAll('[data-gap-direction]')).toHaveLength(2);
    await act(async () => root.unmount()); container.remove();
  });
});
