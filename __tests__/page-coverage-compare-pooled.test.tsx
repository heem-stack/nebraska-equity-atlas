/**
 * Series that exist only for pooled areas (region level, several counties combined) are NOT offered in the Compare picker and NOT counted as missing,
 * but they are NAMED: buildCatalog returns them in `pooledAreaOnly` and the Compare page says they exist and where to get them (page-coverage gate B5).
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildCatalog } from '@/lib/compare-data';
import CompareClient from '@/app/analyze/compare/compare-client';

(global as unknown as { React: typeof React }).React = React;

const meta = (label: string, extra: Record<string, unknown> = {}) => ({ label, domain: 'demographics', ...extra });
const REG: Record<string, ReturnType<typeof meta>> = {
  acs_pop: meta('Population'),
  rural_pool_population: meta('Population of the pooled area', { pooled_area: true }),
  nea_edu_ipeds_x_rural_pool: meta('Fall enrollment, pooled area', { pooled_area: true, domain: 'education' }),
};
const registry = { ids: () => Object.keys(REG), get: (id: string) => REG[id] as never, label: (id: string) => REG[id].label };

describe('pooled-area-only series on Compare', () => {
  const cat = buildCatalog(registry as never, [
    { id: 'acs_pop', levels: { county: 3 }, published: { county: 3 } },
    { id: 'rural_pool_population', levels: { region: 17 }, published: { region: 17 } },
    { id: 'nea_edu_ipeds_x_rural_pool', levels: { region: 9 }, published: { region: 9 } },
  ] as never);

  test('named in pooledAreaOnly, not offered, not counted as missing or unavailable', () => {
    expect(cat.pooledAreaOnly.map((u) => u.id).sort()).toEqual(['nea_edu_ipeds_x_rural_pool', 'rural_pool_population']);
    expect(cat.servableIds.has('rural_pool_population')).toBe(false);
    expect(cat.entries.map((e) => e.id)).toEqual(['acs_pop']);
    expect(cat.unavailable).toEqual([]);
    expect(cat.legacyOnly).toBe(0);
  });

  test('the page says they exist, why they are not offered and lists them', () => {
    const html = renderToStaticMarkup(<CompareClient catalog={cat.entries} legacyOnly={cat.legacyOnly} unavailable={cat.unavailable} pooledAreaOnly={cat.pooledAreaOnly} />);
    expect(html).toMatch(/2 more series exist only for pooled areas/);
    expect(html).toMatch(/no rate ratio, ranking or equity score/);
    expect(html).toContain('Population of the pooled area');
    expect(html).toContain('href="/downloads"');
  });

  test('no note when there are none', () => {
    const html = renderToStaticMarkup(<CompareClient catalog={cat.entries} pooledAreaOnly={[]} />);
    expect(html).not.toMatch(/pooled areas/);
  });
});
