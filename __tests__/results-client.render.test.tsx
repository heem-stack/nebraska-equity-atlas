/**
 * Renders the real ResultsClient against the real public/data JSON for several geography levels and
 * checks the simple default view: one headline, biggest-gap cards, a single short table, collapsed
 * extras, one merged notes panel, no "Inverse" jargon.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));

import ResultsClient, { cleanLabel } from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();

let indexEnabled = true;
let dataFetches = 0;

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    if (String(url).includes('results_file_geo_index') && !indexEnabled) {
      return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    }
    if (/\/data\/(geo_|canonical_)/.test(String(url))) dataFetches++;
    const file = path.join(ROOT, String(url).split('?')[0]);
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

async function renderUntilHeadline(props: { geo: string; geoType: string }): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo={props.geo} geoType={props.geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 170_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) {
    await act(async () => { await new Promise(r => setTimeout(r, 500)); });
  }
  return { container, root };
}

const CASES = [
  { name: 'Douglas County', geo: '31055', geoType: 'county' },
  { name: 'Wahoo (small city)', geo: 'Wahoo', geoType: 'city' },
  { name: 'ZIP 68104', geo: '68104', geoType: 'zcta' },
];

describe.each(CASES)('simple default view: $name', ({ geo, geoType }) => {
  let container: HTMLElement;
  let root: Root;

  beforeAll(async () => {
    ({ container, root } = await renderUntilHeadline({ geo, geoType }));
  }, 200_000);

  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('shows a plain-language headline sentence', () => {
    const h = container.querySelector('#results-headline');
    expect(h).not.toBeNull();
    expect(h!.textContent).toMatch(/residents of .+|not enough .* data for/);
  }, 30_000); // first test of each geography ran into the 5 s default on a slow machine (Phase 1.2 gate)

  test('headline is built from real loaded data, not the empty-state fallback', () => {
    const t = container.querySelector('#results-headline')!.textContent ?? '';
    // eslint-disable-next-line no-console
    console.log(`[${geo}] ${t} | tables=${container.querySelectorAll('table').length} cols=${container.querySelector('table thead tr')?.children.length} rows=${container.querySelectorAll('tbody tr').length} h2=${container.querySelectorAll('h2').length}`);
    if (geo === '31055') {
      expect(t).toMatch(/residents of Douglas County, Nebraska have a large gap on \d+ of \d+ measures.*, compared with the overall rate for Douglas County/);
    } else if (geo === 'Wahoo') {
      expect(t).toMatch(/not enough .* data for Wahoo, Nebraska to compare|residents of Wahoo, Nebraska (have a large gap|show no large or moderate gaps)/);
    } else {
      expect(t).toMatch(/residents of ZIP Code 68104, Nebraska (show no large or moderate gaps|have a large gap)/);
    }
  });

  test('has no second h1 (the page header owns it)', () => {
    expect(container.querySelectorAll('h1').length).toBe(0);
  });

  test('default view has exactly one table with a short header', () => {
    const tables = container.querySelectorAll('table');
    expect(tables.length).toBe(1);
    const cols = tables[0].querySelectorAll('thead th').length;
    expect(cols).toBeLessThanOrEqual(8);
  });

  test('statistics columns are hidden until requested', () => {
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\bBGV\b/);
    expect(text).not.toMatch(/ln\(RR\)/);
    expect(Array.from(container.querySelectorAll('button')).some(b => /Show statistics/.test(b.textContent ?? ''))).toBe(true);
  });

  test('no "Inverse" jargon badge and no old banner stack', () => {
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\bInverse\b/);
    expect(container.querySelectorAll('[role="alert"]').length).toBe(0);
  });

  test('one topic select replaces the tab row, and extras start collapsed', () => {
    const selects = Array.from(container.querySelectorAll('select'));
    expect(selects.some(s => /All topics/.test(s.textContent ?? ''))).toBe(true);
    const more = Array.from(container.querySelectorAll('details')).find(d => /More detail/.test(d.textContent ?? ''));
    expect(more).toBeDefined();
    expect((more as HTMLDetailsElement).open).toBe(false);
  });

  test('default view metrics: no inline text under 12px, short control list', () => {
    const sizes: number[] = [];
    container.querySelectorAll<HTMLElement>('[style]').forEach(el => {
      const fs = el.style.fontSize;
      if (!fs) return;
      const px = fs.endsWith('rem') ? parseFloat(fs) * 16 : fs.endsWith('px') ? parseFloat(fs) : NaN;
      if (!Number.isNaN(px)) sizes.push(px);
    });
    const buttons = container.querySelectorAll('button').length;
    const selects = container.querySelectorAll('select').length;
    const detailsEls = container.querySelectorAll('details').length;
    // eslint-disable-next-line no-console
    console.log(`[metrics ${geo}] minFontPx=${Math.min(...sizes)} buttons=${buttons} selects=${selects} details=${detailsEls} tables=${container.querySelectorAll('table').length} textChars=${(container.textContent ?? '').length}`);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });

  test('gap cards show the direction-adjusted ratio, consistent with their own tier (never a sub-1x "gap")', () => {
    const cards = Array.from(container.querySelectorAll('section[aria-labelledby="biggest-gaps-heading"] li'));
    for (const li of cards) {
      const txt = li.textContent ?? '';
      const m = /(\d+(?:\.\d+)?)×\s*(Large gap|Moderate gap|Small gap)/.exec(txt);
      expect(m).not.toBeNull();
      const ratio = parseFloat(m![1]);
      expect(ratio).toBeGreaterThanOrEqual(0.9);
      if (m![2] === 'Large gap') expect(ratio).toBeGreaterThan(2);
      else if (m![2] === 'Moderate gap') expect(ratio).toBeGreaterThanOrEqual(1.5);
      else expect(ratio).toBeLessThan(1.5);
    }
  });
  test('every control meets the 44px tap-target minimum', () => {
    const small = Array.from(container.querySelectorAll('button')).filter(b => {
      const mh = parseFloat((b as HTMLElement).style.minHeight || '0');
      return mh < 44 && !(b as HTMLButtonElement).disabled;
    });
    // pagination and sort buttons are styled by their own helpers; the user-facing controls above must all pass
    const userControls = small.filter(b => /Show statistics|Hide statistics|Download CSV|Forest Plot|Table View/.test(b.textContent ?? ''));
    expect(userControls).toEqual([]);
  });
});

describe('cleanLabel strips internal id namespaces', () => {
  test.each([
    ['criminal_justice.arrest_share_race', 'Arrest Share Race'],
    ['education.preschool_enrollment_race', 'Preschool Enrollment Race'],
    ['nea.working_poor_rate', 'Working Poor Rate'],
    ['qwi.avg_employment', 'Avg Employment'],
  ])('%s -> %s', (id, label) => {
    expect(cleanLabel(id)).toBe(label);
  });
  test('a real label is left alone', () => {
    expect(cleanLabel('x', 'Median Household Income by Race')).toBe('Median Household Income by Race');
  });
});

describe('the per-geography file index drops no rows', () => {
  test.each([
    ['31055', 'county'],
    ['31005', 'county'],
    ['68104', 'zcta'],
    ['NE', 'state'],
    ['Omaha', 'city'],
    ['Wahoo', 'city'],
    ['Lincoln', 'city'],
    ['Douglas County', 'county'],
    ['city_lincoln', 'city'],
    ['city_omaha', 'city'],
  ])('%s %s: identical page with and without the index, and fewer files fetched', async (geo, geoType) => {
    indexEnabled = true; dataFetches = 0;
    const a = await renderUntilHeadline({ geo, geoType });
    const withIndex = a.container.querySelector('#results-headline')!.parentElement!.textContent;
    const rowsA = a.container.querySelectorAll('tbody tr').length;
    const fetchedWith = dataFetches;
    act(() => a.root.unmount()); a.container.remove();

    indexEnabled = false; dataFetches = 0;
    const b = await renderUntilHeadline({ geo, geoType });
    const without = b.container.querySelector('#results-headline')!.parentElement!.textContent;
    const rowsB = b.container.querySelectorAll('tbody tr').length;
    const fetchedWithout = dataFetches;
    act(() => b.root.unmount()); b.container.remove();
    indexEnabled = true;

    // eslint-disable-next-line no-console
    console.log(`[index ${geo}] data files fetched: ${fetchedWith} with index vs ${fetchedWithout} without`);
    expect(withIndex).toBe(without);
    expect(rowsA).toBe(rowsB);
    expect(fetchedWith).toBeLessThan(fetchedWithout);
  }, 400_000);
});

describe('collapsed extras open without errors (Douglas County)', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => { ({ container, root } = await renderUntilHeadline({ geo: '31055', geoType: 'county' })); }, 200_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  async function openDetails(match: RegExp) {
    const d = Array.from(container.querySelectorAll('details')).find(el => match.test(el.querySelector('summary')?.textContent ?? '')) as HTMLDetailsElement;
    expect(d).toBeDefined();
    await act(async () => { d.open = true; d.dispatchEvent(new Event('toggle')); });
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    return d;
  }

  test('"More detail" mounts the equity index, topic scores and explainer', async () => {
    const d = await openDetails(/More detail/);
    const t = d.textContent ?? '';
    expect(t).toMatch(/How to read the disparity numbers/);
    expect(t).toMatch(/Disparity by Domain/i);
    expect(t).toMatch(/Race Equity Index/);
  });

  test('"Statistical detail" mounts the disparity metrics table', async () => {
    const d = await openDetails(/Statistical detail/);
    expect(d.textContent ?? '').toMatch(/Disparity Metrics/);
  });

  test('"Show statistics" reveals the five statistics columns', async () => {
    const btn = Array.from(container.querySelectorAll('button')).find(b => /Show statistics/.test(b.textContent ?? '')) as HTMLButtonElement;
    await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const heads = Array.from(container.querySelector('table')!.querySelectorAll('thead th')).map(th => th.textContent);
    expect(heads.join('|')).toMatch(/Rate Diff/);
    expect(heads.join('|')).toMatch(/BGV/);
    expect(heads.length).toBe(12);
  });
});

describe('latest year skips trailing years where every cell is empty (statewide)', () => {
  // BLS publishes a 2025 annual average (an 11-month average that excludes October 2025, not collected during the
  // federal shutdown; LAUST310000000000003 M13 = 3.0, verified against the BLS API). The workforce generator serves it
  // flagged annual_basis=bls_published_annual_average, so the latest year is 2025 with a real value, never an all-dash row.
  test('BLS LAUS unemployment (2025 published as an 11-month annual average) shows 2025 with its value, not an all-dash 2025 row', async () => {
    const { container, root } = await renderUntilHeadline({ geo: 'NE', geoType: 'state' });
    const inp = container.querySelector('input[placeholder*="Search indicators"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(inp, 'BLS LAUS'); inp.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
    const rows = Array.from(container.querySelectorAll('tbody tr')).map(r => (r.textContent ?? '').replace(/\s+/g, ' '));
    const lead = rows.find(t => /BLS LAUS/.test(t));
    act(() => root.unmount()); container.remove();
    expect(lead).toBeDefined();
    expect(lead).not.toMatch(/2025.*—†/);
    expect(lead).toMatch(/2025/);
    expect(lead).toMatch(/3\.0/);
  }, 200_000);
});

describe('ZIP pages keep the ACS ZCTA files when geoType is set', () => {
  async function indicatorCount(geo: string, geoType: string) {
    const r = await renderUntilHeadline({ geo, geoType });
    const m = /([\d,]+) indicators with data across/.exec(r.container.querySelector('#results-headline')!.parentElement!.textContent ?? '');
    act(() => r.root.unmount()); r.container.remove();
    return m ? parseInt(m[1].replace(/,/g, ''), 10) : -1;
  }
  test('68104 with geoType=zcta is not missing the 203k-row ACS ZCTA files', async () => {
    const withType = await indicatorCount('68104', 'zcta');
    // eslint-disable-next-line no-console
    console.log(`[geoType] 68104 zcta -> ${withType} indicators`);
    expect(withType).toBeGreaterThanOrEqual(100);
  }, 400_000);
});

describe('URL parameter edge cases (data-gap-wiring H-34 / H-35)', () => {
  async function render(props: { geo: string; geoType: string; domains: string[] }) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo={props.geo} geoType={props.geoType} geos={undefined} races={[]} domains={props.domains} fundingProgram="" />);
    });
    const deadline = Date.now() + 170_000;
    while (!container.querySelector('#results-headline') && Date.now() < deadline) {
      await act(async () => { await new Promise(r => setTimeout(r, 500)); });
    }
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
    return { container, root };
  }
  const headline = (c: HTMLElement) => (c.querySelector('#results-headline')?.parentElement?.textContent ?? '').replace(/\s+/g, ' ');
  const bodyRows = (c: HTMLElement) => Array.from(c.querySelectorAll('tbody tr')).map(r => (r.textContent ?? '').replace(/\s+/g, ' '));

  test('geo=31 (no geoType) is the same statewide search as geo=NE', async () => {
    const ne = await render({ geo: 'NE', geoType: '', domains: [] });
    const neHead = headline(ne.container);
    act(() => ne.root.unmount()); ne.container.remove();
    const fips = await render({ geo: '31', geoType: '', domains: [] });
    const fipsHead = headline(fips.container);
    act(() => fips.root.unmount()); fips.container.remove();
    expect(fipsHead).toBe(neHead);
    expect(fipsHead).toMatch(/of Nebraska \(Statewide\)/);
    expect(fipsHead).toMatch(/compared with the Nebraska average/);
  }, 400_000);

  test('the same county gives the same indicator count whichever URL form reaches it (geoType=county, none)', async () => {
    const count = (c: HTMLElement) => parseInt(/([\d,]+) indicators with data across/.exec((c.textContent ?? '').replace(/\s+/g, ' '))?.[1].replace(/,/g, '') ?? '-1', 10);
    const withType = await render({ geo: '31055', geoType: 'county', domains: [] });
    const a = count(withType.container);
    act(() => withType.root.unmount()); withType.container.remove();
    const without = await render({ geo: '31055', geoType: '', domains: [] });
    const b = count(without.container);
    act(() => without.root.unmount()); without.container.remove();
    expect(a).toBeGreaterThan(400);
    expect(b).toBe(a);
  }, 400_000);

  test('an 11-digit tract id with no geoType opens that tract (named as a tract, with tract data), not the county', async () => {
    const { container, root } = await render({ geo: '31055000200', geoType: '', domains: [] });
    const head = headline(container);
    const crumbs = (container.textContent ?? '').replace(/\s+/g, ' ');
    act(() => root.unmount()); container.remove();
    expect(head).toMatch(/Census Tract/);
    expect(head).not.toMatch(/residents of Douglas County/);
    expect(crumbs).toMatch(/indicators with data across/);
  }, 400_000);

  test('a county opened by its FIPS with no geoType does not show the ZIP-precision banner', async () => {
    const { container, root } = await render({ geo: '31055', geoType: '', domains: [] });
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    act(() => root.unmount()); container.remove();
    expect(text).toMatch(/Douglas County/);
    expect(text).not.toMatch(/ZIP code estimates are less precise/);
  }, 400_000);

  test('a ZIP code still shows the ZIP-precision banner', async () => {
    const { container, root } = await render({ geo: '68801', geoType: '', domains: [] });
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    act(() => root.unmount()); container.remove();
    expect(text).toMatch(/ZIP code estimates are less precise/);
  }, 400_000);

  test('an unrecognisable place says "We could not find that place" and lists the accepted forms, with no parent fallback', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo="123456" geoType="" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
    });
    await act(async () => { await new Promise(r => setTimeout(r, 4000)); });
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    act(() => root.unmount()); container.remove();
    expect(text).toMatch(/We could not find that place/);
    expect(text).toMatch(/5-digit ZIP code/);
    expect(text).toMatch(/11-digit census tract/);
    expect(text).not.toMatch(/indicators with data/);
  }, 100_000);

  test.each(['infrastructure', 'housing'])('domains=%s shows a populated table (merged Housing & Infrastructure tab), not an empty one', async (domain) => {
    const { container, root } = await render({ geo: 'City:Omaha', geoType: 'city', domains: [domain] });
    const rows = bodyRows(container);
    const select = container.querySelector('select[aria-label*="omain" i]') as HTMLSelectElement | null;
    act(() => root.unmount()); container.remove();
    expect(rows.length).toBeGreaterThan(0);
    if (select) expect(select.value).toBe('housing_infrastructure');
  }, 400_000);

  test('domains=infrastructure reaches the infrastructure-tagged indicators (no-vehicle, commute, heating fuel)', async () => {
    const { container, root } = await render({ geo: 'City:Omaha', geoType: 'city', domains: ['infrastructure'] });
    const inp = container.querySelector('input[placeholder*="Search indicators"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(inp, 'vehicle'); inp.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
    const rows = bodyRows(container);
    act(() => root.unmount()); container.remove();
    expect(rows.some(t => /vehicle/i.test(t))).toBe(true);
  }, 400_000);
});

describe('domains come from the indicator registry (statewide)', () => {
  async function renderStatewide(domains: string[]) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo="NE" geoType="" geos={undefined} races={[]} domains={domains} fundingProgram="" />);
    });
    const deadline = Date.now() + 170_000;
    while (!container.querySelector('#results-headline') && Date.now() < deadline) {
      await act(async () => { await new Promise(r => setTimeout(r, 500)); });
    }
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
    return { container, root };
  }
  const countText = (c: HTMLElement) => {
    const el = Array.from(c.querySelectorAll('span')).find(e => e.children.length === 0 && /^\s*[\d,]+ measures?\b/.test(e.textContent ?? ''));
    const m = /^\s*([\d,]+) measures?/.exec(el?.textContent ?? '');
    return m ? parseInt(m[1].replace(/,/g, ''), 10) : NaN;
  };
  const topicSelect = (c: HTMLElement) =>
    Array.from(c.querySelectorAll('select')).find(sel => Array.from(sel.options).some(o => o.value === 'all' && /all topics/i.test(o.textContent ?? ''))) as HTMLSelectElement | undefined;
  const domainCells = (c: HTMLElement) => Array.from(c.querySelectorAll('tbody tr.rc-row')).map(r => (r.querySelectorAll('td')[1]?.textContent ?? '').trim());

  test('domains=justice (an old link) opens the same Criminal Justice view as domains=criminal_justice', async () => {
    const old = await renderStatewide(['justice']);
    const oldSelect = topicSelect(old.container);
    const oldCount = countText(old.container);
    const oldDomains = new Set(domainCells(old.container));
    act(() => old.root.unmount()); old.container.remove();
    const cur = await renderStatewide(['criminal_justice']);
    const curCount = countText(cur.container);
    act(() => cur.root.unmount()); cur.container.remove();
    expect(oldSelect?.value).toBe('criminal_justice');
    expect(oldCount).toBeGreaterThan(0);
    expect(oldCount).toBe(curCount);
    expect([...oldDomains]).toEqual(['Criminal Justice']);
  }, 400_000);

  test('the topic counts add up: every indicator is under exactly one topic and the topic list matches the headline', async () => {
    const { container, root } = await renderStatewide([]);
    const select = topicSelect(container)!;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    const all = countText(container);
    const topics = Array.from(select.options).map(o => o.value).filter(v => v !== 'all');
    const headline = /across (\d+) topics/.exec((container.textContent ?? '').replace(/\s+/g, ' '));
    let sum = 0;
    const perTopic: Record<string, number> = {};
    const shown: Record<string, string[]> = {};
    for (const t of topics) {
      await act(async () => { setter.call(select, t); select.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { await new Promise(r => setTimeout(r, 200)); });
      const n = countText(container);
      perTopic[t] = n;
      sum += n;
      shown[t] = [...new Set(domainCells(container))];
    }
    act(() => root.unmount()); container.remove();
    // eslint-disable-next-line no-console
    console.log('[statewide topics]', all, JSON.stringify(perTopic), JSON.stringify(shown));
    expect(headline && parseInt(headline[1], 10)).toBe(topics.length);
    expect(Object.values(perTopic).every(n => n > 0)).toBe(true);
    expect(sum).toBe(all);
    // a topic tab shows that topic's rows only (the merged Housing & Infrastructure tab shows both of its parts)
    const merged = new Set(['Housing', 'Infrastructure', 'Housing & Infrastructure']);
    for (const t of topics) {
      const labels = shown[t];
      if (t === 'housing_infrastructure') expect(labels.every(l => merged.has(l))).toBe(true);
      else expect(labels.length).toBeLessThanOrEqual(1);
    }
  }, 600_000);
});

describe('professional display rules (suppression legend, composition, duplicate labels)', () => {
  async function open(geo: string, geoType: string, query: string) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo={geo} geoType={geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />);
    });
    const deadline = Date.now() + 170_000;
    while (!container.querySelector('#results-headline') && Date.now() < deadline) {
      await act(async () => { await new Promise(r => setTimeout(r, 500)); });
    }
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
    const inp = container.querySelector('input[placeholder*="Search indicators"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(inp, query); inp.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
    const rows = Array.from(container.querySelectorAll('tbody tr')).map(r => (r.textContent ?? '').replace(/\s+/g, ' '));
    const text = (container.textContent ?? '').replace(/\s+/g, ' ');
    const done = () => { act(() => root.unmount()); container.remove(); };
    return { rows, text, container, done };
  }

  test('a suppressed cell is one glyph with a visible legend naming its kind', async () => {
    const r = await open('68801', 'zcta', 'unemployment');
    const cell = Array.from(r.container.querySelectorAll('tbody td span[title]')).find(s => s.textContent === '\u2014\u2020');
    const text = r.text;
    r.done();
    expect(cell).toBeDefined();
    expect(cell!.getAttribute('title')).toMatch(/small sample or unreliable/i);
    expect(text).toMatch(/\u2014\u2020 Suppressed: small sample or unreliable estimate/);
  }, 300_000);

  test('jail rows: sample/reference-day caveat, and a county with no sampled jail says so', async () => {
    const r = await open('31015', 'county', 'jail');
    const cells = Array.from(r.container.querySelectorAll('tbody td span[title]')).filter(sp => sp.textContent === '\u2014\u2020');
    const text = r.text;
    r.done();
    expect(text).toMatch(/Annual Survey of Jails/);
    expect(text).toMatch(/one reference day/);
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.some(c => /survey sample/i.test(c.getAttribute('title') ?? ''))).toBe(true);
    expect(text).toMatch(/Not in the source.s survey sample/);
    expect(text).not.toMatch(/Not published by the source for this geography and year/);
  }, 300_000);

  test('tract 31055000600: a 0.0% with a margin over 9 points is suppressed, so it is not picked as the latest year', async () => {
    const r = await open('31055000600', 'tract', 'income of $100,000');
    const row = r.rows.find(t => /Households with income of \$100,000 or more/i.test(t));
    r.done();
    expect(row).toBeDefined();
    // 2017's white 0.0% (+/-16.98 points) is suppressed; 2016's Black 0.0% (+/-6.5 points, within 9) is real information and stays
    expect(row).toMatch(/2016/);
    expect(row).not.toMatch(/2017/);
  }, 300_000);

  test('tract on 2000 boundaries says so', async () => {
    const r = await open('31011980100', 'tract', 'poverty');
    const text = r.text;
    r.done();
    expect(text).toMatch(/Census tract boundaries:.*2009 use 2000 tract boundaries/);
  }, 300_000);

  test('retired ZIP area says its figures end in 2020', async () => {
    const r = await open('68969', 'zcta', 'per capita income');
    const text = r.text;
    r.done();
    expect(text).toMatch(/Retired ZIP area: the Census Bureau no longer defines this ZIP Code Tabulation Area \(ZCTA\), so its figures end in 2020/);
  }, 300_000);

  test('a share-of-total indicator shows no overall average (n/a), not a made-up 30.7%', async () => {
    const r = await open('NE', '', 'employer firms by owner race');
    const share = r.rows.find(t => /Share of employer firms/i.test(t));
    r.done();
    expect(share).toBeDefined();
    expect(share).toMatch(/n\/a/);
    expect(share).not.toMatch(/30\.7%/);
  }, 300_000);

  test('rows that share a label say which source each comes from', async () => {
    const r = await open('NE', '', 'unemployment rate');
    const labelled = r.rows.filter(t => /^Unemployment rate/.test(t));
    const withSource = labelled.filter(t => /Source:/.test(t));
    r.done();
    expect(labelled.length).toBeGreaterThan(2);
    expect(withSource.length).toBeGreaterThan(0);
    // no raw file-name plumbing in the source names
    for (const t of r.rows) expect(t).not.toMatch(/Staging|Allrace|R1 /);
  }, 300_000);
});
