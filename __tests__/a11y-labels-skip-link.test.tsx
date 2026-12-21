/**
 * Accessibility contract (WCAG 1.3.1 / 4.1.2 / 2.4.1):
 *  G1 every select and text input on Compare, Trends and the Analyze tool pages has an accessible name that matches its
 *     visible label (a <label for>, an aria-label or an aria-labelledby that resolves to text);
 *  G2 the first focusable element on every page is a "Skip to main content" link whose target is the page's single
 *     <main> landmark (id="main-content"), with no second main nested.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import CompareClient from '../app/analyze/compare/compare-client';
import TrendsClient from '../app/analyze/trends/trends-client';
import AnalyzeClient from '../components/analyze-client';
import type { IndicatorRow } from '../lib/types';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.resolve(__dirname, '..');
const REGISTRY = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8'));
beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    if (String(url).includes('indicator_registry')) return { ok: true, status: 200, json: async () => REGISTRY };
    return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
  };
});

const row = (over: Partial<IndicatorRow>): IndicatorRow => ({
  indicator_id: 'acs_mhi_allrace_zcta', domain: 'economics', geography_id: '68801', race_group: 'black', value: 40000,
  year: 2023, vintage_year: 2023, label: 'Median household income', unit: 'usd', ...over,
} as IndicatorRow);

async function mount(el: React.ReactElement): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  return { container, root };
}

/** The accessible name of a form control: label[for], wrapping label, aria-label, aria-labelledby. '' = unnamed. */
function accessibleName(el: Element, doc: Document): string {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = by.split(/\s+/).map(id => doc.getElementById(id)?.textContent?.trim() ?? '').join(' ').trim();
    if (t) return t;
  }
  const id = el.getAttribute('id');
  if (id) {
    const lab = Array.from(doc.querySelectorAll('label')).find(l => l.getAttribute('for') === id);
    if (lab?.textContent?.trim()) return lab.textContent.trim();
  }
  const wrap = el.closest('label');
  return wrap?.textContent?.trim() ?? '';
}
const controls = (c: HTMLElement) => Array.from(c.querySelectorAll('select, input:not([type=hidden]):not([type=checkbox]):not([type=radio])'));
const names = (c: HTMLElement) => controls(c).map(e => accessibleName(e, document));

describe('G1 form controls are named by their visible label', () => {
  const data = [row({}), row({ race_group: 'white', value: 60000 }), row({ geography_id: '68802', value: 41000 })];

  it('Compare: Domain, Indicator, Geography A and Geography B', async () => {
    const { container, root } = await mount(<CompareClient data={data} geoNames={{ '68801': 'ZIP 68801', '68802': 'ZIP 68802' }} />);
    expect(controls(container)).toHaveLength(4);
    expect(names(container)).toEqual(['Domain', 'Indicator', 'Geography A', 'Geography B']);
    await act(async () => root.unmount()); container.remove();
  });

  it('Trends: Domain and Indicator', async () => {
    const { container, root } = await mount(<TrendsClient data={data} />);
    expect(names(container)).toEqual(['Domain', 'Indicator']);
    await act(async () => root.unmount()); container.remove();
  });

  it('Analyze tool pages: the geography, year and race pickers and every tool input are named', async () => {
    const { container, root } = await mount(<AnalyzeClient data={data} toolData={{} as never} zctaGaps={{}} defaultDomain="all" />);
    const found = names(container);
    expect(found.length).toBeGreaterThanOrEqual(4);
    for (const lab of ['Geography:', 'Year:', 'Focus Race:']) expect(found).toContain(lab);
    expect(found).toContain('vs. comparison race');
    expect(found.filter(n => !n)).toEqual([]); // no unnamed control anywhere on the page
    await act(async () => root.unmount()); container.remove();
  });

  it('Analyze tool inputs: each tool\'s label is tied to its control, and two fields in one tool get distinct ids', async () => {
    const { container, root } = await mount(<AnalyzeClient data={data} toolData={{} as never} zctaGaps={{}} defaultDomain="economics" />);
    const fields = Array.from(container.querySelectorAll('.az-field'));
    for (const f of fields) {
      const lab = f.querySelector('label')!;
      const target = lab.getAttribute('for');
      expect(target).toBeTruthy();
      expect(f.querySelector(`[id="${target}"]`)).not.toBeNull();
    }
    const ids = controls(container).map(e => e.getAttribute('id')).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    await act(async () => root.unmount()); container.remove();
  });
});

describe('G2 skip link and single main landmark', () => {
  const layout = fs.readFileSync(path.join(ROOT, 'app', 'layout.tsx'), 'utf8');

  it('the root layout renders the skip link as the first child of <body>, before the banner and nav', () => {
    const body = layout.slice(layout.indexOf('<body>'));
    expect(body).toMatch(/<body>\s*<a className="skip-link" href="#main-content">Skip to main content<\/a>\s*<GovBanner \/>/);
  });

  it('the skip link is hidden until focused (never display:none, which would remove it from the tab order)', () => {
    const css = fs.readFileSync(path.join(ROOT, 'app', 'globals.css'), 'utf8');
    const rule = css.slice(css.indexOf('.skip-link {'), css.indexOf('}', css.indexOf('.skip-link {')));
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(css).toMatch(/\.skip-link:focus\s*\{[^}]*top:/);
  });

  function routeFiles(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) routeFiles(p, out);
      else if (/^(page|error|not-found)\.tsx$/.test(e.name)) out.push(p);
    }
    return out;
  }

  it('every route that renders a <main> gives it id="main-content" exactly once, and none nests a second main', () => {
    const files = routeFiles(path.join(ROOT, 'app'));
    const withMain = files.filter(f => /<main[\s>]/.test(fs.readFileSync(f, 'utf8')));
    expect(withMain.length).toBeGreaterThanOrEqual(30);
    for (const f of withMain) {
      const src = fs.readFileSync(f, 'utf8');
      const opens = src.match(/<main[\s>][^>]*>?/g) ?? [];
      expect({ f: path.relative(ROOT, f), mains: opens.length }).toEqual({ f: path.relative(ROOT, f), mains: 1 });
      expect({ f: path.relative(ROOT, f), ok: /<main\s+id="main-content"/.test(src) || /<main\s*\n\s*id="main-content"/.test(src) })
        .toEqual({ f: path.relative(ROOT, f), ok: true });
    }
  });

  it('keeps the SEO contract on /results: one h1 and the server-rendered summary section', () => {
    const src = fs.readFileSync(path.join(ROOT, 'app', 'results', 'page.tsx'), 'utf8')
      .split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n'); // ignore comment lines that mention <h1>
    expect(src).toContain('id="results-seo-summary"');
    expect((src.match(/<h1[\s>]/g) ?? []).length).toBe(1);
  });
});
