/**
 * LEG-3, left panel: the Equity Gap Index in app/legislation/page.tsx rendered each "(est.)" glossary
 * button with no domain, so a screen reader heard seven identical "(est.)" buttons. Each button's accessible
 * name must now carry its domain. (The Equity Disparity Impact cards in legislation-client.tsx are covered
 * in legislation-status-tabs.test.tsx.)
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('@/public/data/nebraska-counties.geojson', () => ({ features: [] }), { virtual: true });
jest.mock('@/components/legislation-client', () => ({ __esModule: true, default: () => null }));

import LegislationPage from '../app/legislation/page';
import equityGaps from '../public/data/legislation_equity_gaps.json';

(global as unknown as { React: typeof React }).React = React;

describe('Equity Gap Index (est.) buttons', () => {
  const html = renderToStaticMarkup(<LegislationPage />);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const estimated = (equityGaps as { label: string; methodology?: string }[]).filter((g) => g.methodology === 'evidence_based_estimate');
  const buttons = [...doc.querySelectorAll('.leg-gap-bars button')];

  test('one (est.) button per estimated domain', () => {
    expect(estimated.length).toBeGreaterThan(0);
    expect(buttons).toHaveLength(estimated.length);
  });

  test('each button name includes its own domain label and is unique', () => {
    const names = buttons.map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim());
    estimated.forEach((g, i) => {
      expect(names[i]).toContain('(est.)');
      expect(names[i]).toContain(g.label);
    });
    expect(new Set(names).size).toBe(names.length);
  });
});
