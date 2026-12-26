/**
 * Live re-test of release 6, findings N1 and N2 (both low).
 *
 * N1  On McCook the "Source:" choice read "Shards Mccook": a place's rows come from the per-geography shard
 *     (/data/geo_shards/place/city_mccook.json), and cleanSourceLabel() title-cased that file's path like any other data
 *     file name, so the shard slug became the source's name. A shard url is the atlas's own compiled per-place data; it
 *     is never a reader-facing source name, whatever the place is called (McCook, McCool Junction, Archer CDP ...).
 * N2  The expanded "Small population" note read "small aian population": it interpolated the raw race code instead of
 *     the display label every other place on the page uses.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';
import { RACE_LABELS } from '@/lib/canonical/race';
import { cleanSourceLabel, smallPopulationNote } from '@/lib/results-format';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'economics', shard: true }],
}));

import ResultsClient from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('N1: a shard url is never a source name', () => {
  const PLACES = ['city_mccook', 'city_mccool_junction', 'city_mcgrew', 'city_mclean', 'city_archer_cdp', 'city_omaha', 'city_offutt_afb_cdp'];

  test.each(PLACES)('%s: the v1 and v2 shard urls name the atlas place data, never a shard slug', (id) => {
    const urls = [`/data/geo_shards/place/${id}.json`, `/data/geo_shards_v2/s/place/${id}.0123abcd.json`];
    for (const url of urls) {
      const label = cleanSourceLabel(url);
      expect(label).toBe('Nebraska Equity Atlas place data');
      expect(label).not.toMatch(/shard/i);
    }
  });

  test('county, state, ZIP and tract shards are named by their level', () => {
    expect(cleanSourceLabel('/data/geo_shards/county/31055.json')).toBe('Nebraska Equity Atlas county data');
    expect(cleanSourceLabel('/data/geo_shards/state/NE.json')).toBe('Nebraska Equity Atlas state data');
    expect(cleanSourceLabel('/data/geo_shards/zcta/68102.json')).toBe('Nebraska Equity Atlas ZIP code data');
    expect(cleanSourceLabel('/data/geo_shards/tract/31055000100.json')).toBe('Nebraska Equity Atlas tract data');
  });

  test('the two sources McCook offers for one indicator read differently (a choice of identical names is no choice)', () => {
    const labels = ['/data/geo_city_data.json', '/data/geo_shards/place/city_mccook.json'].map(cleanSourceLabel);
    expect(new Set(labels).size).toBe(2);
    expect(labels.join(' ')).not.toMatch(/shard/i);
  });

  test('real data files keep their names', () => {
    expect(cleanSourceLabel('/data/geo_indicators_health_r1_allrace.json')).toBe('Health');
    expect(cleanSourceLabel('/data/geo_indicators_bls_laus_county.json')).toBe('BLS LAUS');
  });
});

describe('N2: the small-population note names the group, not its code', () => {
  const CODES = Object.keys(RACE_LABELS).filter((c) => c !== 'all');

  test.each(CODES)('%s: the note says "%s" by its display label', (code) => {
    const body = smallPopulationNote(code);
    const label = RACE_LABELS[code as keyof typeof RACE_LABELS];
    expect(body).toContain(`a small ${label} population`);
    // the raw code (lowercase, as it leaked) must not appear as a word of its own
    if (code !== label.toLowerCase()) expect(body).not.toMatch(new RegExp(`\\b${code}\\b`));
  });

  test('aliases that reach the page as raw codes (poc, multi) resolve to the same labels', () => {
    expect(smallPopulationNote('poc')).toContain('a small Composite of groups of color (definition not published by the source) population');
    expect(smallPopulationNote('multi')).toContain('a small Two or more races population');
    expect(smallPopulationNote('aian')).not.toMatch(/\baian\b/);
  });
});

// ── component: a ZIP with a small AIAN sample shows the note with the label ─────────────────────────────────────────────
const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();
const zipRows = ['all', 'aian'].map((race) => ({
  indicator_id: 'zz_rate', indicator: 'Zz Rate', domain: 'economics', unit: 'percent_0_100', race_group: race,
  value: race === 'all' ? 12 : 31, year: 2022, geography_id: '68102', geography_level: 'zcta', geography_name: '68102',
}));
const SHARD = encodeShard({ level: 'zcta', id: '68102', gid: '68102', gn: '68102' }, zipRows as never);

function stub() {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => ({ levels: { zcta: { '68102': { rows: 2 } } } }) };
    if (u === '/data/geo_shards/zcta/68102.json') return { ok: true, status: 200, json: async () => SHARD };
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index|geo_city_data/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
}

describe('N2 on the page', () => {
  test('ZIP + AIAN: the Small population note expands to "American Indian/Alaska Native", not "aian"', async () => {
    stub();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo="68102" geoType="zcta" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
    });
    const deadline = Date.now() + 120_000;
    while (!container.querySelector('table tbody tr') && Date.now() < deadline) {
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    }
    const text = container.textContent ?? '';
    expect(text).toContain('Small population: estimates may be unreliable');
    expect(text).toContain('a small American Indian/Alaska Native population');
    expect(text).not.toMatch(/small aian population/);
    act(() => root.unmount());
    container.remove();
  }, 150_000);
});
