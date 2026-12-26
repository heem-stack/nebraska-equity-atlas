/**
 * Release 12 follow-up (repeated / malformed query parameters). Root cause of the original crash: Next hands a repeated parameter
 * (?geo=a&geo=b) to a server page as string[], and app/results/page.tsx typed every parameter as string and called geo.toUpperCase() /
 * geos.split(',') on it. lib/results-params.ts normalises every parameter to a string once; __tests__/results-unknown-geo.test.tsx covers the
 * repeated geo cases. This file covers the remaining shapes: empty repeats, bracket keys, very long values, encoded and markup characters.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { normalizeResultsParams, type ResultsSearchParams } from '../lib/results-params';
import ResultsPage, { generateMetadata } from '../app/results/page';

(globalThis as unknown as { React: typeof React }).React = React;

const LONG = 'a'.repeat(5000);
const h1 = (markup: string) => (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(markup)?.[1] ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const render = (searchParams: ResultsSearchParams) => renderToStaticMarkup(<ResultsPage searchParams={searchParams} />);

describe('normalizeResultsParams: every shape becomes a string', () => {
  test('an absent, null or empty input is all empty strings', () => {
    const empty = { geo: '', geos: '', races: '', domains: '', geoType: '', fundingProgram: '' };
    expect(normalizeResultsParams(undefined)).toEqual(empty);
    expect(normalizeResultsParams(null)).toEqual(empty);
    expect(normalizeResultsParams({})).toEqual(empty);
  });

  test('?races=&races= (empty repeats) is an empty list, not [""] and not a throw', () => {
    const p = normalizeResultsParams({ races: ['', ''], domains: ['', ''], geos: ['', ''] });
    expect(p.races.split(',').filter(Boolean)).toEqual([]);
    expect(p.domains.split(',').filter(Boolean)).toEqual([]);
    expect(p.geos.split(',').filter(Boolean)).toEqual([]);
  });

  test('repeated list parameters join as one comma list; a repeated geoType or fundingProgram is ignored', () => {
    const p = normalizeResultsParams({ races: ['black', 'white'], domains: ['health', 'education'], geoType: ['county', 'place'], fundingProgram: ['a', 'b'] });
    expect(p.races).toBe('black,white');
    expect(p.domains).toBe('health,education');
    expect(p.geoType).toBe('');
    expect(p.fundingProgram).toBe('');
  });

  test('a bracket key (?domains[]=health arrives as the key "domains[]") is not a known parameter: ignored, nothing thrown', () => {
    const p = normalizeResultsParams({ 'domains[]': ['health'], 'geo[]': '31055' } as unknown as ResultsSearchParams);
    expect(p.domains).toBe('');
    expect(p.geo).toBe('');
  });

  test('very long and encoded values pass through as plain strings', () => {
    const p = normalizeResultsParams({ geo: LONG, races: [LONG, LONG], domains: 'Om\u00e1ha %25 <b>' });
    expect(p.geo).toHaveLength(5000);
    expect(p.races).toHaveLength(10001);
    expect(p.domains).toBe('Om\u00e1ha %25 <b>');
  });
});

describe('the /results page with malformed parameters', () => {
  test.each([
    ['empty repeated races and domains', { geo: '31055', races: ['', ''], domains: ['', ''] }],
    ['a bracket key', { geo: '31055', 'domains[]': ['health'] } as unknown as ResultsSearchParams],
    ['a 5,000-character place', { geo: LONG }],
    ['a 5,000-character races list', { geo: '31055', races: LONG, domains: [LONG, LONG] }],
    ['an encoded-looking place', { geo: '%E0%A4%A' }],
    ['markup in the place', { geo: '<script>alert(1)</script>' }],
    ['a repeated geoType', { geo: '31055', geoType: ['county', 'place'] }],
  ] as Array<[string, ResultsSearchParams]>)('%s: renders, with metadata, without throwing', async (_n, searchParams) => {
    const markup = render(searchParams);
    expect(h1(markup)).toMatch(/^Nebraska Equity Data/);
    expect(markup).not.toContain('<script>alert(1)</script>');
    const md = await generateMetadata({ searchParams });
    expect(typeof md.title).toBe('string');
  });

  test('a place that names nothing real is a generic, noindex page; the real county beside empty repeats stays named', async () => {
    expect(h1(render({ geo: LONG }))).toBe('Nebraska Equity Data');
    expect((await generateMetadata({ searchParams: { geo: LONG } })).robots).toEqual({ index: false, follow: true });
    expect(h1(render({ geo: '31055', races: ['', ''] }))).toBe('Nebraska Equity Data — Douglas County, Nebraska');
  });
});
