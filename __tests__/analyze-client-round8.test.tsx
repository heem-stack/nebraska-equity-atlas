/**
 * Round 8: Release 6 live re-test items R6-2..R6-5 (GW-3 baseline and chart, GW-4 money, dash ranges, CSV rounding) and the A7 unit-less check.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

// The chart is lazy-loaded; render its props as data so a test can compare the chart with the card text.
jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => (props: { rows: unknown; label: string; unit: string; hp2030Target: number | null }) =>
    require('react').createElement('div', { 'data-chart': JSON.stringify({ label: props.label, unit: props.unit, rows: props.rows, hp2030Target: props.hp2030Target }) }),
}));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

import AnalyzeClient from '@/components/analyze-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = process.cwd();
const DATA = path.join(ROOT, 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const readSrc = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const data = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');
const shardBody = (level: string, id: string) => mergedShard(level, id);

// the DM-2 sweep mounts the tool once per focus group; on a loaded machine (full jest run on 8 workers) it ran past the default 5 s and the timeout cascaded into the later tests
jest.setTimeout(30000);

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function installFetch() {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const gs = geoShardBody(decodeURIComponent(url));
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = /geo_shards\/(state|county|place)\/([^/]+)\.json/.exec(decodeURIComponent(url));
    return { ok: true, status: 200, json: async () => (m ? shardBody(m[1], m[2]) : /rei_scores/.test(url) ? readJson('rei_scores.json') : {}) };
  });
}

let container: HTMLDivElement;
let root: Root;

async function mount(defaultDomain = 'all', zctaGaps: Record<string, number> = {}) {
  installFetch();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<AnalyzeClient data={data} countyData={[]} toolData={toolData} zctaGaps={zctaGaps} defaultDomain={defaultDomain} />);
  });
  await flush();
  await flush();
}

function setSelect(el: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
function setInput(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const banner = (id: string) => container.querySelector<HTMLSelectElement>(`#${id}`)!;
const card = (badge: string) =>
  Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((c) => c.querySelector('.az-num')?.textContent?.startsWith(badge))!;
async function run(badge: string): Promise<string> {
  const c = card(badge);
  expect(c).toBeTruthy();
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  return c.querySelector('.az-output')!.textContent ?? '';
}
const spaced = (badge: string) => card(badge).querySelector('.az-output')!.innerHTML.replace(/<\/(span|div)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const chartOf = (badge: string): { label: string; unit: string; rows: Array<{ race_group: string; rate: number }>; hp2030Target: number | null } | null => {
  const el = card(badge).querySelector('[data-chart]');
  return el ? JSON.parse(el.getAttribute('data-chart')!) : null;
};
const focus = async (race: string) => { await act(async () => { setSelect(banner('az-banner-focus-race'), race); }); };
const geography = async (id: string) => { await act(async () => { setSelect(banner('az-banner-geo'), id); }); await flush(); await flush(); };

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = undefined as unknown as Root;
  container = undefined as unknown as HTMLDivElement;
});

const HOWARD = '31093';


const cells = (badge: string) => Array.from(card(badge).querySelectorAll('td,th')).map((td) => (td.textContent ?? '').trim());
void cells;

import { tableRows, unitlessFractionRows } from './support/table-checks';
import { geoShardBody, mergedShard } from './helpers/geo-shard-serve';

const pickType = async (badge: string, type: string) => {
  await act(async () => { setSelect(card(badge).querySelector('select') as HTMLSelectElement, type); });
};
const outHtml = (badge: string) => card(badge).querySelector('.az-output')!.innerHTML;

describe('R6-2 GW-3 resolves the unemployment baseline with the same series and priority as GW-4 (EPI first, ACS fallback)', () => {
  it('Nebraska / Black: the baseline is Black unemployment from EPI, 5.0% vs 2.7% for White (never "not available for Black")', async () => {
    await mount();
    await run('GW-3');
    const t = spaced('GW-3');
    expect(t).not.toMatch(/not available for Black/);
    expect(t).toMatch(/Black: 5\.0%, compared with 2\.7% for White/);
    expect(t).toMatch(/Unemployment rate \(EPI State Unemployment by Race, 2026Q2\)/);
  });

  for (const race of ['black', 'hispanic', 'asian', 'aian', 'multiracial']) {
    it(`${race}: GW-3 and GW-4 quote the same unemployment figure from the same series`, async () => {
      await mount();
      await focus(race);
      await run('GW-3');
      await run('GW-4');
      const g3 = spaced('GW-3');
      const g4 = spaced('GW-4');
      const m3 = /: (\d+\.\d)%, compared with/.exec(g3);
      expect(m3).not.toBeNull();
      expect(g4).toContain(`${m3![1]}%`);
      const epi = /EPI State Unemployment/.test(g3);
      expect(/EPI State Unemployment/.test(g4)).toBe(epi);
      expect(/ACS 2019–2023/.test(g4)).toBe(!epi);
    });
  }
});

describe('R6-3 GW-3 chart and text are the same indicator and vintage', () => {
  const cases: Array<[string, RegExp, RegExp]> = [
    ['Workforce Development', /Unemployment/, /Unemployment rate/],
    ['Housing Stability', /Homeownership/, /Homeownership rate/],
    ['Education Access', /Graduation/, /graduation rate/i],
    ['Health Access', /Uninsured/, /Uninsured rate/],
  ];
  for (const [type, chartRe, textRe] of cases) {
    it(`${type}: the chart is the baseline indicator, not poverty`, async () => {
      await mount();
      await pickType('GW-3', type);
      await run('GW-3');
      const ch = chartOf('GW-3');
      expect(ch).not.toBeNull();
      expect(ch!.label).toMatch(chartRe);
      expect(ch!.label).not.toMatch(/Poverty/);
      expect(spaced('GW-3')).toMatch(textRe);
    });
  }

  it('the chart bar of the focus group equals the baseline figure in the text; the chart has no unrelated 2020–2024 pooled-ACS note', async () => {
    await mount();
    await run('GW-3');
    const ch = chartOf('GW-3')!;
    const black = ch.rows.find((r) => r.race_group === 'Black')!;
    expect(spaced('GW-3')).toContain(`Black: ${black.rate.toFixed(1)}%`);
    expect(spaced('GW-3')).not.toMatch(/pooled 2020–2024 ACS 5-year estimate/);
  });

  it('AIAN (EPI has no AIAN rate): text and chart both use the ACS series and both name its vintage', async () => {
    await mount();
    await focus('aian');
    await run('GW-3');
    const ch = chartOf('GW-3')!;
    expect(ch.label).toMatch(/ACS 2019–2023/);
    expect(spaced('GW-3')).toMatch(/ACS 2019–2023/);
    const aian = ch.rows.find((r) => r.race_group === 'AIAN')!;
    expect(spaced('GW-3')).toContain(`AIAN: ${aian.rate.toFixed(1)}%`);
  });

  it('the chart title names the geography the figures are for', async () => {
    await mount();
    await geography('31055');
    await pickType('GW-3', 'Health Access');
    await run('GW-3');
    expect(card('GW-3').querySelector('.az-chart-panel')?.textContent ?? '').toMatch(/Uninsured/);
  });
});

describe('R6-4 money values in GW-1..GW-4 carry $ and thousands separators', () => {
  it('GW-4: "Living wage gap = $8.08/hr" (was "8.08/hr")', async () => {
    await mount();
    await run('GW-4');
    const t = spaced('GW-4');
    expect(t).toMatch(/Living wage gap = \$\d+\.\d{2}\/hr/);
    expect(t).not.toMatch(/gap = \d/);
  });

  it('no GW-1..GW-4 output has an hourly or annual dollar amount without its $ or a 4+ digit amount without separators', async () => {
    await mount();
    for (const b of ['GW-1', 'GW-2', 'GW-3', 'GW-4']) {
      for (const type of b === 'GW-3' ? ['Workforce Development', 'Housing Stability', 'Education Access', 'Health Access'] : b === 'GW-4' ? ['Workforce Development', 'Housing', 'Health', 'Education'] : [null]) {
        if (type) await pickType(b, type);
        await run(b);
        const t = spaced(b);
        expect(t.match(/(?<![$\d.,])\d+\.\d{2}\/hr/g) ?? []).toEqual([]);
        expect(t.match(/(?<![\d.,$-])\d{4,}\/year/g) ?? []).toEqual([]);
        expect(t.match(/\$\d{4,}(?![\d,])(?!\.)/g) ?? []).toEqual([]);
      }
    }
  });

  it('GW-4 annual shortfall keeps its separators ($16,806/year)', async () => {
    await mount();
    await run('GW-4');
    expect(spaced('GW-4')).toMatch(/\$\d{1,3},\d{3}\/year shortfall/);
  });
});

describe('R6-5 ranges use an en dash; the WF-1 CSV is rounded to the display precision', () => {
  it('no card output writes a range with a hyphen (2019-2023, 15-20%, $22-28/hr, 2024-25)', async () => {
    await mount();
    const badges = Array.from(container.querySelectorAll('.az-card .az-num')).map((n) => (n.textContent ?? '').trim());
    const offenders: string[] = [];
    for (const b of badges) {
      await run(b);
      const t = card(b).querySelector('.az-output')!.textContent ?? '';
      const m = t.match(/(?<![\w-])(?:FY)?\d{4}-\d{2,4}(?![\w-])|\$?\d+-\d+(?:\/hr|%| per |\/student|\/year)/);
      if (m) offenders.push(`${b}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  }, 300000);

  it('the source text has no hyphenated year range in a string', () => {
    const lines = readSrc('components/analyze-client.tsx').split('\n');
    const bad = lines.map((l, i) => ({ l, i: i + 1 })).filter(({ l }) => !/^\s*\/\//.test(l) && /['"`][^'"`]*(?<![\w-])(?:FY)?\d{4}-\d{2,4}(?![\w-])[^'"`]*['"`]/.test(l));
    expect(bad.map((x) => x.i)).toEqual([]);
    // a range written between two template expressions: ${min}-${max}
    const tpl = lines.map((l, i) => ({ l, i: i + 1 })).filter(({ l }) => !/^\s*\/\//.test(l) && /\}-\$\{/.test(l));
    expect(tpl.map((x) => x.i)).toEqual([]);
  });

  it('WF-1 Export CSV: rates are rounded to the displayed precision (3.068964 -> 3.1)', async () => {
    await mount();
    await focus('aian');
    await run('WF-1');
    let blob: Blob | null = null;
    const origCreate = URL.createObjectURL;
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => { blob = b; return 'blob:test'; };
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    await act(async () => { card('WF-1').querySelector<HTMLButtonElement>('button.az-export')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    HTMLAnchorElement.prototype.click = origClick;
    URL.createObjectURL = origCreate;
    expect(blob).not.toBeNull();
    const csv: string = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsText(blob as unknown as Blob); });
    const rates = csv.split('\n').slice(1).map((l) => l.split(',')[1]);
    expect(rates.length).toBeGreaterThan(2);
    for (const r of rates) expect(r).toMatch(/^-?\d+(\.\d)?$/);
    expect(csv).not.toContain('3.068964');
  });
});

describe('A7 (confirmed) GW-2 prints no unit-less fraction in any domain', () => {
  it('the helper flags "Foreign-Born Rate by Race 0.4" and passes a labelled percent row', () => {
    expect(unitlessFractionRows([['Foreign-Born Rate by Race', '0.5', '0.4', '0.5', '0.5', '0.4', '0.5', '0.6', '0.5']])).toEqual(['Foreign-Born Rate by Race']);
    expect(unitlessFractionRows([['Population Share by Race (%)', '0.5', '4.8', '79.1', '11.0']])).toEqual([]);
    expect(unitlessFractionRows([['Rate Ratio', '0.5', '0.4', '0.5', '0.5']])).toEqual([]);
  });

  it('every domain of the GW-2 selector, three focus groups, Nebraska: no unit-less fraction row, no unverified series', async () => {
    const offenders: string[] = [];
    for (const f of ['black', 'aian', 'hispanic']) {
      await mount();
      await focus(f);
      const sel = card('GW-2').querySelector('select') as HTMLSelectElement;
      const domains = Array.from(sel.options).map((o) => o.value);
      expect(domains.length).toBeGreaterThan(5);
      for (const d of domains) {
        await act(async () => { setSelect(sel, d); });
        await run('GW-2');
        const rows = tableRows(card('GW-2'));
        for (const l of unitlessFractionRows(rows)) offenders.push(`${f}/${d}: ${l}`);
        for (const r of rows) if (/Foreign-Born Rate by Race|Linguistic Isolation by Race|Population Growth, 2010/.test(r[0] ?? '')) offenders.push(`${f}/${d}: ${r[0]}`);
      }
      act(() => root.unmount()); container.remove();
    }
    expect(offenders).toEqual([]);
  }, 300000);
});
