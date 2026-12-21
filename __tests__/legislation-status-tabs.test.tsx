/**
 * LEG-1 / LEG-2 / LEG-3 regression tests (live-test 2026-12-21).
 *
 * LEG-1/2: /legislation "All" read 10,989 (NE) / 3,768 (federal) but the status tabs summed to
 * 10,957 / 3,767. Root cause: STATUS_TABS and statusCounts hardcoded four statuses, while the data
 * carries raw status code '3' ("Enrolled", 32 NE bills) and one federal "Enrolled" bill that no tab
 * counted or could filter to. Contract tested here: every status present in the data has a tab, an
 * unmapped/blank status lands in a visible "Other" bucket, and the tab counts always sum to All, for
 * every domain/chamber/search/equity filter.
 *
 * LEG-3: the seven "(est.)" glossary buttons in the Equity Gap Index were announced as just "(est.)".
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import LegislationClient, {
  OTHER_STATUS,
  STATUS_ORDER,
  mapRawStatus,
  statusBucket,
  type EquityGapEntry,
} from '../components/legislation-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function rawState(id: string, status: string, domain = 'Economics', over: Record<string, unknown> = {}) {
  return {
    bill_id: id, bill_number: id.toUpperCase(), bill_type: 'B', body: 'S', title: `Bill ${id}`, description: 'd',
    status, status_date: '2025-02-01', last_action: 'x', last_action_date: '2025-02-01',
    equity_keyword: 'False', keywords: '', url: `https://legiscan.com/NE/bill/${id}/2025`,
    equity_domain: domain, equity_domains: [domain], domain_confidence: 0.9, ...over,
  };
}
function fed(id: string, status: string, domain = 'health', over: Record<string, unknown> = {}) {
  return {
    bill_id: id, bill_number: id.toUpperCase(), title: `Fed ${id}`, description: 'd', state: 'US', session: '119th Congress',
    status, url: '', last_action: '', last_action_date: '', status_date: '2025-03-01',
    equity_domain: domain, equity_domains: [domain], domain_tags: [],
    equity_keyword: false, domain_confidence: 0.9, chamber: 'U.S. House', sponsor: '', ...over,
  };
}

// NE: 1 introduced, 1 engrossed, 3 enrolled (code '3'), 1 passed, 1 failed, 1 unknown code '99'.
const STATE_BILLS = [
  rawState('a1', '1'), rawState('a2', '2'), rawState('a3', '3'), rawState('a4', '3', 'Health'),
  rawState('a5', '3', 'Health'), rawState('a6', '4'), rawState('a7', '6'), rawState('a8', '99'),
];
// Federal: includes the Enrolled bill, a status LegiScan could add later, and a blank one.
const FED_BILLS = [
  fed('f1', 'Introduced'), fed('f2', 'Enrolled'), fed('f3', 'Passed', 'education', { chamber: 'U.S. Senate' }),
  fed('f4', 'Vetoed'), fed('f5', 'Some Future Status'), fed('f6', ''),
];

const GAPS: EquityGapEntry[] = [
  { domain: 'economics', label: 'Economics', score: 20, color: '#1a4480', max_rr: 2, driving_race: 'black', methodology: 'evidence_based_estimate' },
  { domain: 'health', label: 'Health', score: 18, color: '#2e8540', max_rr: 2, driving_race: 'black', methodology: 'evidence_based_estimate' },
  { domain: 'housing_infrastructure', label: 'Housing & Infrastructure', score: 10, color: '#d83933', max_rr: 2, driving_race: 'black', methodology: 'evidence_based_estimate' },
  { domain: 'education', label: 'Education', score: 30, color: '#005ea2', max_rr: 2, driving_race: 'black', methodology: 'allrace_data' },
];

function mockFetch(url: string) {
  const body = url.includes('legislation_federal_bills') ? FED_BILLS
    : url.includes('legislation_bills_v2') ? STATE_BILLS
    : [];
  return Promise.resolve({ ok: true, json: async () => body } as Response);
}

function click(el: Element) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

describe('status helpers', () => {
  test('every raw status code in RAW_STATUS_MAP resolves to a known tab id', () => {
    for (const code of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']) {
      const s = mapRawStatus(code);
      expect(STATUS_ORDER).toContain(s);
      expect(statusBucket(s)).toBe(s);
    }
  });

  test('Enrolled is a first-class status, not folded into another', () => {
    expect(mapRawStatus('3')).toBe('Enrolled');
    expect(STATUS_ORDER).toContain('Enrolled');
    expect(statusBucket('Enrolled')).toBe('Enrolled');
  });

  test('unmapped, blank and missing statuses land in the visible Other bucket, never in Introduced', () => {
    expect(mapRawStatus('99')).toBe(OTHER_STATUS);
    expect(mapRawStatus('')).toBe(OTHER_STATUS);
    expect(statusBucket('Some Future Status')).toBe(OTHER_STATUS);
    expect(statusBucket('')).toBe(OTHER_STATUS);
    expect(statusBucket(undefined as unknown as string)).toBe(OTHER_STATUS);
    expect(OTHER_STATUS).toBe('Other');
  });
});

describe('LegislationClient status tabs and (est.) labels', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = global.fetch;

  async function render() {
    window.history.replaceState({}, '', '/legislation');
    await act(async () => {
      root = createRoot(container);
      root.render(<LegislationClient domainEquityData={GAPS} />);
    });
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
  });

  function tabs(): { label: string; n: number; el: HTMLButtonElement }[] {
    return [...container.querySelectorAll('[aria-label="Filter by status"] [role="tab"]')].map((el) => {
      const text = (el.textContent ?? '').trim();
      const m = text.match(/^(.*?)\s*\((\d+)\)$/);
      if (!m) throw new Error(`unparseable tab "${text}"`);
      return { label: m[1], n: Number(m[2]), el: el as HTMLButtonElement };
    });
  }
  function expectTabsSumToAll() {
    const t = tabs();
    const all = t.find((x) => x.label === 'All');
    expect(all).toBeTruthy();
    const sum = t.filter((x) => x.label !== 'All').reduce((s, x) => s + x.n, 0);
    expect({ all: all!.n, sum }).toEqual({ all: all!.n, sum: all!.n });
    return t;
  }
  function sourceTab(prefix: string) {
    const b = [...container.querySelectorAll('button')].find((x) => (x.textContent ?? '').startsWith(prefix));
    if (!b) throw new Error(`no source tab ${prefix}`);
    return b;
  }
  function chip(label: string) {
    const b = [...container.querySelectorAll('button')].find((x) => (x.textContent ?? '').replace(/\s*\(\d+\)\s*$/, '').trim() === label);
    if (!b) throw new Error(`no chip ${label}`);
    return b;
  }

  test('LEG-1: NE tabs include Enrolled and an Other bucket, and sum to All', async () => {
    await render();
    const t = expectTabsSumToAll();
    const by = Object.fromEntries(t.map((x) => [x.label, x.n]));
    expect(by.All).toBe(STATE_BILLS.length);
    expect(by.Enrolled).toBe(3);
    expect(by.Other).toBe(1);
    expect(by.Introduced).toBe(1);
    expect(by.Failed).toBe(1);
  });

  test('LEG-1: clicking the Enrolled tab lists exactly the enrolled bills', async () => {
    await render();
    await act(async () => click(tabs().find((x) => x.label === 'Enrolled')!.el));
    expect(container.querySelector('.legislation-count')?.textContent).toMatch(/^3 bills/);
    expect(container.querySelectorAll('.legislation-status-badge')).toHaveLength(3);
    for (const b of container.querySelectorAll('.legislation-status-badge')) expect(b.textContent).toBe('Enrolled');
  });

  test('LEG-2: federal tabs include Enrolled, Vetoed and Other, and sum to All', async () => {
    await render();
    await act(async () => click(sourceTab('Federal Bills')));
    const t = expectTabsSumToAll();
    const by = Object.fromEntries(t.map((x) => [x.label, x.n]));
    expect(by.All).toBe(FED_BILLS.length);
    expect(by.Enrolled).toBe(1);
    expect(by.Vetoed).toBe(1);
    expect(by.Other).toBe(2);
  });

  test('tab counts sum to All under every domain, equity, search and chamber filter', async () => {
    await render();
    for (const src of ['Nebraska Bills', 'Federal Bills']) {
      await act(async () => click(sourceTab(src)));
      expectTabsSumToAll();
      for (const d of ['Economics', 'Health', 'Education']) {
        await act(async () => click(chip(d)));
        expectTabsSumToAll();
        await act(async () => click(chip(d)));
      }
      await act(async () => click([...container.querySelectorAll('button')].find((x) => x.textContent?.includes('Show equity-relevant bills only'))!));
      expectTabsSumToAll();
      await act(async () => click([...container.querySelectorAll('button')].find((x) => x.textContent?.includes('Show equity-relevant bills only'))!));
    }
  });

  test('a status badge never reads as another status: unknown status shows as Other', async () => {
    await render();
    await act(async () => click(tabs().find((x) => x.label === 'Other')!.el));
    const badges = [...container.querySelectorAll('.legislation-status-badge')].map((b) => b.textContent);
    expect(badges).toEqual(['Other']);
  });

  test('LEG-3: every (est.) button has an accessible name carrying its domain', async () => {
    await render();
    const est = [...container.querySelectorAll('button')].filter((b) => (b.textContent ?? '').includes('(est.)'));
    expect(est).toHaveLength(3);
    // GlossaryTerm (not in this change's file set) renders a bare <button>, so the name is built from
    // the button's content; an aria-label, if one is ever added there, wins -- same rule as accname.
    const names = est.map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim());
    for (const n of names) expect(n.replace('(est.)', '').trim()).not.toBe('');
    for (const n of names) expect(n).toContain('(est.)');
    expect(names.some((n) => n.includes('Economics'))).toBe(true);
    expect(names.some((n) => n.includes('Health'))).toBe(true);
    expect(names.some((n) => n.includes('Housing & Infrastructure'))).toBe(true);
    for (const n of names) expect(n.toLowerCase()).toContain('estimate');
    expect(new Set(names).size).toBe(names.length);
  });
});
