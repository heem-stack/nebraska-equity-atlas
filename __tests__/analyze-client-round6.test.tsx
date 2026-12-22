/**
 * Round 6: live re-test #5 of the 17 /analyze pages (Release 5, commit e44f240), items A1-A5. Each test names the page and what the live site showed.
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
const shardBody = (level: string, id: string) => readJson(`geo_shards/${level}/${id}.json`);

// the DM-2 sweep mounts the tool once per focus group; on a loaded machine (full jest run on 8 workers) it ran past the default 5 s and the timeout cascaded into the later tests
jest.setTimeout(30000);

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function installFetch() {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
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


const neRow = (id: string, group: RegExp) =>
  data.find((r: { indicator_id: string; geography_id: string; race_group: string }) => r.indicator_id === id && r.geography_id === 'NE' && group.test(r.race_group));
const cells = (badge: string) => Array.from(card(badge).querySelectorAll('td,th')).map((td) => (td.textContent ?? '').trim());

const geoOptions = () => Array.from(banner('az-banner-geo').options).map((o) => o.value);
void geoOptions;

const pickType = async (badge: string, type: string) => {
  await act(async () => { setSelect(card(badge).querySelector('select') as HTMLSelectElement, type); });
};

describe('A1 literal "?" where a dash, arrow or bullet was meant', () => {
  const BAD = /(^|\s)\?\s|\d\?\$?\d|\n\?|\(\s*\?/;

  it('housing UP-5: "23.3% Black-occupied ? older housing" reads with a dash', async () => {
    await mount();
    await run('UP-5');
    const t = spaced('UP-5');
    expect(t).toMatch(/Black-occupied/);
    expect(t).not.toMatch(BAD);
    expect(t).toMatch(/Black-occupied( vs [\d.]+% White)? — older housing/);
  });

  it('policy GW-3: no literal "?" in any program type', async () => {
    await mount();
    for (const type of ['Workforce Development', 'Housing Stability', 'Education Access', 'Health Access']) {
      await pickType('GW-3', type);
      await run('GW-3');
      expect(spaced('GW-3')).not.toMatch(BAD);
      expect(card('GW-3').querySelector('.az-output')!.textContent).not.toContain('?');
    }
  });

  it('policy GW-4: cost ranges read "$4,200–$7,800", not "$4,200?$7,800"', async () => {
    await mount();
    for (const type of ['Workforce Development', 'Housing', 'Health', 'Education']) {
      await pickType('GW-4', type);
      await run('GW-4');
      expect(spaced('GW-4')).not.toMatch(BAD);
      expect(spaced('GW-4')).toMatch(/\$[\d,]+–\$[\d,]+/);
    }
  });

  it('policy CL-2: "(261, 222, 197 ? recent years)" reads with a dash', async () => {
    await mount();
    await run('CL-2');
    const t = spaced('CL-2');
    expect(t).toMatch(/NEOC Race Charges/);
    expect(t).not.toMatch(BAD);
    expect(t).toMatch(/\d+ — recent years\)/);
  });

  it('CL-5 NEOC range and CJ-4 disparity index read with an en dash', async () => {
    await mount();
    await run('CL-5');
    expect(spaced('CL-5')).not.toMatch(BAD);
    await run('CJ-4');
    expect(spaced('CJ-4')).not.toMatch(BAD);
    expect(spaced('CJ-4')).toMatch(/\d–\d/);
  });

  it('no tool card on the page prints a literal "?" between words or numbers (sweep of every card, NE / Black)', async () => {
    await mount();
    const badges = Array.from(container.querySelectorAll('.az-card .az-num')).map((n) => (n.textContent ?? '').trim());
    expect(badges.length).toBeGreaterThan(60);
    const offenders: string[] = [];
    for (const b of badges) {
      let t = '';
      try { await run(b); t = card(b).querySelector('.az-output')!.textContent ?? ''; } catch { continue; }
      if (BAD.test(t.replace(/\s+/g, ' ')) || /[A-Za-z0-9%)]\?[A-Za-z0-9$(]/.test(t)) offenders.push(`${b}: ${t.match(/.{0,30}\?.{0,30}/)?.[0]}`);
    }
    expect(offenders).toEqual([]);
  }, 180000);

  it('the source holds no typed "?" standing in for a dash, arrow or bullet', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).not.toMatch(/\$\d[\d,]*\?\$\d/);
    expect(src).not.toMatch(/\\n\? /);
    expect(src).not.toMatch(/: '\? [A-Z]/);
    expect(src).not.toMatch(/\} \? (older|recent)/);
    expect(src).not.toMatch(/Scores 0\?100/);
    expect(src).not.toMatch(/_min\}\?\$/);
  });
});

describe('A2 GW-3 prints no typed outcome figures', () => {
  it('"$8,200/yr for participants of color" and the other typed program results are gone', async () => {
    await mount();
    for (const type of ['Workforce Development', 'Housing Stability', 'Education Access', 'Health Access']) {
      await pickType('GW-3', type);
      await run('GW-3');
      const t = spaced('GW-3');
      expect(t).not.toMatch(/\$8,200|CareerAdvance|HIRE360|Resident One|NALCAB|My Brother|FQHCs:|Healthy Neighborhoods|72% job placement|94% housing retention/);
      expect(t).toMatch(/not available in the atlas/i);
    }
  });

  it('it shows the atlas baseline for the program area, which changes with the focus group', async () => {
    await mount();
    await run('GW-3');
    const black = spaced('GW-3');
    await focus('aian');
    await run('GW-3');
    const aian = spaced('GW-3');
    expect(black).toMatch(/Unemployment/i);
    expect(black).toMatch(/\d+\.\d%/);
    expect(aian).toMatch(/\d+\.\d%/);
    expect(aian).not.toEqual(black);
    expect(aian).toMatch(/AIAN/);
  });

  it('every program type has an atlas baseline row', async () => {
    await mount();
    for (const type of ['Workforce Development', 'Housing Stability', 'Education Access', 'Health Access']) {
      await pickType('GW-3', type);
      await run('GW-3');
      expect(spaced('GW-3')).toMatch(/Atlas baseline/i);
    }
  });
});

describe('A3 GW-2 reads the same White series as the other tools', () => {
  it('GW-2 NE / Black economics: White poverty is 8.4 (White alone, not Hispanic), as in DM-2, DM-5 and the economics page', async () => {
    await mount();
    await run('GW-2');
    const povWhite = Number(neRow('acs5_2024.poverty_rate', /not Hispanic/)!.value).toFixed(1);
    expect(povWhite).toBe('8.4');
    const cellsOf = cells('GW-2');
    const povRow = cellsOf.findIndex((c) => /^Poverty Rate/.test(c));
    expect(povRow).toBeGreaterThan(-1);
    // cells of the row: label | NE Avg | Black | White | ...
    expect(cellsOf[povRow + 3]).toBe(povWhite);
    expect(spaced('GW-2')).not.toMatch(/\b8\.6\b/);
  });

  it('GW-2 Howard / AIAN economics: White median household income is $79,885, not $79,447', async () => {
    await mount();
    await geography(HOWARD);
    await focus('aian');
    await run('GW-2');
    const incWhite = Number(neRow('acs5_2024.median_household_income', /not Hispanic/)!.value);
    expect(incWhite).toBe(79885);
    expect(spaced('GW-2')).toContain('$79,885');
    expect(spaced('GW-2')).not.toContain('$79,447');
  });

  it('GW-2 and DM-5 print the same White income for the same scenario', async () => {
    await mount();
    await geography(HOWARD);
    await focus('aian');
    await run('GW-2');
    await run('DM-5');
    expect(spaced('DM-5')).toContain('$79,885');
    expect(spaced('GW-2')).toContain('$79,885');
  });

  it('the source says White means White alone, not Hispanic when a series carries both White rows', () => {
    const src = readSrc('components/analyze-client.tsx');
    expect(src).toMatch(/prefer White alone, not Hispanic/i);
  });
});

describe('A4 DM-5 reads as prose, not as a pasted comparison list', () => {
  for (const race of ['black', 'aian', 'hispanic', 'asian']) {
    it(`${race}: the poverty and homeownership phrases hold no "(vs a, b, c ...)" list`, async () => {
      await mount();
      await focus(race);
      await run('DM-5');
      const t = spaced('DM-5');
      expect(t).not.toMatch(/\(vs [^)]*,/);
      expect(t).not.toMatch(/\d% [A-Za-z]+ \(vs/);
      expect(t).toMatch(/a poverty rate of \d+\.\d%/);
      expect(t).toMatch(/homeownership rate of \d+\.\d%/);
    });
  }

  it('AIAN sentence names the White reference values in words', async () => {
    await mount();
    await focus('aian');
    await run('DM-5');
    const t = spaced('DM-5');
    expect(t).toMatch(/poverty rate of 21\.9%/);
    expect(t).toMatch(/compared with 8\.4% for White/);
    expect(t).toMatch(/median household income of \$52,761/);
    expect(t).toMatch(/\$79,885/);
  });

  it('still states foreign-born and linguistic isolation are not available (R4-1 stays fixed)', async () => {
    await mount();
    await focus('aian');
    await run('DM-5');
    expect(spaced('DM-5')).toMatch(/foreign-born[^.]*not available in the atlas/i);
  });
});

describe('A5 tap targets at 375 px', () => {
  const css = readSrc('app/globals.css').replace(/\r\n/g, '\n');
  const blocks: string[] = [];
  const re = /@media \(max-width: 768px\) \{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    let depth = 1; let i = m.index + m[0].length;
    for (; i < css.length && depth > 0; i++) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; }
    blocks.push(css.slice(m.index, i));
  }
  const mobile = blocks.join('\n');
  const outside = blocks.reduce((acc, b) => acc.replace(b, ''), css);

  it('the banner selects (geography, year, focus race, comparison race) are at least 44 px high on phones', () => {
    expect(mobile).toMatch(/\.az-geo-banner select[^}]*min-height:\s*44px/);
  });

  it('the glossary buttons in a chart footer (MAPD, PAR%, RD, RR) are at least 44 px on phones', () => {
    expect(mobile).toMatch(/\.az-chart-panel button[^}]*min-height:\s*44px/);
  });

  it('breadcrumb and footer links are at least 44 px on phones', () => {
    expect(mobile).toMatch(/\.breadcrumb__link[^}]*min-height:\s*44px/);
    expect(mobile).toMatch(/footer a[^}]*min-height:\s*44px/);
    expect(mobile).toMatch(/\.gov-banner a[^}]*min-height:\s*44px/);
  });

  it('desktop layout rules for the banner, breadcrumb and footer are untouched (no 44 px outside the phone block)', () => {
    expect(outside).not.toMatch(/\.az-geo-banner select[^}]*min-height:\s*44px/);
    expect(outside).not.toMatch(/\.breadcrumb__link[^}]*min-height:\s*44px/);
    expect(outside).not.toMatch(/footer a[^}]*min-height:\s*44px/);
    expect(outside).not.toMatch(/\.gov-banner a[^}]*min-height:\s*44px/);
  });
});
