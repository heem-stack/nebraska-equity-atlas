/**
 * /legislation guards: the domain filter is the 14 canonical data domains (derived from CANONICAL_DOMAINS, never
 * a hardcoded count), old slugs resolve through canonicalDomain, no raw slug reaches the reader, and a missing,
 * zero, non-finite or suppressed ratio prints "n/a" instead of 0.00x / Infinity / NaN.
 * The page shows no indicator values (only bill metadata, scores and the precomputed gap ratio); the guards
 * below cover every number it does show.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import equityGaps from '../public/data/legislation_equity_gaps.json';
import { CANONICAL_DOMAINS, canonicalDomain, domainLabel } from '../lib/data-guards';
import {
  FILTER_DOMAINS,
  POLICY_TOPICS,
  analyzeHref,
  domainsFromSearch,
  formatGapRatio,
  gapCoverage,
  gapCovers,
  gapMatchesFilter,
  gapPanelSubtitle,
  gapRatio,
  parseDomainParam,
  raceIndicatorIdsForDomains,
  resolveBillDomain,
  resolveBillDomains,
  resultsHref,
  topicLabel,
} from '../lib/legislation-domains';
import { createRegistry } from '../lib/indicator-registry';
import LegislationClient, { type EquityGapEntry } from '../components/legislation-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('domains are derived from the 14 canonical domains', () => {
  test('FILTER_DOMAINS is exactly CANONICAL_DOMAINS (14)', () => {
    expect(CANONICAL_DOMAINS).toHaveLength(14);
    expect(FILTER_DOMAINS).toEqual(CANONICAL_DOMAINS);
  });

  test('policy topics are not data domains', () => {
    for (const t of POLICY_TOPICS) expect(CANONICAL_DOMAINS).not.toContain(t.slug);
    expect(POLICY_TOPICS.map((t) => t.slug)).toContain('civil_rights');
  });

  test('every filter slug has a reader label that is not the raw slug', () => {
    for (const d of [...FILTER_DOMAINS, ...POLICY_TOPICS.map((t) => t.slug)]) {
      const label = topicLabel(d);
      expect(label).not.toMatch(/_/);
      expect(label).not.toBe(d);
    }
    expect(topicLabel('workforce_development')).toBe(domainLabel('workforce_development'));
    expect(topicLabel('civil_rights')).toBe('Civil Rights');
  });

  test('the equity-gap file covers all 14 domains (housing + infrastructure share one score)', () => {
    const cov = gapCoverage(equityGaps);
    expect(cov.domains).toBe(14);
    expect(cov.scored).toBe(equityGaps.length);
    expect(cov.unscored).toEqual([]);
    expect(gapCovers('housing_infrastructure')).toEqual(['housing', 'infrastructure']);
    const sub = gapPanelSubtitle(equityGaps);
    expect(sub).toContain('14 domains');
    expect(sub).not.toContain('13 domains');
    expect(sub).toContain('Housing and Infrastructure');
  });
});

describe('aliases and old URLs resolve through canonicalDomain', () => {
  test.each([
    ['justice', 'criminal_justice'],
    ['workforce', 'workforce_development'],
    ['Workforce', 'workforce_development'],
    ['civic_engagement', 'civic'],
    ['Criminal Justice', 'criminal_justice'],
    ['Social Services', 'social_services'],
    ['Child & Family Welfare', 'child_family_welfare'],
    ['civil_rights', 'civil_rights'],
    ['Civil Rights', 'civil_rights'],
    ['Other', 'other'],
    ['Policy & Legislation', 'other'],
  ])('%s -> %s', (raw, want) => {
    expect(resolveBillDomain(raw)).toBe(want);
  });

  test('unknown tags and blanks are dropped, duplicates collapse', () => {
    expect(resolveBillDomain('made_up_thing')).toBeNull();
    expect(resolveBillDomain('')).toBeNull();
    expect(resolveBillDomain(null)).toBeNull();
    expect(resolveBillDomains(['workforce', 'Workforce', 'workforce_development', 'nope'])).toEqual(['workforce_development']);
  });

  test('?domains= and ?domain= resolve', () => {
    expect(parseDomainParam('justice,workforce')).toEqual(['criminal_justice', 'workforce_development']);
    expect(domainsFromSearch('?domains=justice,workforce')).toEqual(['criminal_justice', 'workforce_development']);
    expect(domainsFromSearch('?domain=health&x=1')).toEqual(['health']);
    expect(domainsFromSearch('')).toEqual([]);
    expect(canonicalDomain('justice')).toBe('criminal_justice');
  });

  test('gap entries match filters by canonical domain, including the merged housing score', () => {
    expect(gapMatchesFilter('housing_infrastructure', ['infrastructure'])).toBe(true);
    expect(gapMatchesFilter('housing_infrastructure', ['housing'])).toBe(true);
    expect(gapMatchesFilter('workforce_development', ['workforce_development'])).toBe(true);
    expect(gapMatchesFilter('workforce_development', ['economics'])).toBe(false);
  });

  test('links: analyze route exists per domain; results link only for data domains', () => {
    expect(analyzeHref('justice')).toBe('/analyze/justice');
    expect(analyzeHref('social_justice')).toBe('/analyze');
    expect(resultsHref('workforce')).toBe('/results?domains=workforce_development');
    expect(resultsHref('civil_rights')).toBeNull();
    expect(resultsHref('other')).toBeNull();
  });
});

describe('a ratio is a number > 0 or "n/a"', () => {
  test.each([
    [0, 'n/a'],
    [-1.2, 'n/a'],
    [NaN, 'n/a'],
    [Infinity, 'n/a'],
    [-Infinity, 'n/a'],
    [null, 'n/a'],
    [undefined, 'n/a'],
    ['*', 'n/a'],
    ['n/a', 'n/a'],
    ['abc', 'n/a'],
  ])('%p -> %s', (v, want) => {
    expect(gapRatio(v as number)).toBeNull();
    expect(formatGapRatio(v as number)).toBe(want);
  });

  test('a real ratio is shown to two decimals; numeric strings parse', () => {
    expect(formatGapRatio(5.366)).toBe('5.37×');
    expect(formatGapRatio('1.7')).toBe('1.70×');
    expect(gapRatio(1)).toBe(1);
  });

  test('every ratio in the shipped equity-gap file is valid', () => {
    for (const g of equityGaps) expect(gapRatio(g.max_rr)).not.toBeNull();
  });
});

describe('race basis ids', () => {
  const reg = createRegistry({
    schemaVersion: 1,
    indicators: {
      a_rate: { label: 'A', domain: 'workforce', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, race_basis: 'acs_iteration' },
      a_count: { label: 'B', domain: 'workforce', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false },
      a_hidden: { label: 'C', domain: 'workforce', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: true, hidden: true },
      a_old: { label: 'D', domain: 'workforce', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'neutral', comparableAcrossRaces: true, supersededBy: 'a_rate' },
      e_rate: { label: 'E', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'neutral', comparableAcrossRaces: true },
    },
  });
  test('only shown, race-comparable indicators of the given domains (workforce alias resolves)', () => {
    expect(raceIndicatorIdsForDomains(reg, ['workforce_development'])).toEqual(['a_rate']);
    expect(raceIndicatorIdsForDomains(reg, ['economics'])).toEqual(['e_rate']);
    expect(raceIndicatorIdsForDomains(null, ['economics'])).toEqual([]);
  });
  test('a malformed registry yields no ids instead of throwing', () => {
    expect(raceIndicatorIdsForDomains(createRegistry([] as never), ['economics'])).toEqual([]);
  });
});

// ─── rendered component ──────────────────────────────────────────────────────────

const STATE_BILL = {
  bill_id: 's1', bill_number: 'LB1', bill_type: 'B', body: 'S', title: 'Jobs bill', description: 'd',
  status: '1', status_date: '2025-02-01', last_action: 'intro', last_action_date: '2025-02-01',
  equity_keyword: 'True', keywords: '', url: 'https://legiscan.com/NE/bill/LB1/2025',
  equity_domain: 'Workforce', equity_domains: ['Workforce', 'Criminal Justice'], domain_confidence: 0.9,
};
const FED_BILL = {
  bill_id: 'f1', bill_number: 'HR1', title: 'Rights bill', description: 'd', state: 'US', session: '119th Congress',
  status: 'Introduced', url: '', last_action: '', last_action_date: '', status_date: '2025-03-01',
  equity_domain: 'civil_rights', equity_domains: ['civil_rights', 'justice'], domain_tags: [],
  equity_keyword: true, domain_confidence: 0.9, chamber: 'U.S. House', sponsor: '',
};
const REGISTRY_DOC = {
  schemaVersion: 1,
  indicators: {
    acs_unemployment_rate: { label: 'Unemployment rate', domain: 'workforce_development', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, race_basis: 'acs_iteration' },
  },
};

const GAPS: EquityGapEntry[] = [
  { domain: 'workforce_development', label: 'Workforce Development', score: 28, color: '#4d2c91', max_rr: 2.227, driving_race: 'black', methodology: 'allrace_data' },
  { domain: 'economics', label: 'Economics', score: 20, color: '#1a4480', max_rr: 0, driving_race: 'black', methodology: 'allrace_data' },
  { domain: 'health', label: 'Health', score: 18, color: '#2e8540', max_rr: Number.POSITIVE_INFINITY, driving_race: 'black' },
  { domain: 'housing_infrastructure', label: 'Housing & Infrastructure', score: 10, color: '#d83933', max_rr: Number.NaN, driving_race: 'black' },
];

function mockFetch(url: string) {
  const body = url.includes('legislation_federal_bills') ? [FED_BILL]
    : url.includes('legislation_bills_v2') ? [STATE_BILL]
    : url.includes('indicator_registry') ? REGISTRY_DOC
    : [];
  return Promise.resolve({ ok: true, json: async () => body } as Response);
}

function buttons(container: HTMLElement) {
  return [...container.querySelectorAll('button')] as HTMLButtonElement[];
}
function chip(container: HTMLElement, label: string) {
  const b = buttons(container).find((x) => (x.textContent ?? '').replace(/\s*\(\d+\)\s*$/, '').trim() === label);
  if (!b) throw new Error(`no chip "${label}"`);
  return b;
}
function click(el: Element) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

describe('LegislationClient render', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = global.fetch;

  async function render(search = '') {
    window.history.replaceState({}, '', `/legislation${search}`);
    await act(async () => {
      root = createRoot(container);
      root.render(<LegislationClient domainEquityData={GAPS} />);
    });
    // let the bill + registry fetches settle
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }

  beforeEach(() => {
    global.fetch = jest.fn((u: RequestInfo | URL) => mockFetch(String(u))) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    global.fetch = originalFetch;
    window.history.replaceState({}, '', '/');
  });

  test('renders one chip per canonical domain plus a labelled policy-topic group, no raw slugs', async () => {
    await render();
    const domainGroup = container.querySelector('[aria-label="Filter by domain"]') as HTMLElement;
    const topicGroup = container.querySelector('[aria-label="Filter by policy topic"]') as HTMLElement;
    expect(domainGroup).toBeTruthy();
    expect(topicGroup).toBeTruthy();
    expect(domainGroup.querySelectorAll('button')).toHaveLength(CANONICAL_DOMAINS.length);
    expect(domainGroup.textContent).toContain('Domain (14)');
    for (const d of CANONICAL_DOMAINS) expect(domainGroup.textContent).toContain(domainLabel(d));
    expect(topicGroup.textContent).toContain('Policy topic');
    expect(topicGroup.textContent).toContain('Civil Rights');
    // civil_rights is not a data domain, so it is not in the domain group
    expect(domainGroup.textContent).not.toContain('Civil Rights');
    const text = container.textContent ?? '';
    for (const slug of [...CANONICAL_DOMAINS, 'civil_rights']) {
      if (slug.includes('_')) expect(text).not.toContain(slug);
    }
    expect(text).not.toMatch(/\b13 domains\b/);
  });

  test('chip counts use the canonical domain (workforce -> Workforce chip, justice -> Criminal Justice)', async () => {
    await render();
    expect(chip(container, domainLabel('workforce_development')).textContent).toContain('(1)');
    expect(chip(container, 'Criminal Justice').textContent).toContain('(1)');
    expect(chip(container, 'Economics').textContent).toContain('(0)');
  });

  test('old URL ?domains=justice,workforce pre-selects the canonical chips, and Clear filters resets them', async () => {
    await render('?domains=justice,workforce');
    expect(chip(container, 'Criminal Justice').getAttribute('aria-pressed')).toBe('true');
    expect(chip(container, domainLabel('workforce_development')).getAttribute('aria-pressed')).toBe('true');
    expect(chip(container, 'Economics').getAttribute('aria-pressed')).toBe('false');
    const clear = buttons(container).find((b) => b.textContent === 'Clear filters');
    expect(clear).toBeTruthy();
    await act(async () => click(clear!));
    expect(chip(container, 'Criminal Justice').getAttribute('aria-pressed')).toBe('false');
    expect(chip(container, domainLabel('workforce_development')).getAttribute('aria-pressed')).toBe('false');
  });

  test('a policy-topic chip filters bills tagged with it; a domain chip does not match it', async () => {
    await render();
    await act(async () => click(buttons(container).find((b) => b.getAttribute('role') === 'tab' && /Federal/.test(b.textContent ?? ''))!));
    expect(container.textContent).toContain('HR1');
    await act(async () => click(chip(container, 'Civil Rights')));
    expect(container.textContent).toContain('HR1');
    await act(async () => click(chip(container, 'Civil Rights')));
    await act(async () => click(chip(container, 'Economics')));
    expect(container.textContent).not.toContain('HR1');
  });

  test('zero / Infinity / NaN ratios print n/a, never 0.00x, Infinity or NaN; a real ratio prints', async () => {
    await render();
    const text = container.textContent ?? '';
    expect(text).toContain('2.23×');
    expect(text).not.toContain('0.00×');
    expect(text).not.toMatch(/Infinity|NaN/);
    expect((text.match(/Rate ratio: n\/a/g) ?? []).length).toBe(3);
    // driving race is only named next to a real ratio
    expect((text.match(/pop\. most affected/g) ?? []).length).toBe(1);
  });

  test('domain scores cover the merged housing + infrastructure card and use canonical analyze links', async () => {
    await render();
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/analyze/workforce-development');
    expect(hrefs).toContain('/analyze/housing');
    expect(hrefs.some((h) => (h ?? '').includes('/analyze?domain='))).toBe(false);
    await act(async () => click(chip(container, 'Infrastructure')));
    expect(container.textContent).toContain('Housing & Infrastructure');
    // only the equity-score cards, not the Domain filter chips (which list every domain, Workforce Development included)
    const scoreCards = (container.textContent ?? '').split('Equity Disparity Impact')[1] ?? '';
    expect(scoreCards).toContain('Housing & Infrastructure');
    expect(scoreCards).not.toContain('Workforce Development');
  });

  test('race basis note appears under the equity scores (registry-backed)', async () => {
    await render();
    const note = container.querySelector('[data-testid="race-basis-note"]');
    expect(note).toBeTruthy();
    expect(note!.textContent).toMatch(/Race and ethnicity basis/);
  });
});
