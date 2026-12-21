/**
 * /search + Home domain labels and accessible names (live-test defects MINOR-01, MINOR-02, HOME-1):
 *  - every domain label on the site is the canonical display_label of public/data/domains_meta.json (Workforce Development, not
 *    "Workforce"); the one display merge (housing + infrastructure) keeps its own label;
 *  - each /search category checkbox has a clean accessible name "<Label>, <n> indicators" (the count badge was fused to the label);
 *  - Home explains why the chip row has one chip fewer than the "N domains" tile, derived from the data.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import domainsMeta from '../public/data/domains_meta.json';
import homeStats from '../public/data/home_stats.json';
import { domainChips, mergedChipNote } from '../lib/domain-chips';
import { domainLabel } from '../lib/data-guards';
import { DOMAIN_LABELS } from '../lib/domain-constants';
import TopicPills from '../components/topic-pills';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockParams = new URLSearchParams('');
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => mockParams,
}));

const SearchSidebar = require('../components/search-sidebar').default as React.ComponentType;

const META = domainsMeta as { domain: string; display_label: string }[];

async function mount(el: React.ReactElement): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}

describe('one canonical label per domain', () => {
  test('domainLabel(domain) is the domains_meta display_label for all 14 domains', () => {
    expect(META).toHaveLength(14);
    for (const { domain, display_label } of META) expect(domainLabel(domain)).toBe(display_label);
  });

  test('the label-only alias "workforce" and DOMAIN_LABELS agree with the canonical label', () => {
    expect(DOMAIN_LABELS.workforce).toBe('Workforce Development');
    expect(DOMAIN_LABELS.workforce_development).toBe('Workforce Development');
  });

  test('every chip label is a canonical label or the housing + infrastructure merge label', () => {
    const canonical = new Set(META.map((m) => m.display_label));
    for (const c of domainChips()) {
      if (c.slug === 'housing') expect(c.label).toBe('Housing & Infrastructure');
      else expect(canonical.has(c.label)).toBe(true);
    }
    expect(domainChips().find((c) => c.slug === 'workforce')?.label).toBe('Workforce Development');
  });
});

describe('/search category checkboxes', () => {
  beforeEach(() => { mockParams = new URLSearchParams(''); });

  test('each category checkbox is named "<label>, <n> indicators" with no fused digits', async () => {
    const { container } = await mount(<SearchSidebar />);
    const chips = domainChips();
    const names = chips.map((c) => `${c.label}, ${c.count} indicators`);
    const boxes = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .filter((b) => chips.some((c) => (b.getAttribute('aria-label') ?? b.closest('label')?.textContent ?? '').startsWith(c.label)));
    expect(boxes.length).toBe(chips.length);
    const accessible = boxes.map((b) => b.getAttribute('aria-label'));
    expect(accessible).toEqual(names);
    expect(new Set(accessible).size).toBe(accessible.length);
  });

  test('the sidebar category list shows the canonical Workforce Development label', async () => {
    const { container } = await mount(<SearchSidebar />);
    const text = container.textContent ?? '';
    expect(text).toContain('Workforce Development');
    expect(text).not.toMatch(/Workforce\d/);
  });
});

describe('Home topic chips reconcile with the domain tile (HOME-1)', () => {
  test('mergedChipNote names the merged domains and chips + merged extras equal the domain total', () => {
    const note = mergedChipNote();
    expect(note).toBe('Housing and Infrastructure are shown together.');
    const chips = domainChips();
    const mergedExtra = META.filter((m) => m.domain === 'housing' || m.domain === 'infrastructure').length - 1;
    expect(chips.length + mergedExtra).toBe(homeStats.totalDomains);
  });

  test('TopicPills renders the caption next to the chips', async () => {
    const { container } = await mount(<TopicPills />);
    expect(container.textContent).toContain('Housing and Infrastructure are shown together.');
    expect(container.querySelectorAll('a.topic-pill').length).toBe(domainChips().length);
  });
});
