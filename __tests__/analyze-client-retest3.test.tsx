/**
 * Live re-test #3 of the /analyze domain pages (commit f7de6dc): defects N-1..N-9, reproduced against the real tool code and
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

describe('N-1 workforce-development WF-1: the chart plots what the text states, in every geography', () => {
  it('Howard County, AIAN focus after a Black run: the chart is rebuilt from the same ACS series (no stale EPI chart)', async () => {
    await mount();
    await geography(HOWARD);
    await run('WF-1'); // Black focus, EPI series: leaves an EPI chart behind
    await focus('aian');
    const text = await run('WF-1');
    const ch = chartOf('WF-1');
    expect(ch).not.toBeNull();
    expect(ch!.label).toMatch(/ACS/);
    const aian = ch!.rows.find((r) => r.race_group === 'AIAN');
    expect(aian).toBeTruthy();
    expect(text).toContain(`${aian!.rate.toFixed(1)}%`);
    const white = ch!.rows.find((r) => r.race_group === 'White');
    expect(spaced('WF-1')).toContain(`${white!.rate.toFixed(1)}% White`);
    const ne = ch!.rows.find((r) => r.race_group === 'NE State Avg');
    expect(spaced('WF-1')).toContain(`${ne!.rate.toFixed(1)}% NE Avg`);
  });

  it('a chart is never left over from an earlier focus group: when the new run has no chartable series the old chart is removed', async () => {
    const src = readSrc('components/analyze-client.tsx');
    // out() must clear the stale chart when it cannot build a new one
    expect(src).toMatch(/delete next\[id\]|setChartData\(prev => \{ const next = \{ \.\.\.prev \}; delete next\[id\]/);
  });

  it('NE statewide AIAN run still plots AIAN (regression of the re-test #2 fix)', async () => {
    await mount();
    await focus('aian');
    await run('WF-1');
    expect(chartOf('WF-1')!.rows.some((r) => r.race_group === 'AIAN')).toBe(true);
  });
});

describe('N-2 / N-3 demographics DM-2: poverty and household figures come from the loaded ACS data', () => {
  it('Hispanic focus: poverty 16.4% vs White 8.4% and NE 10.6%, never the stale 22.0% / 7.0% / 12.0% rows', async () => {
    await mount();
    await focus('hispanic');
    await run('DM-2');
    const t = spaced('DM-2');
    expect(t).toContain('16.4% Hispanic');
    expect(t).toContain('8.4% White');
    expect(t).toContain('10.6% NE Avg');
    expect(t).not.toContain('22.0%');
    expect(t).not.toMatch(/7\.0% White/);
    expect(t).not.toMatch(/12\.0% NE Avg/);
  });

  it('the row is labelled with what it holds (all-ages poverty), not "Children in Poverty"', async () => {
    await mount();
    await focus('hispanic');
    await run('DM-2');
    const t = spaced('DM-2');
    expect(t).not.toMatch(/Children in Poverty/);
    expect(t).toMatch(/Poverty Rate \(all ages\)/);
    expect(t).toMatch(/under-18 poverty rate by race is not in the atlas/i);
  });

  it('no invented per-group figures: no household size, youth share or age estimate for any focus group', async () => {
    for (const race of ['black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'white']) {
      await mount();
      await focus(race);
      await run('DM-2');
      const t = spaced('DM-2');
      expect(t).not.toMatch(/2\.9 members/);
      expect(t).not.toMatch(/~\d/);
      expect(t).not.toMatch(/Youth \(Under 18\) Share/);
      expect(t).not.toMatch(/Poverty Rate \(all ages\)[^.]*(22\.0|42)/);
      act(() => root.unmount()); container.remove();
    }
  });

  it('the education.children_poverty_race rows (rounded, 4 groups, unverified source) are no longer read by any card', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).not.toMatch(/cv\('education\.children_poverty_race'\)/);
    expect(src).not.toMatch(/cv\('SS002'\) \?\? cv\('education/);
  });
});

describe('N-2 sweep: hand-typed statewide figures are read from the loaded data', () => {
  const forbidden: Array<[string, RegExp]> = [
    ['HMDA denial list', /Black 13\.7%/],
    ['broadband list', /Black 91\.3%/],
    ['transit list', /Black 2\.4% \| Hispanic 0\.7%/],
    ['EPI unemployment list (statewide)', /Black 5\.0%, White 2\.7%, Hispanic 3\.8%/],
    ['EPI unemployment list (pipes)', /Black 5\.0% \| Hispanic 3\.8%/],
    ['bachelor list', /All 34\.6%, AIAN 14\.8%/],
    ['graduation list', /All 87\.9%, AIAN 74\.1%/],
    ['NE mortgage denial average', /15\.5% \(HMDA 2024\)/],
    ['household size', /Avg 2\.9 members/],
    ['invented child poverty', /'~42% — significantly above state average'/],
  ];
  for (const [name, re] of forbidden) {
    it(`analyze-client.tsx has no hand-typed ${name}`, () => {
      expect(readSrc('components/analyze-client.tsx')).not.toMatch(re);
    });
  }

  it('a fallback list is built from the data: broadband for a group with no row quotes the shard values', async () => {
    await mount();
    await focus('nhpi');
    const t = await run('BB-1');
    // statewide ACS figures, whatever they are, come from the loaded series: Black 91.3 must still be what the series holds
    const b = data.find((r: { indicator_id: string; geography_id: string; race_group: string }) => r.indicator_id === 'acs5_2024.broadband_subscription' && r.geography_id === 'NE' && /black/i.test(r.race_group));
    if (b) expect(t.replace(/\s+/g, ' ')).toContain(`${Number(b.value).toFixed(1)}%`);
  });
});

describe('N-4 one vintage per figure on PH-2 / HI-2', () => {
  it('PH-2 uninsured is cited as ACS 2020–2024 (the 2024 release), not 2019-2023, and values carry a %', async () => {
    await mount();
    const text = await run('PH-2');
    const t = spaced('PH-2');
    expect(t).toMatch(/ACS 2020[–-]2024/);
    expect(t).not.toMatch(/2019-2023 5-year estimates\. Vintage: 2023/);
    expect(t).toMatch(/Black \d+\.\d%/);
    expect(text).not.toMatch(/Vintage: 2023/);
  });
  it('HI-2 values carry a %', async () => {
    await mount();
    await run('HI-2');
    expect(spaced('HI-2')).toMatch(/Black \d+\.\d%/);
  });
  it('the shared vintage registry agrees: acs5_2024 indicators are ACS 2020–2024', () => {
    const labels = readSrc('lib/indicator-labels.ts');
    for (const id of ['uninsured', 'poverty_rate', 'homeownership', 'median_household_income']) {
      const line = labels.split('\n').find((l) => l.includes(`'acs5_2024.${id}'`))!;
      expect(line).toContain('2020–2024');
      expect(line).not.toContain('2019–2023');
    }
  });
});

describe('N-5 UP-3: the Douglas County row says what it is', () => {
  it('Black focus: "Share of Nebraska\'s Black population living in Douglas County", not "Douglas County Black Population Share"', async () => {
    await mount();
    await run('UP-3');
    const t = spaced('UP-3');
    expect(t).not.toMatch(/Douglas County Black Population Share/);
    expect(t).toMatch(/Share of Nebraska's Black Population Living in Douglas County/);
  });
  it('Hispanic focus: no Black-only row under a Hispanic selection', async () => {
    await mount();
    await focus('hispanic');
    await run('UP-3');
    expect(spaced('UP-3')).not.toMatch(/Black Population/);
  });
});

describe('N-6 child-family-welfare: titles and intro say what the cards show', () => {
  it('CFW-1 is not titled "Child Poverty" while showing all-ages rates', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).not.toMatch(/title:'Child Poverty & Coverage Gap'/);
    expect(src).toMatch(/title:'Family Poverty & Coverage Gap'/);
  });
  it('the page intro and metadata no longer promise foster-care rates no card shows', () => {
    const page = readSrc('app/analyze/child-family-welfare/page.tsx');
    expect(page).not.toMatch(/foster care(?! figures)/i);
  });
});

describe('N-9 UP-4: Douglas / Omaha-area benchmarks are not presented as the ZIP\'s own data', () => {
  const zctaGaps = { '68104': 99, '69101': 80, '68502': 70 };
  async function up4(zip: string) {
    await mount('all', zctaGaps);
    await act(async () => { setInput(card('UP-4').querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!, zip); });
    return run('UP-4');
  }
  it('an Omaha ZIP: the only ZIP-specific row is the Black population concentration; the ALICE figure is Nebraska statewide, not Douglas County', async () => {
    await up4('68104');
    const t = spaced('UP-4');
    expect(t).toMatch(/Only the Black population concentration is specific to ZIP 68104/);
    expect(t).toMatch(/ALICE Distress \(2024\) — Nebraska statewide/);
    expect(t).not.toMatch(/Douglas Co/);
  });
  it('a ZIP outside the Omaha area shows no Douglas County row', async () => {
    await up4('69101');
    const t = spaced('UP-4');
    expect(t).not.toMatch(/Douglas Co/);
    expect(t).toMatch(/ALICE Distress \(2024\) — Nebraska statewide/); // statewide figure, labelled; never described as the ZIP's or Douglas County's
    expect(t).toContain('Black population concentration');
    expect(t).not.toContain('Equity Gap Score');
  });
  it('no displacement-risk verdict anywhere: the ZIP figure is a Black population concentration percentile, not a disparity or a risk', async () => {
    await up4('68104');
    const t = spaced('UP-4');
    expect(t).not.toMatch(/multiple high-risk factors present across NE/);
    expect(t).toMatch(/99\/100 percentile among Nebraska ZIP codes \(share of residents who are Black, ranked; not a disparity measure\)/);
    expect(t).not.toMatch(/displacement risk/i);
  });
});

describe('N-8 the mobile menu button is a 44 x 44 px touch target', () => {
  it('gov-nav hamburger declares min 44px width and height', () => {
    const src = readSrc('components/gov-nav.tsx');
    const block = src.slice(src.indexOf('className="gov-nav__hamburger"'));
    expect(block.slice(0, 700)).toMatch(/minWidth: '44px'/);
    expect(block.slice(0, 700)).toMatch(/minHeight: '44px'/);
  });
});
