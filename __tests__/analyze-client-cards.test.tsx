/**
 * Live-test defects D-01..D-13 on the /analyze domain tool pages (Release 1), reproduced against the real tool code and the
 * real data files (canonical_extended_allrace, analyze_tools_data, the Howard County and state shards).
 * Each test names the page and the value the live site showed.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

import AnalyzeClient from '@/components/analyze-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const data = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function installFetch() {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    // a shard core, its overflow parts (county/31055.economy.json) and the level's parts manifest (county-parts.json), as the site serves them
    const m = /geo_shards\/((?:state|county)\/[\w.]+\.json|(?:state|county)-parts\.json)/.exec(url);
    const onDisk = m && fs.existsSync(path.join(DATA, 'geo_shards', m[1]));
    return { ok: true, status: 200, json: async () => (onDisk ? readJson(`geo_shards/${m![1]}`) : /rei_scores/.test(url) ? readJson('rei_scores.json') : {}) };
  });
}

let container: HTMLDivElement;
let root: Root;

async function mount(defaultDomain = 'all') {
  installFetch();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<AnalyzeClient data={data} countyData={[]} toolData={toolData} zctaGaps={{}} defaultDomain={defaultDomain} />);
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
/** the card text without the trailing "Geography: ..." note (which legitimately names the selected county) */
const bodyOf = (badge: string): string => {
  const out = card(badge).querySelector('.az-output')!.cloneNode(true) as HTMLElement;
  out.querySelectorAll('[data-geography-note],[data-scope-counts]').forEach((n) => n.remove()); // the geography statements may name the place
  return out.textContent ?? '';
};
const focus = async (race: string) => { await act(async () => { setSelect(banner('az-banner-focus-race'), race); }); };
const geography = async (id: string) => { await act(async () => { setSelect(banner('az-banner-geo'), id); }); await flush(); await flush(); };

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = undefined as unknown as Root;
  container = undefined as unknown as HTMLDivElement;
});

describe('D-01 policy-legislation CL-1 Disparate Impact Calculator: four-fifths needs selection rates', () => {
  it('no longer reports a "4/5ths Rule Violation" from employment shares (the old 0.0606 / YES result)', async () => {
    await mount();
    const text = await run('CL-1');
    expect(text).not.toMatch(/Violation/i);
    expect(text).not.toContain('0.0606');
    expect(text).not.toMatch(/YES/);
    expect(text).toMatch(/selection rates/i);
    expect(text).toMatch(/Enter the number of applicants/);
  });

  it('computes the rule from entered applicant and selection counts', async () => {
    await mount();
    const set = (labelStart: string, v: string) => {
      const label = Array.from(card('CL-1').querySelectorAll('label')).find((l) => l.textContent?.startsWith(labelStart))!;
      setInput(document.getElementById(label.getAttribute('for')!) as HTMLInputElement, v);
    };
    await act(async () => { set('Black applicants', '100'); set('Black selected', '30'); set('White applicants', '100'); set('White selected', '60'); });
    const text = await run('CL-1');
    expect(text).toContain('30.0% (30 of 100)');
    expect(text).toContain('60.0% (60 of 100)');
    expect(text).toContain('0.5000');
    expect(text).toMatch(/Adverse impact indicated/);
    expect(text).toMatch(/not a legal finding/);
  });
});

describe('D-02 / D-03 justice: counts are not ratios, 0.27x is not near parity', () => {
  it('CJ-2 Black vs White no longer prints the Vera head count as "728.62x"', async () => {
    await mount();
    const text = await run('CJ-2');
    expect(text).not.toContain('728.62');
    expect(text).toContain('head counts, not rates');
    expect(text).toContain('729 people');
    const m = /Estimated Jail Rate Ratio \(Black\/White\)≈ ([\d.]+)x/.exec(text);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThan(8);
    expect(Number(m![1])).toBeLessThan(20);
  });

  it('CJ-1 AIAN vs White: 7.5% of placements for ~1% of the population is not "near parity"', async () => {
    await mount();
    await focus('aian');
    const text = await run('CJ-1');
    expect(text).not.toMatch(/NEAR PARITY/i);
    expect(text).not.toMatch(/underrepresented/i);
    expect(text).toMatch(/Relative Rate Index \(AIAN\/White\)/);
    expect(text).toMatch(/HIGH DISPARITY/);
    expect(text).toMatch(/ignores group size/);
  });
});

