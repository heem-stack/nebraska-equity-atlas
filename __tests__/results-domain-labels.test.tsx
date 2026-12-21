/**
 * Live test (item 5): /results labelled the Workforce topic "Workforce" while the rest of the site (domains_meta.json,
 * Search, Home, the geography pages) says "Workforce Development". Every domain label on /results now comes from the shared
 * domain-label function, so the two cannot drift apart.
 */
import React from 'react';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({ __esModule: true, ADDITIONAL_DATA_FILES: [] }));
(global as unknown as { React: typeof React }).React = React;

import { DOMAIN_LABELS } from '@/components/results-client';
import { CANONICAL_DOMAINS, domainLabel } from '@/lib/data-guards';

describe('/results domain labels', () => {
  test('Workforce reads "Workforce Development", under both of its slugs', () => {
    expect(DOMAIN_LABELS.workforce).toBe('Workforce Development');
    expect(DOMAIN_LABELS.workforce_development).toBe('Workforce Development');
  });

  test('every canonical domain, and the Housing & Infrastructure merge, uses the shared label', () => {
    for (const d of [...CANONICAL_DOMAINS, 'housing_infrastructure', 'civic_engagement']) {
      expect(DOMAIN_LABELS[d]).toBe(domainLabel(d));
    }
  });

  test('the labels are the display_label of domains_meta.json, not a second hand-typed list', () => {
    const meta = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'domains_meta.json'), 'utf8').replace(/^\uFEFF/, '')) as { domain: string; display_label?: string }[];
    for (const m of meta) {
      if (m.display_label && DOMAIN_LABELS[m.domain]) expect(DOMAIN_LABELS[m.domain]).toBe(m.display_label);
    }
  });

  test('the non-domain buckets keep their own labels', () => {
    expect(DOMAIN_LABELS.all).toBe('All Domains');
    expect(DOMAIN_LABELS.zcta).toBe('ZIP Code');
    expect(DOMAIN_LABELS.other).toBe('Other');
  });
});
