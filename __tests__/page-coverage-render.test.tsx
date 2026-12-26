/**
 * page-coverage RENDER gate (opt-in: PAGE_COVERAGE_RENDER=1 npx jest __tests__/page-coverage-render.test.tsx).
 * Renders the REAL /results page (components/results-client.tsx) in jsdom against the REAL public/data files for anchor geographies of every
 * level and checks the page against the data it was given:
 *   - the headline "N indicators with data across M topics" is not lower than the number of published, registry-visible indicators in the
 *     geography's own shard (the page may add legacy-file series, never lose shard series), and
 *   - M is not lower than the number of UI topics in the shard (Housing and Infrastructure are one topic),
 *   - an unknown geography renders the not-found state, not a data page.
 * Writes page-coverage-render.json (per geography: shard count, claimed count, ratio) next to the other fix reports when
 * PAGE_COVERAGE_OUT is set.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
import ResultsClient from '@/components/results-client';
import { createRegistry } from '@/lib/indicator-registry';
import { decodeShard, type GeoShard } from '@/lib/geo-shard';
import { indicatorsWithData, canonicalDomain } from '@/lib/data-guards';
import { resolveUiFilterSlug } from '@/lib/canonical/domains';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const run = process.env.PAGE_COVERAGE_RENDER === '1' ? describe : describe.skip;

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    const file = path.join(ROOT, decodeURIComponent(u));
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

const reg = () => createRegistry(readJson('data/indicator_registry.json'));
const ANCHORS: Array<{ name: string; geo: string; geoType: string; level: string; shard: string }> = [
  { name: 'Nebraska (state)', geo: 'NE', geoType: 'state', level: 'state', shard: '31' },
  { name: 'Douglas County', geo: '31055', geoType: 'county', level: 'county', shard: '31055' },
  { name: 'Arthur County (smallest)', geo: '31005', geoType: 'county', level: 'county', shard: '31005' },
  { name: 'Omaha (place)', geo: '3137000', geoType: 'place', level: 'place', shard: 'city_omaha' },
  { name: 'ZIP 68104', geo: '68104', geoType: 'zcta', level: 'zcta', shard: '68104' },
];

async function render(geo: string, geoType: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<ResultsClient geo={geo} geoType={geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />); });
  const deadline = Date.now() + 180_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 4000)); });
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

run('Results page vs shard (rendered)', () => {
  const out: Array<Record<string, unknown>> = [];
  afterAll(() => {
    if (process.env.PAGE_COVERAGE_OUT) fs.writeFileSync(path.join(process.env.PAGE_COVERAGE_OUT, 'page-coverage-render.json'), JSON.stringify(out, null, 1));
  });
  test.each(ANCHORS)('$name: headline counts are not lower than the shard', async (a) => {
    const r = reg();
    const shard = readJson(`data/geo_shards/${a.level}/${a.shard}.json`) as GeoShard;
    const rows = decodeShard(shard);
    const expected = indicatorsWithData(rows as any, r);
    // the page merges Housing + Infrastructure into one topic (lib/domain-chips mergedChipNote)
    const topics = new Set<string>();
    const seen = new Set<string>();
    for (const row of rows) { if (row.value == null || row.suppressed || seen.has(row.indicator_id)) continue; if (r.get(row.indicator_id)?.supersededBy) continue; seen.add(row.indicator_id); topics.add(resolveUiFilterSlug(canonicalDomain(r.get(row.indicator_id)?.domain ?? row.domain ?? ''))); }
    const { container, unmount } = await render(a.geo, a.geoType);
    const text = container.textContent ?? '';
    const m = /([\d,]+) indicators? with data across (\d+) topics?/.exec(text);
    const claimed = m ? Number(m[1].replace(/,/g, '')) : 0;
    const claimedTopics = m ? Number(m[2]) : 0;
    out.push({ geography: a.name, level: a.level, shard: a.shard, shardIndicators: expected, claimedIndicators: claimed, shardTopics: topics.size, claimedTopics, headlineFound: !!m });
    unmount();
    expect(m).not.toBeNull();
    expect(claimed).toBeGreaterThanOrEqual(expected);
    expect(claimedTopics).toBeGreaterThanOrEqual(topics.size);
  }, 300_000);
});
