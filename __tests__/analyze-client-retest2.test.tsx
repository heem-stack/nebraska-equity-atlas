/**
 * Live re-test #2 of the /analyze domain pages (commit 581a4db): defects B-01..B-11, reproduced against the real tool code and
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

describe('B-01 policy-legislation: the Vera jail head count is never printed as a rate ratio', () => {
  it('FC-4 Incarceration Parity Goal shows head counts and a labelled estimate, not "728.62x"', async () => {
    await mount();
    const text = await run('FC-4');
    expect(text).not.toContain('728.62');
    expect(text).not.toMatch(/727\.62/);
    expect(text).not.toMatch(/100% reduction needed/);
    expect(text).toContain('head counts, not rates');
    expect(text).toContain('729 people');
    const m = /Estimated Jail Rate Ratio \(Black\/White\)≈ ([\d.]+)x/.exec(text);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThan(8);
    expect(Number(m![1])).toBeLessThan(20);
    expect(text).toMatch(/times? the parity rate|above parity \(estimate\)/i);
  });

  it('FC-5 HP2030 Multi-Metric Scorecard uses the same estimate and says it is an estimate', async () => {
    await mount();
    const text = await run('FC-5');
    expect(text).not.toContain('728.62');
    expect(text).toMatch(/Incarceration Parity[^|]*≈ 1\d\.\d+x \(estimate\) vs 1x parity benchmark/);
  });

  it('FC-4 for a group Vera does not tabulate says so instead of printing a ratio', async () => {
    await mount();
    await focus('aian');
    const text = await run('FC-4');
    expect(text).toMatch(/Black and White Nebraskans only/);
    expect(text).not.toMatch(/\b0\.00x\b/);
  });

  it('no benchmark line prints the parity target as a percent ("1% by 2030")', async () => {
    await mount();
    const text = await run('FC-4');
    expect(text).not.toMatch(/↓ 1% by 2030/);
    // hp2030_benchmarks.json now types this entry 'parity' (the White non-Hispanic value, no year): the line says so and prints no "by null"
    expect(text).toMatch(/White non-Hispanic Nebraska value \(parity benchmark\): 1x/);
    expect(text).not.toMatch(/by null/);
  });

  it('no source file outside the tool cards reads the Vera count as a ratio any more', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).not.toContain("cv('jail_rate_vera')");
    expect(src).not.toMatch(/Vera Jail Rate Ratio/);
  });
});

describe('B-02 workforce-development WF-1: text, chart and focus group come from one series', () => {
  it('AIAN focus: the card names the series it used and the chart plots the same figures', async () => {
    await mount();
    await focus('aian');
    const text = await run('WF-1');
    const t = spaced('WF-1');
    // EPI publishes no AIAN rate, so the card must use the one series that does (ACS), say so, and not mix in EPI numbers
    // the acs_unemployment_rate rows are the ACS 2019-2023 release (their vintage field): round 5 corrected the label from 2020–2024
    expect(t).toMatch(/Series: ACS 2019–2023 5-year/);
    expect(t).toMatch(/EPI[^.]*does not publish/);
    const ch = chartOf('WF-1')!;
    expect(ch).not.toBeNull();
    const aian = ch.rows.find((r) => r.race_group === 'AIAN');
    expect(aian).toBeTruthy();
    expect(text).toContain(`${aian!.rate.toFixed(1)}%`);
    const ne = ch.rows.find((r) => r.race_group === 'NE State Avg');
    expect(ne).toBeTruthy();
    expect(t).toContain(`${ne!.rate.toFixed(1)}% NE Avg`);
    const white = ch.rows.find((r) => r.race_group === 'White');
    expect(t).toContain(`${white!.rate.toFixed(1)}% White`);
    expect(ch.label).toMatch(/ACS/);
  });

  it('Black focus: EPI series, same figures as the chart, series named', async () => {
    await mount();
    const t0 = await run('WF-1');
    const t = spaced('WF-1');
    expect(t0).toContain('5.0%');
    expect(t).toMatch(/Series: EPI State Unemployment by Race, 2026Q2/);
    const ch = chartOf('WF-1')!;
    expect(ch.rows.find((r) => r.race_group === 'Black')!.rate).toBe(5);
    expect(ch.rows.find((r) => r.race_group === 'White')!.rate).toBe(2.7);
    expect(t).toContain('2.7% White');
    expect(t).toContain('3.0% NE Avg');
  });

  it('WF-5 needs statement quotes the same series as WF-1', async () => {
    await mount();
    await focus('aian');
    await run('WF-1');
    const wf5 = await run('WF-5');
    const m = /\(vs (\d+\.\d)% White/.exec(spaced('WF-1'));
    expect(m).not.toBeNull();
    expect(wf5).toContain(`${m![1]}% for White`);
  });
});

describe('B-03 / B-04 ratio formatting and direction-aware wording', () => {
  it('PH-2 prints the rate ratio with 2 decimals and an "x", and lists other groups one per row', async () => {
    await mount();
    const text = await run('PH-2');
    expect(text).toMatch(/Rate Ratio \(Black\/White\)\d+\.\d{2}x/);
    expect(text).not.toMatch(/Rate Ratio \(Black\/White\)\d+\.\d{3}\b/);
    expect(text).not.toMatch(/Other Races/);
    expect(spaced('PH-2')).toMatch(/Hispanic \d/);
  });

  it('ED-2: a graduation rate below the comparison group is "below", never "elevated"', async () => {
    await mount();
    const text = await run('ED-2');
    expect(text).toMatch(/BELOW COMPARISON GROUP/);
    expect(text).not.toMatch(/ELEVATED/);
    expect(text).toMatch(/\(0\.8\dx\)/);
  });
});

describe('B-05 the HP2030 income and home-value targets carry a dollar sign', () => {
  it('EC-1 median household income parity benchmark is the White non-Hispanic median from hp2030_benchmarks.json', async () => {
    await mount();
    const text = await run('EC-1');
    const mhi = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/hp2030_benchmarks.json'), 'utf8'))['economics.median_household_income_2023'].target as number;
    expect(text).toContain(`$${mhi.toLocaleString('en-US')}`);
    expect(text).not.toMatch(/↑ \d{2},\d{3}/);
  });
  it('no card prints a bare 5- or 6-digit HP2030 target', async () => {
    await mount();
    for (const b of ['EC-1', 'UP-5', 'EC-5', 'SS-1']) {
      if (!card(b)) continue;
      expect(await run(b)).not.toMatch(/[↑↓] \d{1,3},\d{3} by 20\d\d/);
    }
  });
});

describe('B-06 one source and one vintage for Black homeownership', () => {
  it('EC-4, DM-2, FC-5 and GS-2 quote the same Black and White homeownership figures, labelled with their vintage', async () => {
    await mount();
    const texts: Record<string, string> = {};
    for (const b of ['EC-4', 'DM-2', 'FC-5', 'GS-2']) { await run(b); texts[b] = spaced(b); }
    for (const [b, t] of Object.entries(texts)) {
      expect({ b, has313: /31\.3%/.test(t) }).toEqual({ b, has313: true });
      expect({ b, has304: /30\.4%/.test(t) }).toEqual({ b, has304: false });
      expect({ b, has707: /70\.7%/.test(t) || b === 'FC-5' || b === 'GS-2' }).toEqual({ b, has707: true });
      expect({ b, vintage: /Homeownership[^.|]*2020[–-]2024/.test(t) }).toEqual({ b, vintage: true });
    }
  });
});

describe('B-07 each card shows what its title promises', () => {
  it('UP-3 is no longer titled "Green Space Access" while showing homelessness and poverty', async () => {
    await mount();
    const c = card('UP-3');
    expect(c.querySelector('h3')!.textContent).not.toMatch(/Green Space/i);
    expect(c.querySelector('.az-head p')!.textContent).toMatch(/park and green-space access data are not (yet )?in the atlas/i);
    await run('UP-3');
    const ch = chartOf('UP-3');
    expect(ch).not.toBeNull();
    // a poverty-rate target (7.5%) on a representation-ratio chart is meaningless
    expect(ch!.hp2030Target).toBeNull();
  });

  it('CFW-4 no longer repeats the poverty and uninsured rows of CFW-1', async () => {
    await mount();
    const cfw1 = await run('CFW-1');
    const cfw4 = await run('CFW-4');
    expect(cfw1).toMatch(/Poverty Rate/);
    expect(cfw4).not.toMatch(/Poverty Rate/);
    expect(cfw4).not.toMatch(/Uninsured Rate/);
    expect(cfw4).toMatch(/Cost Burden/);
  });

  it('ED-1 is attainment only, ED-4 is discipline only (no graduation / attainment rows borrowed from other cards)', async () => {
    await mount();
    const ed1 = await run('ED-1');
    expect(ed1).not.toMatch(/Graduation Rate/);
    const ed4 = await run('ED-4');
    expect(ed4).not.toMatch(/Bachelor/);
    expect(ed4).not.toMatch(/Less Than HS/);
  });

  it('EC-3 Business Formation Gap charts employer firms, not mortgage denial', async () => {
    await mount();
    await run('EC-3');
    const ch = chartOf('EC-3');
    expect(ch).not.toBeNull();
    expect(ch!.label).not.toMatch(/Mortgage/i);
    expect(ch!.label).toMatch(/Firms/i);
  });
});

describe('B-08 page intros and tool sets', () => {
  it('housing intro names only what the housing tools do', () => {
    const src = readSrc('app/analyze/housing/page.tsx');
    const lead = /page-header__lead">([\s\S]*?)<\/p>/.exec(src)![1];
    expect(lead).not.toMatch(/eviction/i);
    expect(lead).not.toMatch(/affordability/i);
    expect(lead).toMatch(/segregation/i);
    expect(lead).toMatch(/transit/i);
    expect(lead).toMatch(/ZIP-level housing costs/i); // the ZIP tool no longer claims displacement risk
    const desc = /description:\s*'([^']+)'/.exec(src)![1];
    expect(desc).not.toMatch(/eviction rates/i);
  });

  it('geographic-spatial shows its own GS tools instead of repeating the housing tool set, and its intro matches them', () => {
    const src = readSrc('app/analyze/geographic-spatial/page.tsx');
    expect(src).toMatch(/defaultDomain="geographic_spatial"/);
    const lead = /page-header__lead">([\s\S]*?)<\/p>/.exec(src)![1];
    expect(lead).not.toMatch(/census tracts/i);
    expect(lead).toMatch(/county|city/i);
  });

  it('geographic_spatial pill lists GS-1..GS-5 and none of the UP tools', async () => {
    await mount('geographic_spatial');
    const badges = Array.from(container.querySelectorAll('.az-card .az-num')).map((n) => (n.textContent ?? '').split(' ')[0]);
    expect(badges).toEqual(['GS-1', 'GS-2', 'GS-3', 'GS-4', 'GS-5']);
  });
});

describe('B-09 invalid ZIP input is announced', () => {
  const field = (badge: string) => card(badge).querySelector<HTMLInputElement>('.az-field input')!;
  it('UP-4: "abc" and "99999" set aria-invalid and point aria-describedby at the error text', async () => {
    await mount('urban', { '68104': 99 });
    for (const bad of ['abc', '99999']) {
      await act(async () => { setInput(field('UP-4'), bad); });
      await run('UP-4');
      const el = field('UP-4');
      expect(el.getAttribute('aria-invalid')).toBe('true');
      const id = el.getAttribute('aria-describedby');
      expect(id).toBeTruthy();
      const err = document.getElementById(id!);
      expect(err).not.toBeNull();
      expect(err!.textContent).toMatch(/ZIP/);
    }
  });
  it('UP-4: a ZIP with a score is not marked invalid', async () => {
    await mount('urban', { '68104': 99 });
    await run('UP-4');
    const el = field('UP-4');
    expect(el.getAttribute('aria-invalid')).not.toBe('true');
    expect(el.getAttribute('aria-describedby')).toBeNull();
  });
  it('CL-3: a non-numeric ZIP is announced too', async () => {
    await mount('legal', { '68104': 99 });
    await act(async () => { setInput(field('CL-3'), 'abc'); });
    await run('CL-3');
    expect(field('CL-3').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('B-10 CV-1: one reliability rule for every published CPS estimate', () => {
  it('a figure with a 90% margin of error wider than ±10 points is marked low reliability, and a narrower one is not', async () => {
    await mount('civic');
    for (const f of ['black', 'hispanic', 'white']) {
      await focus(f);
      await run('CV-1');
      const rows = Array.from(card('CV-1').querySelectorAll('.az-result-row .rv')).map((n) => n.textContent ?? '');
      const withMoe = rows.filter((r) => /±[\d.]+ pts, 90% margin of error/.test(r));
      expect(withMoe.length).toBeGreaterThan(0);
      for (const r of withMoe) {
        const moe = Number(/±([\d.]+) pts, 90% margin of error/.exec(r)![1]);
        expect({ f, r, flagged: /low reliability/i.test(r) }).toEqual({ f, r, flagged: moe > 10 });
      }
    }
  });
  it('Black 2020 registration (63.0% ±22.7) is flagged and its gap to White is "within the margin of error"', async () => {
    await mount('civic');
    await run('CV-1');
    const t = spaced('CV-1');
    expect(t).toMatch(/Voter Registration \(2020 presidential\) — Black 63\.0% \(±22\.7 pts[^)]*\)[^V]*low reliability/);
    expect(t).toMatch(/within the margin of error/i);
    expect(t).toMatch(/not published — sample too small for Black in 2024/);
  });
});

describe('B-11 one label for the household-structure figure', () => {
  it('DM-2 and CFW-2 both call it "Female-Headed Households" and quote 23.0% for Black', async () => {
    await mount();
    const dm2 = await run('DM-2');
    const cfw2 = await run('CFW-2');
    expect(dm2).not.toMatch(/Single-Parent Household Rate/);
    expect(dm2).toMatch(/Female-Headed Households/);
    expect(cfw2).toMatch(/Female-Headed Households/);
    expect(dm2).toContain('23.0%');
    expect(cfw2).toContain('23.0%');
    expect(dm2).toMatch(/no spouse present/);
  });
  it('no hand-typed single-parent figure is left in the source', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).not.toContain('~44% — well above statewide average');
  });
});

describe('every tool card, three scenarios: re-test #2 invariants', () => {
  const scenarios: Array<{ name: string; geo: string; focus: string }> = [
    { name: 'Nebraska, Black vs White', geo: 'NE', focus: 'black' },
    { name: 'Omaha, Hispanic vs White', geo: 'City:Omaha', focus: 'hispanic' },
    { name: 'Howard County, AIAN vs White', geo: '31093', focus: 'aian' },
  ];
  for (const sc of scenarios) {
    it(sc.name, async () => {
      await mount();
      if (sc.geo !== 'NE') await geography(sc.geo);
      if (sc.focus !== 'black') await focus(sc.focus);
      const badges = Array.from(container.querySelectorAll('.az-card .az-num')).map((n) => (n.textContent ?? '').split(' ')[0]);
      expect(badges.length).toBeGreaterThan(60);
      const problems: string[] = [];
      for (const b of badges) {
        await run(b);
        const text = spaced(b);
        const flag = (re: RegExp, what: string) => { const m = re.exec(text); if (m) problems.push(`${b}: ${what}: "${text.slice(Math.max(0, m.index - 40), m.index + 60)}"`); };
        flag(/\b7\d\d\.\d+x\b/, 'a head count printed as a ratio');
        flag(/Rate Ratio \([^)]*\)\s*\d+\.\d{3,}\b/, 'ratio with 3 decimals and no x');
        flag(/ELEVATED \((0\.\d+)x\)/, 'ELEVATED label on a ratio below 1');
        flag(/[↑↓] \d{1,3},\d{3} by 20\d\d/, 'target without a unit');
        flag(/Single-Parent Household Rate/, 'single-parent label for a female-headed share');
        const ch = chartOf(b);
        if (ch && ch.unit === 'x' && ch.hp2030Target != null && ch.hp2030Target > 1.5) problems.push(`${b}: percent target ${ch.hp2030Target} on a ratio chart`);
      }
      expect(problems).toEqual([]);
    }, 180000);
  }
});