describe('D-04 child-family-welfare', () => {
  it('CFW-2 homelessness is a per-100,000 rate, never a percent above 100', async () => {
    await mount();
    const text = await run('CFW-2');
    expect(text).not.toMatch(/670\.2%/);
    expect(text).not.toMatch(/105\.7%/);
    expect(text).toContain('670.2 per 100K');
  });

  it('CFW-2 single-parent rows are their own indicator, not the poverty set', async () => {
    await mount();
    const cfw1 = await run('CFW-1');
    const cfw2 = await run('CFW-2');
    expect(cfw2).toMatch(/Female-Headed Households/);
    expect(cfw2).toContain('23.0%'); // Black, ACS 2024 (demographics page: 23.0% vs White 7.8%)
    expect(cfw1).toContain('26.6%'); // Black poverty
    expect(cfw2).not.toContain('26.6%');
  });
});

describe('D-05 health-insurance HI-3: Black Medicaid figures stay under Black', () => {
  it('Hispanic focus does not show Black\'s 9.29% as Hispanic', async () => {
    await mount();
    await focus('hispanic');
    const text = await run('HI-3');
    expect(text).not.toContain('Hispanic Medicaid Enrollee Share');
    expect(text).not.toContain('9.29');
    expect(text).toMatch(/Black Nebraskans only/);
  });
  it('Black focus still shows it, under the Black label', async () => {
    await mount();
    const text = await run('HI-3');
    expect(text).toContain('Black Medicaid Enrollee Share');
    expect(text).toContain('9.29%');
  });
});

describe('D-07 / D-08 one geography per card (Howard County 31093, AIAN vs White)', () => {
  it('EC-1 for Howard County AIAN: no $4,318 county income, and no Nebraska figure in the place of an unpublished county value', async () => {
    await mount();
    await geography('31093');
    await focus('aian');
    const text = await run('EC-1');
    expect(text).not.toContain('4,318');
    expect(text).not.toContain('4318');
    expect(text).not.toContain('$-72,936');
    expect(text).not.toContain('~$67,000'); // typed approximations are gone
    expect(text).not.toContain('$52,761'); // the statewide AIAN income
    expect(text).toMatch(/Geography: Howard County, NE/);
    expect(text).toMatch(/Not published for Howard County, NE: Median Household Income/);
  });

  it('a county with data says so, names the county and the source', async () => {
    await mount();
    await geography('31055');
    const text = await run('EC-1');
    expect(text).toMatch(/Geography: Douglas County, NE \(local estimates\)/);
    expect(text).toMatch(/Source of the Douglas County, NE figures: ACS 2020–2024/);
  });

  it('the statewide selection says Nebraska statewide', async () => {
    await mount();
    const text = await run('EC-1');
    expect(text).toMatch(/Geography: Nebraska statewide\./);
  });

  it('every card of a county run carries one geography sentence', async () => {
    await mount();
    await geography('31093');
    const text = await run('GS-4');
    expect((text.match(/Geography: /g) ?? []).length).toBeGreaterThanOrEqual(1);
    // each input is in one named group: published for the county, not published for it, or statewide-only
    expect(text).toMatch(/Not published for Howard County, NE: Uninsured Rate/);
    expect(text).toMatch(/Nebraska statewide \(no county or city series exists for these inputs\)/);
  });
});

describe('D-09 formatting', () => {
  it('EC-1 absolute income gap puts the minus before the dollar sign', async () => {
    await mount();
    const text = await run('EC-1');
    expect(text).not.toMatch(/\$-\d/);
    expect(text).toMatch(/Absolute Gap \(Income\)-\$[\d,]+/);
  });
  it('the HP2030 benchmark has thousands separators', async () => {
    await mount();
    const text = await run('EC-1');
    // was "↑ 77418 by 2030", then "↑ 77,418" without a unit (re-test B-05); the target is now a parity benchmark (White non-Hispanic median, $78,072), which has no year
    const mhi = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/hp2030_benchmarks.json'), 'utf8'))['economics.median_household_income_2023'].target as number;
    expect(text).toContain(`White non-Hispanic Nebraska value (parity benchmark): $${mhi.toLocaleString('en-US')}`);
    expect(text).not.toMatch(/by null/);
    expect(text).not.toMatch(/↑ \$?\d{5,}/);
  });
});

