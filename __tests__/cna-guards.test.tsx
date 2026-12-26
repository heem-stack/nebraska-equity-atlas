/**
 * The CNA builder never shows a suppressed or unreliable number and never shows an invalid race ratio.
 * Suppressed rows KEEP their raw value in home_stats.json / the statewide supplement / the shards (F97/F98), so every
 * value goes through lib/data-guards.ts publishedValue and every ratio through safeRateRatio (components/cna-guards.ts).
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import CNAClient, { type CNAPageProps, type HomeStats, type StatewideSupplements } from '../components/cna-client';
import {
  buildIndicatorList,
  domainFilterFromSearch,
  domainIndicatorCounts,
  formatRatio,
  groupRatio,
  problemStatement,
  resolvePair,
  supplementSummary,
} from '../components/cna-guards';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { CANONICAL_DOMAINS, indicatorCount } from '../lib/data-guards';
import homeStatsJson from '../public/data/home_stats.json';
import hp2030Json from '../public/data/hp2030_benchmarks.json';
import geoJson from '../public/data/geo_crosswalk.json';
import domainsMetaJson from '../public/data/domains_meta.json';
import supplementJson from '../public/data/cna_hp2030_statewide_supplement.json';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REGISTRY_DOC = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'indicator_registry.json'), 'utf8'),
) as IndicatorRegistry;
const REGISTRY = createRegistry(REGISTRY_DOC);

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    if (String(url).includes('indicator_registry')) return { ok: true, status: 200, json: async () => REGISTRY_DOC };
    return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
  };
});

const HOME = homeStatsJson as unknown as HomeStats;
const HP = hp2030Json as unknown as CNAPageProps['hp2030'];
const SUPP = supplementJson as unknown as StatewideSupplements;
const DOMAINS = domainsMetaJson as unknown as CNAPageProps['domainsMeta'];
const GEO = (geoJson as unknown as CNAPageProps['geoOptions']).filter((g) => g.geography_type === 'county' || g.geography_type === 'place');

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const list = (home: HomeStats = HOME, supp: StatewideSupplements = SUPP, registry: typeof REGISTRY | null = REGISTRY) =>
  buildIndicatorList(HP, home, DOMAINS, supp, registry, false);
const byId = (rows: ReturnType<typeof list>, id: string) => rows.find((r) => r.id === id)!;
const POVERTY = 'economics.acs_ne_poverty_rate_black_vs_white_2023'; // -> home_stats acs_poverty_rate
// the figures are read from home_stats.json itself (it is regenerated when the ACS vintage moves), never typed here
const POV_ROW = HOME.headline_indicators.find((h) => h.indicator_id === 'acs_poverty_rate')!;
const OWN_ROW = HOME.headline_indicators.find((h) => h.indicator_id === 'acs_homeownership_rate')!;
const fmt1 = (n: number) => `${n.toFixed(1)}%`;
const ratio2 = (a: number, b: number) => `${(a / b).toFixed(2)}×`;

describe('(a) a suppressed row with a raw value is never rendered', () => {
  test('real data: the published pair and ratio are computed, the stored rate_ratio is not what is shown', () => {
    const p = byId(list(), POVERTY).pair!;
    expect(p.black).toBe(POV_ROW.black);
    expect(p.white).toBe(POV_ROW.white);
    expect(p.ratio).toBeCloseTo(POV_ROW.black / POV_ROW.white, 6);
    expect(p.withheld).toBe(false);
  });

  test('a suppressed Black value keeps its raw number in the data but yields no value and no ratio', () => {
    const home = clone(HOME);
    const row = home.headline_indicators.find((h) => h.indicator_id === 'acs_poverty_rate')!;
    row.black_suppressed = true; // raw black stays in the data
    expect(row.black).toBe(POV_ROW.black);
    const p = byId(list(home), POVERTY).pair!;
    expect(p.black).toBeNull();
    expect(p.ratio).toBeNull();
    expect(p.withheld).toBe(true);
  });

  test('whole-row suppression and a 0% estimate with a wide margin are withheld too; CV above 0.40 is withheld', () => {
    expect(resolvePair({ black: 22, white: 8, unit: 'percent_0_100', suppressed: 1 }).black).toBeNull();
    expect(resolvePair({ black: 22, white: 8, unit: 'percent_0_100', white_suppressed: 'true' }).ratio).toBeNull();
    expect(resolvePair({ black: 0, white: 8, unit: 'percent_0_100', black_moe: 25 }).black).toBeNull();
    expect(resolvePair({ black: 10, white: 8, unit: 'percent_0_100', black_moe: 9 }).black).toBeNull(); // CV = 9/1.645/10 > 0.4
  });

  test('statewide supplement rows (Black-vs-White pair, national comparison, jail share) honour the same flags', () => {
    const supp = clone(SUPP) as Record<string, any>;
    supp['education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023'].black_suppressed = true;
    supp['civic.voter_turnout'].suppressed = true;
    // RC-20: the Black POPULATION share is a Census count share, gated by the entry's own flag and never by the White reference group's flag
    supp['social_justice.vera_ne_jail_population_black_vs_white'].white_suppressed = true;
    const whiteFlagOnly = list(HOME, supp as StatewideSupplements);
    expect(byId(whiteFlagOnly, 'social_justice.vera_ne_jail_population_black_vs_white').supplement!.blackPopulationShare).not.toBeNull();
    supp['social_justice.vera_ne_jail_population_black_vs_white'].suppressed = true;
    const rows = list(HOME, supp as StatewideSupplements);
    expect(byId(rows, 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023').pair!.black).toBeNull();
    expect(byId(rows, 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023').pair!.ratio).toBeNull();
    expect(byId(rows, 'civic.voter_turnout').supplement!.black).toBeNull();
    const jail = byId(rows, 'social_justice.vera_ne_jail_population_black_vs_white').supplement!;
    expect(jail.blackPopulationShare).toBeNull();
    expect(jail.overRepresentationRatio).toBeNull();
    expect(supplementSummary(jail, 'Black')).not.toMatch(/6\.6|5%|NaN|Infinity/);
  });

  test('the export problem statement does not state a ratio or a rate for a withheld pair', () => {
    const home = clone(HOME);
    home.headline_indicators.find((h) => h.indicator_id === 'acs_poverty_rate')!.black_suppressed = true;
    const text = problemStatement(byId(list(home), POVERTY), 'Nebraska', 'Black', 'White');
    expect(text).not.toMatch(/2\.9|24\.1|extreme|severe/);
    expect(text).toMatch(/not available/);
  });

  describe('rendered page', () => {
    let container: HTMLElement;
    let root: Root;
    afterEach(() => { act(() => root.unmount()); container.remove(); });

    async function mount(props: CNAPageProps) {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
      await act(async () => { root.render(<CNAClient {...props} />); });
      await act(async () => { await Promise.resolve(); });
    }
    async function toPrioritize() {
      const set = (el: Element, value: string, proto: any) => {
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
        setter.call(el, value);
        el.dispatchEvent(new Event(proto === HTMLSelectElement.prototype ? 'change' : 'input', { bubbles: true }));
      };
      await act(async () => {
        set(container.querySelector('input[placeholder^="e.g., Douglas"]')!, 'Test Org', HTMLInputElement.prototype);
        set(container.querySelector('select:not([disabled])')!, GEO.find((g) => g.geography_type === 'county')!.geography_id, HTMLSelectElement.prototype);
      });
      const next = Array.from(container.querySelectorAll('button')).find((b) => /Next: Prioritize/.test(b.textContent ?? ''))!;
      await act(async () => { next.click(); });
      await act(async () => { await Promise.resolve(); });
    }
    const props = (home: HomeStats, supp: StatewideSupplements = SUPP): CNAPageProps => ({
      homeStats: home, hp2030: HP, geoOptions: GEO, domainsMeta: DOMAINS, statewideSupplement: supp,
    });

    test('suppressed Black poverty value (raw value and stored rate_ratio) appears nowhere in the DOM', async () => {
      const home = clone(HOME);
      home.headline_indicators.find((h) => h.indicator_id === 'acs_poverty_rate')!.black_suppressed = true;
      await mount(props(home));
      await toPrioritize();
      const text = container.textContent ?? '';
      expect(text).toContain('Poverty Rate');
      expect(text).not.toContain(fmt1(POV_ROW.black));
      expect(text).not.toContain(ratio2(POV_ROW.black, POV_ROW.white));
      expect(text).not.toContain(String(POV_ROW.rate_ratio.toFixed(2)) + '×');
      expect(text).toContain('withheld');
      // the unsuppressed rows of the same page still render
      expect(text).toContain(fmt1(OWN_ROW.black)); // homeownership black
      expect(text).toMatch(/\d\.\d\d× ratio/);
      expect(text).not.toMatch(/NaN|Infinity|0\.00×/);
    });

    test('an unsuppressed page renders the recomputed ratio and the race basis note', async () => {
      await mount(props(HOME));
      await toPrioritize();
      const text = container.textContent ?? '';
      expect(text).toContain(fmt1(POV_ROW.black));
      expect(text).toContain(`${ratio2(POV_ROW.black, POV_ROW.white)} ratio`);
      expect(container.querySelector('[data-testid="race-basis-note"]')).not.toBeNull();
    });

    test('a zero White reference renders "ratio n/a", never Infinity, NaN or 0.00x', async () => {
      const home = clone(HOME);
      home.headline_indicators.find((h) => h.indicator_id === 'acs_poverty_rate')!.white = 0;
      await mount(props(home));
      await toPrioritize();
      const text = container.textContent ?? '';
      expect(text).toContain('ratio n/a');
      expect(text).not.toMatch(/NaN|Infinity|0\.00×/);
    });

    test('copy carries no hardcoded counts: county count and indicator count come from data', async () => {
      await mount(props(HOME));
      const text = container.textContent ?? '';
      const counties = GEO.filter((g) => g.geography_type === 'county').length;
      expect(container.querySelector(`optgroup[label="Counties (${counties})"]`)).not.toBeNull();
      expect(text).toContain(`lists the ${list().length} Healthy People 2030-aligned indicators first`);
      expect(text).toContain('so every domain above can be scored');
    });
  });
});

describe('(b) a zero reference yields no ratio', () => {
  test('groupRatio', () => {
    expect(groupRatio({ value: 12, unit: 'percent_0_100' }, { value: 0, unit: 'percent_0_100' })).toBeNull();
    expect(groupRatio({ value: 0, unit: 'percent_0_100' }, { value: 0, unit: 'percent_0_100' })).toBeNull();
  });
  test('resolvePair never returns Infinity or NaN', () => {
    const p = resolvePair({ black: 12, white: 0, unit: 'percent_0_100' });
    expect(p.ratio).toBeNull();
    expect(formatRatio(p.ratio)).toBe('n/a');
    expect(formatRatio(Infinity)).toBe('n/a');
    expect(formatRatio(NaN)).toBe('n/a');
  });
  test('a suppressed reference is treated like a missing one', () => {
    expect(groupRatio({ value: 12, unit: 'percent_0_100' }, { value: 6, suppressed: true, unit: 'percent_0_100' })).toBeNull();
  });
});

describe('(c) mixed units yield no ratio', () => {
  test('percent over count', () => {
    expect(groupRatio({ value: 12, unit: 'percent' }, { value: 400, unit: 'count' })).toBeNull();
  });
  test('usd over percent via resolvePair', () => {
    expect(resolvePair({ black: 48201, white: 8.3, black_unit: 'usd', white_unit: 'percent_0_100' }).ratio).toBeNull();
  });
  test('the same quantity under two spellings is NOT mixed', () => {
    expect(groupRatio({ value: 12, unit: 'percent' }, { value: 6, unit: 'percent_0_100' })).toBeCloseTo(2, 6);
    expect(groupRatio({ value: 181100, unit: 'dollars' }, { value: 229300, unit: 'usd' })).toBeCloseTo(181100 / 229300, 6);
  });
  test('indicators the registry says are not comparable across races get no ratio', () => {
    expect(groupRatio({ value: 5, unit: 'count' }, { value: 4, unit: 'count' }, { comparableAcrossRaces: false })).toBeNull();
    expect(groupRatio({ value: 5, unit: 'count' }, { value: 4, unit: 'count' }, { hidden: true, comparableAcrossRaces: true })).toBeNull();
  });
});

describe('real data path', () => {
  test('every ratio on the real page data is finite and positive or null; none comes from the stored fields', () => {
    for (const ind of list()) {
      if (ind.pair?.ratio != null) {
        expect(Number.isFinite(ind.pair.ratio)).toBe(true);
        expect(ind.pair.ratio).toBeGreaterThan(0);
      }
      const r = ind.supplement?.overRepresentationRatio;
      if (r != null) { expect(Number.isFinite(r)).toBe(true); expect(r).toBeCloseTo(ind.supplement!.blackJailShare! / ind.supplement!.blackPopulationShare!, 6); }
    }
  });
  test('while the registry is loading ratios are undecided (undefined), not guessed', () => {
    const rows = list(HOME, SUPP, null).filter((r) => r.pair);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.pair!.ratio).toBeUndefined();
  });
  test('domains resolve through canonicalDomain and use the 14 canonical domains', () => {
    for (const r of list()) expect(CANONICAL_DOMAINS).toContain(r.domainSlug);
    expect(byId(list(), 'workforce.acs_ne_unemp_by_education_2023').domainSlug).toBe('workforce_development');
    expect(domainFilterFromSearch('?domains=workforce', ['workforce_development', 'health'])).toBe('workforce_development');
    expect(domainFilterFromSearch('?domain=justice', ['health'])).toBeNull();
    expect(domainFilterFromSearch('?domain=justice', ['criminal_justice', 'health'])).toBe('criminal_justice');
    expect(domainFilterFromSearch('?domains=civic_engagement,health', ['civic', 'health'])).toBe('civic');
    expect(domainFilterFromSearch('?domain=social-justice', ['social_justice'])).toBe('social_justice');
  });
  test('indicator counts come from data: home_stats domains total equals the registry count', () => {
    const counts = domainIndicatorCounts(HOME);
    const total = Array.from(counts.values()).reduce((a, b) => a + b, 0);
    expect(total).toBe(indicatorCount(REGISTRY));
    expect(counts.size).toBe(CANONICAL_DOMAINS.length);
  });
});
