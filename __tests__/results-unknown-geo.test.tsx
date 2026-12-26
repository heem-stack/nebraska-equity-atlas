/**
 * /results with a geo value that is not a real place (live test retest10/retest11): ?geo=zzz rendered "Zzz, Nebraska Equity Data" and
 * ?geo=99999 rendered "ZIP Code 99999, Nebraska Equity Data", because resolveGeoName names any plain word as a city and any five digits as
 * a ZIP, and the page used that name for the <title>, the h1, the breadcrumb and the SEO block without asking whether the place exists.
 * Only an empty geo said "We could not find that place".
 *
 * Contract pinned here: a geo that does not resolve to a place in public/data/geo_crosswalk.json (or the fixed statewide / national / metro
 * ids) gets the generic title, no name in the h1 or the breadcrumb, no raw text anywhere in the server HTML, and robots noindex.
 * Real places (county FIPS, Nebraska ZIPs, place ids and codes, tracts, names typed in Search) keep exactly their old title and h1.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The app uses the automatic JSX runtime; ts-jest here compiles classic JSX.
(globalThis as unknown as { React: typeof React }).React = React;

jest.mock('@/components/results-client', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/rei-score-badge', () => ({ __esModule: true, default: ({ geo }: { geo: string }) => <span data-rei={geo} /> }));

import ResultsPage, { generateMetadata } from '../app/results/page';
import { isKnownGeo, resolveGeoName } from '@/lib/geo-name';
import { KNOWN_ZCTAS, KNOWN_TRACTS } from '@/lib/known-geo-ids';
import { getAllGeos } from '@/lib/seo-geo';

const DATA = path.join(__dirname, '..', 'public', 'data');
const readJson = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));
interface CwRow { geography_id: string; geography_type: string; name: string }
const crosswalk = readJson<CwRow[]>('geo_crosswalk.json');

// test.each hands the row's cells to the callback and treats a missing one as jest's done() callback: every row needs all its cells
const pad = (rows: Array<[string, string?]>): Array<[string, string | undefined]> => rows.map(([a, b]) => [a, b]);
const padNamed = (rows: Array<[string, string, string?]>): Array<[string, string, string | undefined]> => rows.map(([a, b, c]) => [a, b, c]);

const GENERIC_TITLE = 'Nebraska Equity Data by Place';
const UNRESOLVED: Array<[string, string, string?]> = [
  ['zzz', 'zzz'],
  ['99999 (a ZIP that is not a Nebraska ZIP)', '99999'],
  ['an injection-like string', '<script>alert(1)</script>'],
  ['a very long string', 'x'.repeat(5000)],
  ['a long run of digits', '9'.repeat(40)],
  ['a county-sized number that is no county', '31999'],
  ['a tract-sized number that is no tract', '31055999999'],
  ['an unknown place id', 'city_zz_not_a_place'],
  ['an unknown typed city', 'City:Zzzville', 'city'],
  ['a state-typed value that is not the state', 'zzz', 'state'],
];

describe('isKnownGeo', () => {
  test.each(pad([
    ['31055'], ['31001'], ['31185'],
    ['68801'], ['68104'], ['68501'],
    ['31055000200'],
    ['NE'], ['ne'], ['31'],
    ['3137000'], ['3137000', 'place'], ['3128000', 'city'],
    ['city_omaha'], ['city_archer_cdp'], ['city_st._libory_cdp'], ['City:Omaha', 'city'], ['Omaha', 'city'], ['omaha', 'city'], ['Archer CDP', 'city'],
    ['douglas', 'county'], ['Douglas County'], ['Keya Paha', 'county'], ['Douglas County, Nebraska'],
    ['1000000000000000', 'us'], ['1000000000000000', 'national'], ['36540', 'cbsa'],
    ['QCT:31055000200', 'qct'], ['31055000200', 'qct'],
    ['NE', 'state'], ['31', 'state'],
  ]))('%s (geoType %s) is a real place', (geo, type) => {
    expect(isKnownGeo(geo, type)).toBe(true);
  });

  test.each(pad([
    ['', undefined], ['   ', undefined], ['zzz', undefined], ['99999', undefined], ['123456', undefined], ['3199999', 'place'], ['1234567', undefined],
    ['<script>', undefined], ['??', undefined], ['x'.repeat(5000), undefined], ['31999', undefined], ['31055999999', undefined],
    ['3105500020', undefined], ['310550002000', undefined], ['1000000000000000', undefined], ['city_zz_not_a_place', undefined],
    ['City:Zzzville', 'city'], ['Zzzville', 'city'], ['zzz', 'state'], ['99999', 'zcta'],
  ]))('%j (geoType %s) is not', (geo, type) => {
    expect(isKnownGeo(geo, type)).toBe(false);
  });

  test('every place, county, ZIP and tract of geo_crosswalk.json is known', () => {
    expect(crosswalk.length).toBeGreaterThan(1500); // the crosswalk is the list; its size changes with the data (twin place spellings were folded into their siblings)
    const unknown = crosswalk
      .filter((e) => !isKnownGeo(e.geography_id, e.geography_type === 'place' ? 'place' : e.geography_type === 'county' ? 'county' : ''))
      .map((e) => `${e.geography_type} ${e.geography_id}`);
    expect(unknown).toEqual([]);
  });

  test('the embedded ZIP list is the crosswalk ZIPs plus every ZIP that has a data shard, and the tract list is the crosswalk tracts plus the QCT tracts', () => {
    const zctas = new Set([
      ...crosswalk.filter((e) => e.geography_type === 'zcta').map((e) => e.geography_id),
      ...fs.readdirSync(path.join(DATA, 'geo_shards', 'zcta')).map((f) => f.replace(/\.json$/, '')),
    ]);
    expect([...KNOWN_ZCTAS].sort()).toEqual([...zctas].sort());
    const tracts = new Set([
      ...crosswalk.filter((e) => e.geography_type === 'tract').map((e) => e.geography_id),
      ...readJson<Array<{ geography_id: string }>>('geo_qct_crosswalk.json').map((e) => e.geography_id.replace(/^QCT:/, '')),
    ]);
    expect([...KNOWN_TRACTS].sort()).toEqual([...tracts].sort());
  });
});

describe('links the site builds keep working', () => {
  test('every county, city and ZIP page of the sitemap (the /nebraska hub and place pages) links to a /results id that is a known place', () => {
    const geos = getAllGeos();
    expect(geos.length).toBeGreaterThanOrEqual(300);
    const bad = geos
      .map((g) => (g.kind === 'county' ? { id: g.fips, type: 'county', path: g.path } : g.kind === 'city' ? { id: g.resultsGeoId, type: 'city', path: g.path } : { id: g.zip, type: '', path: g.path }))
      .filter((x) => !isKnownGeo(x.id, x.type) || resolveGeoName(x.id, x.type) === x.id)
      .map((x) => `${x.path} -> ${x.id}`);
    expect(bad).toEqual([]);
  });
});

describe('server-rendered <title> and robots', () => {
  test.each(padNamed(UNRESOLVED))('%s: the title is generic, no raw value anywhere in the metadata, and the page is noindex', async (_name, geo, geoType) => {
    const md = await generateMetadata({ searchParams: { geo, geoType } });
    expect(md.title).toBe(GENERIC_TITLE);
    const everything = JSON.stringify(md);
    expect(everything).not.toContain(geo.slice(0, 20));
    expect(everything).not.toMatch(/Zzz|99999|alert|<script/i);
    expect(md.robots).toEqual({ index: false, follow: true });
    expect(md.alternates?.canonical).toBe('https://neequityatlas.com/results');
  });

  test('an empty value: generic title, no robots change (the plain /results page is a normal page)', async () => {
    for (const geo of ['', undefined]) {
      const md = await generateMetadata({ searchParams: { geo } });
      expect(md.title).toBe(GENERIC_TITLE);
      expect(md.robots).toBeUndefined();
    }
  });

  test.each([
    ['31055', undefined, 'Douglas County, Nebraska'],
    ['31055', 'county', 'Douglas County, Nebraska'],
    ['68801', undefined, 'ZIP Code 68801, Nebraska'],
    ['68501', undefined, 'ZIP Code 68501, Nebraska'],
    ['city_omaha', 'city', 'Omaha, Nebraska'],
    ['City:Omaha', 'city', 'Omaha, Nebraska'],
    ['3137000', 'place', 'Omaha, Nebraska'],
    ['city_archer_cdp', undefined, 'Archer CDP, Nebraska'],
    ['31055000200', undefined, 'Census Tract 2, Douglas County, Nebraska'],
    ['NE', 'state', 'Nebraska (Statewide)'],
    ['douglas', 'county', 'Douglas County, Nebraska'],
  ] as Array<[string, string | undefined, string]>)('%s (geoType %s): title and robots are unchanged', async (geo, geoType, name) => {
    const md = await generateMetadata({ searchParams: { geo, geoType } });
    expect(md.title).toBe(`${name} Equity Data`);
    expect(md.robots).toBeUndefined();
    expect(String(md.description)).toContain(name);
    expect(resolveGeoName(geo, geoType)).toBe(name);
  });
});

describe('server-rendered page body', () => {
  const html = (geo: string, geoType?: string) => renderToStaticMarkup(<ResultsPage searchParams={{ geo, geoType }} />);
  const h1 = (markup: string) => (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(markup)?.[1] ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

  test.each(padNamed(UNRESOLVED))('%s: h1, breadcrumb, lead and the SEO block name no place and echo nothing, and there is no score badge', (_name, geo, geoType) => {
    const markup = html(geo, geoType);
    expect(h1(markup)).toBe('Nebraska Equity Data');
    expect(markup).not.toContain('data-rei');
    expect(markup).toContain('for the selected place.');
    expect(markup).toContain('>Results<');
    expect(markup).not.toMatch(/Zzz|99999|alert|xxxxx/i);
    expect(markup).not.toContain('About these results for');
    expect(markup).toContain('Choose a place to see results');
  });

  test('an empty value renders the same generic page', () => {
    expect(h1(html(''))).toBe('Nebraska Equity Data');
  });

  test.each([
    ['31055', undefined, 'Douglas County, Nebraska'],
    ['68801', undefined, 'ZIP Code 68801, Nebraska'],
    ['city_omaha', 'city', 'Omaha, Nebraska'],
  ] as Array<[string, string | undefined, string]>)('%s: the h1 still names the place and keeps the score badge and the SEO block', (geo, geoType, name) => {
    const markup = html(geo, geoType);
    expect(h1(markup)).toBe(`Nebraska Equity Data — ${name}`);
    expect(markup).toContain(`data-rei="${geo}"`);
    expect(markup).toContain(`About these results for ${name}`);
    expect(markup).toContain('Search another place');
  });
});

describe('a repeated query parameter (?geo=a&geo=b arrives as an array): not found, never a crash, never the first value', () => {
  // Next hands a repeated parameter to the page as string[]; the page used to call geo.toUpperCase() on it and the body threw.
  const html = (searchParams: Record<string, string | string[] | undefined>) => renderToStaticMarkup(<ResultsPage searchParams={searchParams} />);
  const h1 = (markup: string) => (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(markup)?.[1] ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

  test.each([
    ['two unknown words', ['a', 'b']],
    ['a real county and an unknown word', ['31055', 'zzz']],
    ['two real counties (the first is not silently picked)', ['31055', '31053']],
    ['a real place and the state suffix that would make a comma-joined name valid', ['Omaha', 'NE']],
  ] as Array<[string, string[]]>)('%s: the body renders the generic page, the title is generic and noindex', async (_n, geo) => {
    const markup = html({ geo });
    expect(h1(markup)).toBe('Nebraska Equity Data');
    expect(markup).not.toContain('data-rei');
    expect(markup).not.toContain('Douglas County');
    expect(markup).not.toContain('Dodge County');
    expect(markup).toContain('for the selected place.');
    const md = await generateMetadata({ searchParams: { geo } });
    expect(md.title).toBe(GENERIC_TITLE);
    expect(JSON.stringify(md)).not.toMatch(/Douglas|Dodge|Omaha/);
    expect(md.robots).toEqual({ index: false, follow: true });
  });

  test('an empty array and undefined are the plain /results page (indexable)', async () => {
    for (const geo of [[], undefined] as Array<string[] | undefined>) {
      expect(h1(html({ geo }))).toBe('Nebraska Equity Data');
      const md = await generateMetadata({ searchParams: { geo } });
      expect(md.title).toBe(GENERIC_TITLE);
      expect(md.robots).toBeUndefined();
    }
  });

  test('the other parameters may repeat too without throwing: lists join with commas, a repeated geoType is ignored', async () => {
    const searchParams = { geo: '31055', geos: ['31055', '31053'], races: ['black', 'white'], domains: ['health', 'education'], geoType: ['county', 'city'], fundingProgram: ['a', 'b'] };
    expect(h1(html(searchParams))).toBe('Nebraska Equity Data — Douglas County, Nebraska');
    const md = await generateMetadata({ searchParams });
    expect(md.title).toBe('Douglas County, Nebraska Equity Data');
    expect(md.robots).toBeUndefined();
  });

  test('a single value is exactly as before', async () => {
    expect(h1(html({ geo: '31055' }))).toBe('Nebraska Equity Data — Douglas County, Nebraska');
    expect(h1(html({ geo: ['31055'] }))).toBe('Nebraska Equity Data — Douglas County, Nebraska');
  });
});