describe('D-10 AI/AN mortality is not "near parity"', () => {
  it('PH-1 AIAN vs White carries a data-quality note and no near-parity label', async () => {
    await mount();
    await focus('aian');
    const text = await run('PH-1');
    expect(text).not.toMatch(/NEAR PARITY/);
    expect(text).toMatch(/misclassified on death certificates/);
  });
});

describe('D-13 one figure, one source: fallback text quotes the loaded data', () => {
  it('the White poverty and uninsured rates quoted in fallbacks equal the ACS 2024 rows', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'components/analyze-client.tsx'), 'utf8');
    for (const stale of ['White 8.6%', 'White 5.1%', 'NE State Avg 7.8%', 'NE State Avg: 7.8%', 'White 70.3%', 'Black 26.6%', 'Black 12.5%']) {
      expect(src).not.toContain(stale);
    }
  });
});

describe('D-08 civic: voter registration and turnout come from the CPS shard, not hand-typed text', () => {
  it('CV-1 has no hand-typed "64%" and says suppressed where the sample is too small', async () => {
    await mount('civic');
    const text = await run('CV-1');
    expect(text).not.toContain('ACS CPS');
    expect(text).not.toMatch(/64% — 10pp below/);
    expect(text).toMatch(/Current Population Survey/);
    expect(text).toMatch(/sample too small for Black in 2024/);
    expect(text).toMatch(/Voter Registration \(2024 presidential\) — White78\.5% \(±4\.0 pts/);
  });
  it('CV-2 prints no roster counts it cannot verify and says so', async () => {
    await mount('civic');
    const text = await run('CV-2');
    expect(text).toMatch(/have not been verified against a published roster/);
    expect(text).not.toMatch(/4 of 49|2 of 7|0 of 93|0 of 3 House/); // typed counts the atlas could not source (its legislation file lists Black legislators at 2%, not 8.2%)
  });
});

describe('D-11 infrastructure page intro makes no promise the page does not keep', () => {
  it('the lead names only the tools on the page and points to the Construction & Contracting group for the rest', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'app/analyze/infrastructure/page.tsx'), 'utf8');
    const lead = /page-header__lead">([\s\S]*?)<\/p>/.exec(src)![1];
    expect(lead).toMatch(/broadband/i);
    expect(lead).toMatch(/transit/i);
    expect(lead).toMatch(/Construction &amp; Contracting/);
    expect(lead).not.toMatch(/community benefit metrics/i);
    const title = /title: '([^']+)'/.exec(src)![1];
    expect(title).not.toMatch(/DBE/);
  });
});

describe('population shares of overlapping groups', () => {
  it('DM-1 says the shares overlap instead of presenting a 112% list as a distribution', async () => {
    await mount('demographics');
    const text = await run('DM-1');
    expect(text).toMatch(/groups overlap/);
    expect(text).toMatch(/Do not add them together/);
  });
});

describe('every tool card, three scenarios: no impossible or unformatted value (live-test sweep)', () => {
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
      const spaced = (badge: string) => card(badge).querySelector('.az-output')!.innerHTML.replace(/<\/(span|div)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
      for (const b of badges) {
        await run(b);
        const text = spaced(b);
        const flag = (re: RegExp, what: string) => { const m = re.exec(text); if (m) problems.push(`${b}: ${what}: "${text.slice(Math.max(0, m.index - 40), m.index + 60)}"`); };
        flag(/undefined|NaN|Infinity|\bnull\b/, 'undefined/NaN');
        flag(/\$-\d/, 'minus after dollar sign');
        flag(/\$\d{5,}/, 'dollar amount without thousands separator');
        // a share above 100%: "% of living wage" (CP-5) is an income ratio, not a share
        flag(/(?<![\d.,])(10[1-9]|1[1-9]\d|[2-9]\d\d|\d{4,})(\.\d+)?%(?! of living wage)/, 'percent above 100');
        flag(/NEAR PARITY \((0\.[0-8]|[2-9]|1\.[2-9])/, 'near parity outside the tolerance');
        flag(/(?<![\d.,])\d+\.\d{3,}x/, 'ratio with more than 2 decimals');
        if (sc.geo === '31093') {
          // the county's name may appear only in the geography sentence
          const body = bodyOf(b);
          if (/Geography: Nebraska statewide/.test(text) && /Howard/.test(body)) problems.push(`${b}: names Howard but is statewide: "${body.slice(body.search(/Howard/), body.search(/Howard/) + 70)}"`);
        }
      }
      expect(problems).toEqual([]);
    }, 120000);
  }
});
