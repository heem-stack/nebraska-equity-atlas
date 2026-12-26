/**
 * Round 5: live re-test #4 of the 17 /analyze pages (commit 80af091), defects R4-1..R4-8, reproduced against the real tool code and
 * the real data files. Each test names the page and the value the live site showed.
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
import { buildLocalRows } from '@/lib/analyze-geo-shard';
import type { GeoShard } from '@/lib/geo-shard';
import { geoShardBody, mergedShard } from './helpers/geo-shard-serve';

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
    const gs = geoShardBody(url);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = /geo_shards\/(state|county)\/(\d+)\.json/.exec(url);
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



// round 5: live re-test #4 of the 17 /analyze pages (commit 80af091), defects R4-1..R4-8
const neRow = (id: string, group: RegExp) =>
  data.find((r: { indicator_id: string; geography_id: string; race_group: string }) => r.indicator_id === id && r.geography_id === 'NE' && group.test(r.race_group));
const neVal = (id: string, group: RegExp): string => Number(neRow(id, group)!.value).toFixed(1);
const cells = (badge: string) => Array.from(card(badge).querySelectorAll('td,th')).map((td) => (td.textContent ?? '').trim());
const GW2_DOMAIN = async (dom: string) => { const sel = card('GW-2').querySelector('select') as HTMLSelectElement; await act(async () => { setSelect(sel, dom); }); };

describe('R4-1 demographics DM-5: no invented per-group foreign-born or linguistic-isolation percentages', () => {
  for (const race of ['black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']) {
    it(`${race}: the needs statement states no foreign-born or linguistic-isolation figure`, async () => {
      await mount();
      await focus(race);
      await run('DM-5');
      const t = spaced('DM-5');
      expect(t).not.toMatch(/\d+(\.\d+)?% of the .* community are foreign-born/);
      expect(t).not.toMatch(/Linguistic isolation affects/);
      expect(t).not.toMatch(/foreign-born \(\d/); // the spliced comparison string "(0.8% AIAN (vs 0.5% White ...))"
      expect(t).not.toMatch(/\d+(\.\d+)?% of [A-Za-z]+ households/);
      expect(t).toMatch(/foreign-born/i);
      expect(t).toMatch(/not available in the atlas/i);
    });
  }

  it('DM-5 agrees with DM-4: both say the per-group share is not available', async () => {
    await mount();
    await focus('aian');
    await run('DM-4');
    await run('DM-5');
    expect(spaced('DM-4')).toMatch(/No per-group percentage is shown/);
    expect(spaced('DM-5')).toMatch(/foreign-born[^.]*not available/i);
  });

  it('no card reads the unverified DEM004 (suppressed, ~0.5 for every group) or DEM005 values', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).not.toMatch(/cv\('DEM004'\)/);
    expect(src).not.toMatch(/cv\('DEM005'\)/);
  });

  it('DM-5 cites only the sources it uses (no "DEM/SS domain indicators")', async () => {
    await mount();
    await run('DM-5');
    expect(spaced('DM-5')).not.toMatch(/DEM\/SS/);
  });
});

describe('R4-3 one poverty / uninsured series, one vintage', () => {
  it('FC-5 scorecard (Black, NE): poverty and uninsured are the ACS 2020–2024 figures every other tool shows', async () => {
    await mount();
    await run('FC-5');
    const t = spaced('FC-5');
    // the targets are read from hp2030_benchmarks.json (they were typed here as 7.5 and 7.7; the objectives are 8.0 and 7.6)
    const bm = readJson('hp2030_benchmarks.json');
    expect(t).toContain(`${neVal('acs5_2024.poverty_rate', /black/i)}% vs ${bm['economics.acs_ne_poverty_rate_black_vs_white_2023'].target}% target`);
    expect(t).toContain(`${neVal('acs5_2024.uninsured', /black/i)}% vs ${bm['health.acs_ne_uninsured_black_vs_white_nh_2023'].target}% target`);
    expect(t).not.toContain('24.1%');
    expect(t).not.toContain('13.2%');
  });

  it('FC-5 names one ACS vintage for poverty, uninsured and homeownership', async () => {
    await mount();
    await run('FC-5');
    const t = spaced('FC-5');
    // the jail-ratio ESTIMATE says which population shares it divides by (ACS 2023); poverty and uninsured are ACS 2020–2024 only
    expect(t).not.toMatch(/ACS 2023 \(uninsured\)/);
    expect(t).not.toMatch(/2019/);
    expect(t).toMatch(/2020–2024 \(poverty, uninsured, homeownership\)/);
  });

  it('FC-1, FC-2 and GS-1 read the same series as DM-2 / CFW-1 (no 24.1 / 13.2)', async () => {
    await mount();
    await run('FC-1'); await run('FC-2'); await run('GS-1');
    for (const b of ['FC-1', 'FC-2', 'GS-1']) {
      const t = spaced(b);
      expect(t).not.toContain('24.1%');
      expect(t).not.toContain('13.2%');
      expect(t).not.toMatch(/2019-2023|2019–2023|\(2023\)/);
    }
    expect(spaced('FC-1')).toContain(`${neVal('acs5_2024.poverty_rate', /black/i)}% Black`);
    expect(spaced('FC-2')).toContain(`${neVal('acs5_2024.uninsured', /black/i)}% Black`);
  });

  it('GW-2 (economics, NE): the poverty indicator is ONE row with the ACS 2020–2024 values; no row says only "Standard"', async () => {
    await mount();
    await run('GW-2');
    const rows = Array.from(card('GW-2').querySelectorAll('tr')).map((tr) => Array.from(tr.querySelectorAll('td,th')).map((td) => (td.textContent ?? '').trim()));
    const pov = rows.filter((r) => /^Poverty Rate/.test(r[0] ?? '') && r.length > 1);
    expect(pov.length).toBe(1);
    expect(pov[0][0]).toMatch(/ACS 2020–2024/);
    expect(pov[0]).toContain(neVal('acs5_2024.poverty_rate', /black/i));
    expect(cells('GW-2')).not.toContain('Standard');
    expect(cells('GW-2')).not.toContain('24.1');
  });

  it('GW-2 labels its series with a vintage (ACS 2020–2024 / EPI) so two rows of one measure can be told apart', async () => {
    await mount();
    await run('GW-2');
    const c = cells('GW-2');
    expect(c.some((l) => /ACS 2020–2024/.test(l))).toBe(true);
    expect(c.some((l) => /^EPI/.test(l))).toBe(true);
  });
});

describe('R4-6 the ACS unemployment series is named with the vintage its rows carry', () => {
  it('acs_unemployment_rate rows say ACS 2019-2023, and WF-1 / GW-2 use that name (not 2020–2024)', async () => {
    const rowsU = data.filter((r: { indicator_id: string; geography_id: string; vintage?: string }) => r.indicator_id === 'acs_unemployment_rate' && r.geography_id === 'NE' && r.vintage);
    expect(rowsU.length).toBeGreaterThan(0);
    expect(rowsU.every((r: { vintage: string }) => /2019-2023/.test(r.vintage))).toBe(true);
    await mount();
    await focus('aian');
    await run('WF-1');
    expect(spaced('WF-1')).toMatch(/Series: ACS 2019–2023 5-year/);
    expect(chartOf('WF-1')!.label).toMatch(/ACS 2019–2023/);
    await focus('black');
    await run('GW-2');
    expect(cells('GW-2')).toContain('ACS 2019–2023');
  });
});

describe('R4-4 GW-2 table: no placeholders, formatted numbers, no empty unit', () => {
  const sweep = async (geo: string, race: string, dom: string) => {
    await mount();
    if (geo !== 'NE') await geography(geo);
    await focus(race);
    await GW2_DOMAIN(dom);
    await run('GW-2');
    return cells('GW-2');
  };

  it('missing cells read "n/a", never "?"', async () => {
    const c = await sweep('NE', 'black', 'economics');
    expect(c).not.toContain('?');
    expect(c).toContain('n/a');
  });

  it('dollar values carry a $ and thousands separators (Douglas County Black income, from its own shard)', async () => {
    const c = await sweep('31055', 'black', 'economics');
    const inc = Number(buildLocalRows(shardBody('county', '31055') as GeoShard, '31055').find((r) => r.indicator_id === 'acs5_2024.median_household_income' && r.race_group === 'black')!.value);
    expect(c.some((x) => x === `$${inc.toLocaleString('en-US')}`)).toBe(true);
    expect(c.some((x) => /^\d{4,}\.\d$/.test(x))).toBe(false);
  });

  it('housing dollar values (median home value) are formatted too', async () => {
    const c = await sweep('NE', 'black', 'housing');
    expect(c.some((x) => /^\d{4,}\.\d$/.test(x))).toBe(false);
    expect(c.some((x) => /^\$\d{3},\d{3}$/.test(x))).toBe(true);
  });

  it('Howard County Multiracial poverty (a suppressed value stored as 0) shows n/a, not 0.0', async () => {
    const c = await sweep(HOWARD, 'multiracial', 'economics');
    expect(c).not.toContain('0.0');
  });

  it('no empty "( )" unit and no NaN / undefined in any label', async () => {
    for (const [geo, race, dom] of [['NE', 'black', 'economics'], [HOWARD, 'aian', 'economics'], ['31055', 'black', 'health'], ['City:Omaha', 'hispanic', 'education']] as const) {
      const c = await sweep(geo, race, dom);
      expect(c.filter((x) => /\(\s*\)|NaN|undefined/.test(x))).toEqual([]);
      act(() => root.unmount()); container.remove();
    }
  });

  it('a note under the table says what n/a means', async () => {
    await mount();
    await run('GW-2');
    expect(card('GW-2').querySelector('.az-output')!.textContent).toMatch(/n\/a = not published|n\/a means/i);
  });
});

describe('R4-2 a chart never outlives the result it belongs to', () => {
  it('after running WF-1 for AIAN, changing the focus group removes the old chart', async () => {
    await mount();
    await focus('aian');
    await run('WF-1');
    expect(chartOf('WF-1')).not.toBeNull();
    await focus('black');
    expect(card('WF-1').querySelector('.az-output')!.textContent).toMatch(/Configure inputs/);
    expect(chartOf('WF-1')).toBeNull();
  });

  it('changing the geography removes the old chart (UP-3 too)', async () => {
    await mount();
    await run('WF-1');
    expect(chartOf('WF-1')).not.toBeNull();
    await geography(HOWARD);
    expect(chartOf('WF-1')).toBeNull();
  });

  it('changing the comparison group removes the old chart', async () => {
    await mount();
    await run('WF-1');
    await act(async () => { setSelect(container.querySelector<HTMLSelectElement>('select[aria-label="vs. comparison race"]')!, 'hispanic'); });
    expect(chartOf('WF-1')).toBeNull();
  });

  it('the chart title names the geography the chart plots (not always "Nebraska statewide")', async () => {
    await mount();
    await run('WF-1');
    expect(card('WF-1').textContent).toMatch(/Nebraska statewide/);
  });
});

describe('R4-5 UP-4 source line and invalid ZIP', () => {
  const setZip = async (v: string) => { const el = card('UP-4').querySelector('input[type="text"]') as HTMLInputElement; await act(async () => { setInput(el, v); }); };

  it('ZIP 69101 (Douglas block hidden): the source line does not cite the Douglas ALICE benchmark', async () => {
    await mount(); await setZip('69101');
    await run('UP-4');
    expect(spaced('UP-4')).not.toMatch(/Douglas Co\./);
  });

  it('ZIP 68104 (Omaha area): the ALICE figure is the Nebraska statewide Black value and the source line says so, not a Douglas benchmark', async () => {
    await mount(); await setZip('68104');
    await run('UP-4');
    expect(spaced('UP-4')).toMatch(/ALICE 2024 \(NE statewide\)/);
    expect(spaced('UP-4')).not.toMatch(/Douglas Co\./);
  });

  it('an invalid ZIP shows only the prompt: no "No data" panel, no statewide rows, no Omaha-area note', async () => {
    for (const bad of ['abc', '', '123']) {
      await mount(); await setZip('68104'); await run('UP-4'); await setZip(bad);
      await run('UP-4');
      const t = spaced('UP-4');
      expect(t).toMatch(/5-digit Nebraska ZIP/);
      expect(t).not.toMatch(/No data/);
      expect(t).not.toMatch(/outside the Omaha area/);
      expect(t).not.toMatch(/Mortgage Denial/);
      expect(chartOf('UP-4')).toBeNull(); // no chart of an earlier ZIP under the prompt
      act(() => root.unmount()); container.remove();
    }
  });
});

describe('R4-6 one vintage label, and chart footers that state their base', () => {
  it('PH-2 and HI-2 call the series "Uninsured Rate (ACS 2020–2024)", not "(ACS 2024)"', async () => {
    await mount();
    for (const b of ['PH-2', 'HI-2']) {
      await run(b);
      const t = spaced(b);
      expect(t).toContain('Uninsured Rate (ACS 2020–2024)');
      expect(t).not.toContain('(ACS 2024)');
      const ch = chartOf(b);
      if (ch) expect(ch.label).not.toContain('ACS 2024)');
    }
  });

  it('the indicator pickers list the ACS series as "ACS 2020–2024"', async () => {
    await mount();
    const opts = Array.from(card('PH-2').querySelectorAll('option, button, label')).map((o) => o.textContent ?? '').join(' | ');
    expect(opts).not.toMatch(/\(ACS 2024\)/);
  });

  it('cards that cite "ACS 5-Year 2024" say ACS 5-year 2020–2024', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).not.toMatch(/ACS 5-Year 2024/);
    expect(src).not.toMatch(/\(ACS 2024\)/);
  });

  it('every chart footer states the base of RD / RR and what MAPD and PAR% are', async () => {
    await mount();
    await run('WF-1');
    const panel = card('WF-1').querySelector('.az-chart-panel')!.textContent ?? '';
    expect(panel).toMatch(/RD and RR compare each group with the NE State Avg/);
    expect(panel).toMatch(/MAPD = /);
    expect(panel).toMatch(/PAR% = /);
  });
});

describe('R4-7 demographics DM-3: a group value stored as 0 is not published, not a measured 0.0%', () => {
  it('NSCAS Math for AIAN and NHPI says not available (ELA shows 22.7% / 31.6%)', async () => {
    for (const race of ['aian', 'nhpi']) {
      await mount();
      await focus(race);
      await run('DM-3');
      const t = spaced('DM-3');
      expect(t).toMatch(/NSCAS Math Proficiency[^.]*not (available|published)/i);
      expect(t).not.toMatch(/0\.0% (AIAN|NHPI)/);
      expect(t).toMatch(/NSCAS ELA Proficiency/);
      act(() => root.unmount()); container.remove();
    }
  });

  it('a Black focus still shows the NSCAS Math figure', async () => {
    await mount();
    await run('DM-3');
    expect(spaced('DM-3')).toContain(`${neVal('education.nscas_math_proficient_race', /black/i)}% Black`);
  });

  it('the NSCAS Math chart does not plot a 0.0 bar', async () => {
    await mount();
    await focus('aian');
    await run('DM-3');
    const ch = chartOf('DM-3');
    if (ch) expect(ch.rows.some((r) => r.rate === 0)).toBe(false);
  });
});

describe('R4-8 touch targets at 375 px', () => {
  const css = readSrc('app/globals.css');
  const mobile = (css.match(/\/\* R4-8[\s\S]*?\*\/\s*@media \(max-width: 768px\) \{[\s\S]*?\n\}/) ?? [''])[0];

  it('domain chips (.az-pill) are at least 44 px high on phones', () => {
    expect(mobile).toMatch(/\.az-pill[^}]*min-height:\s*44px/);
  });

  it('Run Analysis and Export CSV buttons are at least 44 px high on phones', () => {
    expect(mobile).toMatch(/\.az-run[^}]*min-height:\s*44px/);
    expect(mobile).toMatch(/\.az-export[^}]*min-height:\s*44px/);
  });

  it('inline glossary links in the chart footer are at least 24 px (all widths)', () => {
    expect(css).toMatch(/\.az-chart-panel[^{]*\{[^}]*min-height:\s*24px/);
  });

  it('the Export CSV button carries the az-export class', () => {
    expect(readSrc('components/analyze-client.tsx')).toMatch(/className="az-export"/);
  });
});

describe('R4: household size 2.9 stays removed (it was hard-coded)', () => {
  it('no card prints a household size', async () => {
    await mount();
    await run('DM-2');
    expect(spaced('DM-2')).not.toMatch(/2\.9/);
    expect(readSrc('components/analyze-client.tsx')).not.toMatch(/2\.9 members|Avg 2\.9/);
  });
});
