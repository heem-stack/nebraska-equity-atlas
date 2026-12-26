/**
 * Live re-test of release 5, findings R1 and R2.
 *
 * R1  /results?geo=3137000&geoType=place (the raw 7-digit Census place code) loaded 7 indicators in 2 topics for Omaha,
 *     while ?geo=city_omaha loads the full place shard. shardCandidates() had no branch for a 7-digit id, so the per-place
 *     shard was never fetched and only the few legacy rows whose composite code ends in 3137000 matched. Now the code is
 *     mapped to the place's canonical id (geo_place_bridge.json) before anything else reads it, so both URLs are the same
 *     search; an unknown 7-digit code says "We could not find that place."
 * R2  A place whose every reported value is suppressed (Archer CDP: 4 values, all "exact 0/100 in a small geography")
 *     said "0 indicators with data across 2 topics" and "not enough data to compare". It now says what the values are.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';
import { isRecognizableGeo, normalizeGeoParam, resolveGeoLevel, shardCandidates, unpublishedSummary } from '@/lib/results-format';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'economics', shard: true }],
}));

import ResultsClient from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('R1: a 7-digit place code is the same search as the place id', () => {
  test('normalizeGeoParam maps a known place code to the canonical place id', () => {
    expect(normalizeGeoParam('3137000', 'place')).toBe('city_omaha');
    expect(normalizeGeoParam('3128000', 'place')).toBe('city_lincoln');
    expect(normalizeGeoParam('3137000', '')).toBe('city_omaha');
    expect(normalizeGeoParam('3137000', undefined)).toBe('city_omaha');
    expect(normalizeGeoParam(' 3137000 ', 'city')).toBe('city_omaha');
    expect(normalizeGeoParam('3137000', 'cdp')).toBe('city_omaha');
  });

  test('place codes that start with a county FIPS are still places (Agnew 3100380 starts 31003 = Antelope County)', () => {
    expect(normalizeGeoParam('3100380', 'place')).toBe('city_agnew');
  });

  test('other types and shapes are left alone', () => {
    expect(normalizeGeoParam('3137000', 'tract')).toBe('3137000');
    expect(normalizeGeoParam('3137000', 'zcta')).toBe('3137000');
    expect(normalizeGeoParam('3199999', 'place')).toBe('3199999'); // unknown: not guessed
    expect(normalizeGeoParam('31055', 'county')).toBe('31055');
    expect(normalizeGeoParam('city_omaha', 'place')).toBe('city_omaha');
    expect(normalizeGeoParam('31', '')).toBe('NE');
  });

  test('the canonical id reaches the place shard (no shard was ever requested for the raw code)', () => {
    const known = () => false;
    expect(shardCandidates('3137000', 'place', null, known)).toEqual([]); // the old behaviour, why 7 legacy rows only
    const geo = normalizeGeoParam('3137000', 'place');
    expect(shardCandidates(geo, resolveGeoLevel(geo, 'place'), null, known)).toEqual([{ level: 'place', id: 'city_omaha' }]);
  });

  test('isRecognizableGeo: a known place code is a place, an unknown 7-digit code is not', () => {
    expect(isRecognizableGeo('3137000', 'place')).toBe(true);
    expect(isRecognizableGeo('3128000')).toBe(true);
    expect(isRecognizableGeo('3199999', 'place')).toBe(false);
    expect(isRecognizableGeo('3199999')).toBe(false);
    expect(isRecognizableGeo('1234567')).toBe(false);
  });
});

// ── component fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();
const GROUPS: Record<string, { a: number; b: number }> = {
  all: { a: 5, b: 5 }, white: { a: 4, b: 4 }, black: { a: 50, b: 35 }, hispanic: { a: 20, b: 12 },
};
const placeRows = (gid: string, name: string) =>
  (['a', 'b'] as const).flatMap((k) =>
    Object.entries(GROUPS).map(([race, v]) => ({
      indicator_id: `zz_gap_${k}`, indicator: `Zz Gap ${k.toUpperCase()}`, domain: 'economics', unit: 'percent_0_100', race_group: race,
      value: v[k], year: 2022, geography_id: gid, geography_level: 'place', geography_name: name,
    })),
  );
const SMALL = 'exact 0/100 rate in a small geography/group (small-cell artifact)';
const archerRows = ['aian', 'white'].flatMap((race, i) => [
  { indicator_id: 'bachelor_degree_rate', indicator: "Bachelor's Degree or Higher (%)", domain: 'education', unit: 'percent', race_group: race, value: 0, year: 2022, suppressed: true, suppression_reason: SMALL, geography_id: 'City:Archer CDP', geography_level: 'place', geography_name: 'Archer CDP', i },
  { indicator_id: 'owner_occupancy_rate', indicator: 'Owner-Occupied Housing Rate (%)', domain: 'housing', unit: 'percent', race_group: race, value: 100, year: 2022, suppressed: true, suppression_reason: SMALL, geography_id: 'City:Archer CDP', geography_level: 'place', geography_name: 'Archer CDP', i },
]);

const SHARDS: Record<string, ReturnType<typeof encodeShard>> = {
  city_omaha: encodeShard({ level: 'place', id: 'city_omaha', gid: 'City:Omaha', gn: 'Omaha' }, placeRows('City:Omaha', 'Omaha') as never),
  city_lincoln: encodeShard({ level: 'place', id: 'city_lincoln', gid: 'City:Lincoln', gn: 'Lincoln' }, placeRows('City:Lincoln', 'Lincoln') as never),
  // the empty twin 'Archer CDP' was merged into Archer: its legacy id still resolves (lib/place-aliases.json) to the sibling's shard, served here as the all-suppressed fixture
  city_archer: encodeShard({ level: 'place', id: 'city_archer', gid: 'City:Archer', gn: 'Archer' }, archerRows as never),
};
const INDEX = { levels: { place: Object.fromEntries(Object.keys(SHARDS).map((k) => [k, { rows: 1 }])) } };

let requested: string[] = [];
function stub() {
  requested = [];
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    requested.push(u);
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => INDEX };
    const m = u.match(/^\/data\/geo_shards\/place\/(.+)\.json$/);
    if (m && SHARDS[decodeURIComponent(m[1])]) return { ok: true, status: 200, json: async () => SHARDS[decodeURIComponent(m[1])] };
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index|geo_city_data/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
}

async function mountPlace(geo: string, geoType: string, until: (c: HTMLElement) => boolean) {
  stub();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo={geo} geoType={geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 120_000;
  while (!until(container) && Date.now() < deadline) {
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  }
  return { c: container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}
const hasTable = (c: HTMLElement) => !!c.querySelector('table tbody tr');
const tableText = (c: HTMLElement) => Array.from(c.querySelectorAll('table tbody tr')).map((tr) => tr.textContent ?? '').join('\n');

describe('R1: /results with a 7-digit place code shows the full place data', () => {
  test.each([
    ['Omaha', '3137000', 'city_omaha'],
    ['Lincoln', '3128000', 'city_lincoln'],
  ])('%s: ?geo=%s&geoType=place loads the %s shard and matches the place-id search', async (_n, code, shard) => {
    const byCode = await mountPlace(code, 'place', hasTable);
    const requestedByCode = [...requested];
    const codeText = tableText(byCode.c);
    const codeSummary = byCode.c.textContent ?? '';
    byCode.unmount();

    expect(requestedByCode).toContain(`/data/geo_shards/place/${shard}.json`);
    expect(codeText).toContain('Zz Gap A');
    expect(codeText).toContain('Zz Gap B');
    expect(codeSummary).toContain('2 indicators with data');

    const byId = await mountPlace(shard, 'place', hasTable);
    const idText = tableText(byId.c);
    byId.unmount();
    expect(codeText).toBe(idText);
  }, 150_000);

  test('an unknown 7-digit code says so instead of "No data found"', async () => {
    const m = await mountPlace('3199999', 'place', (c) => /could not find|No data found/.test(c.textContent ?? ''));
    const text = m.c.textContent ?? '';
    m.unmount();
    expect(text).toContain('We could not find that place.');
    expect(text).not.toContain('No data found');
    expect(text).toContain('3199999');
  }, 150_000);
});

describe('R2: unpublishedSummary', () => {
  const sup = (indicator_id: string, reason?: string) => ({ indicator_id, value: 0, suppressed: true, suppression_reason: reason ?? null });
  test('every row suppressed: counts the values and indicators, names the reason', () => {
    const s = unpublishedSummary([sup('a', 'low_n'), sup('a', 'low_n'), sup('b', 'low_n'), sup('b')]);
    expect(s).toEqual({ values: 4, indicators: 2, because: 'the population is too small for a reliable figure' });
  });
  test('the most common reason wins', () => {
    const s = unpublishedSummary([sup('a', 'api_no_estimate'), sup('b', 'api_no_estimate'), sup('c', 'low_n')]);
    expect(s?.because).toBe('the source does not publish them for this place');
  });
  test('null when any row has a value to show, or when there are no rows at all', () => {
    expect(unpublishedSummary([sup('a'), { indicator_id: 'b', value: 12.5 }])).toBeNull();
    expect(unpublishedSummary([])).toBeNull();
  });
  test('a value with a wide margin of error counts as not shown', () => {
    expect(unpublishedSummary([{ indicator_id: 'a', value: 5, moe: 20 }])?.values).toBe(1);
  });
});

describe('R2: a place whose every value is suppressed says what the values are', () => {
  test('Archer CDP: no "0 indicators with data", and the page explains the 4 suppressed values', async () => {
    const m = await mountPlace('city_archer_cdp', 'place', hasTable);
    const text = m.c.textContent ?? '';
    m.unmount();

    expect(text).not.toMatch(/\b0 indicators (with|have) data/);
    expect(text).not.toContain('Archer Cdp');
    // what the rows are: 4 values, 2 indicators, all suppressed (small sample)
    expect(text).toMatch(/4 (reported )?values/);
    expect(text).toMatch(/2 indicators/);
    expect(text).toMatch(/suppressed/i);
    // the group named is the one selected, not a hard-coded one
    expect(text).not.toContain('The Black population in this area');
  }, 150_000);

  test('a place with published values keeps the usual summary', async () => {
    const m = await mountPlace('city_omaha', 'place', hasTable);
    const text = m.c.textContent ?? '';
    m.unmount();
    expect(text).toContain('2 indicators with data across');
    expect(text).not.toMatch(/all suppressed|every value/i);
  }, 150_000);
});
