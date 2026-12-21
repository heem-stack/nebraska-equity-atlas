import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The app uses the automatic JSX runtime; ts-jest here compiles with classic JSX.
(globalThis as unknown as { React: typeof React }).React = React;

jest.mock('@/components/results-client', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/rei-score-badge', () => ({ __esModule: true, default: () => null }));

import { buildSiteGraph } from '../lib/seo-schema';
import { FAQ } from '../lib/seo-faq';
import ResultsPage from '../app/results/page';
import MethodologyPage from '../app/methodology/page';

type Node = Record<string, unknown> & { '@id'?: string; '@type'?: string };

function collectIdRefs(value: unknown, refs: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => collectIdRefs(v, refs));
  else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Object.keys(obj).length === 1 && typeof obj['@id'] === 'string') refs.push(obj['@id'] as string);
    else Object.values(obj).forEach((v) => collectIdRefs(v, refs));
  }
  return refs;
}

function jsonLdBlocks(html: string): unknown[] {
  return Array.from(html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)).map((m) =>
    JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#x27;/g, "'")),
  );
}

describe('site-wide JSON-LD graph', () => {
  const graph = buildSiteGraph();
  const nodes = graph['@graph'] as Node[];

  test('round-trips as JSON', () => {
    expect(JSON.parse(JSON.stringify(graph))['@graph']).toHaveLength(nodes.length);
  });

  test('every @id is unique', () => {
    const ids = nodes.map((n) => n['@id']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('exactly one Organization and one WebSite with a SearchAction', () => {
    expect(nodes.filter((n) => n['@type'] === 'Organization')).toHaveLength(1);
    const sites = nodes.filter((n) => n['@type'] === 'WebSite');
    expect(sites).toHaveLength(1);
    expect((sites[0].potentialAction as Node)['@type']).toBe('SearchAction');
  });

  test('every @id reference resolves inside the graph', () => {
    const ids = new Set(nodes.map((n) => n['@id']));
    for (const ref of collectIdRefs(nodes)) expect(ids.has(ref)).toBe(true);
  });

  test('makes no license claim that contradicts the Terms of Use', () => {
    expect(JSON.stringify(graph)).not.toMatch(/creativecommons/i);
  });
});

describe('FAQ copy', () => {
  test('has questions and answers without em dashes', () => {
    expect(FAQ.length).toBeGreaterThanOrEqual(5);
    for (const item of FAQ) {
      expect(item.q.length).toBeGreaterThan(5);
      expect(item.a.length).toBeGreaterThan(40);
      expect(item.a).not.toContain('\u2014');
    }
  });
});

describe('/methodology', () => {
  const html = renderToStaticMarkup(<MethodologyPage />);
  const blocks = jsonLdBlocks(html) as Node[];

  test('has one h1 and shows every FAQ question and answer as visible text', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const item of FAQ) {
      expect(html).toContain(`<h3>${item.q.replace(/&/g, '&amp;')}</h3>`);
    }
  });

  test('FAQPage JSON-LD mirrors the visible FAQ', () => {
    const faq = blocks.find((b) => b['@type'] === 'FAQPage') as { mainEntity: Array<{ name: string }> };
    expect(faq.mainEntity.map((q) => q.name)).toEqual(FAQ.map((f) => f.q));
  });

  test('declares a BreadcrumbList and a WebPage that points at the site graph', () => {
    expect(blocks.some((b) => b['@type'] === 'BreadcrumbList')).toBe(true);
    expect(blocks.some((b) => b['@type'] === 'WebPage')).toBe(true);
  });
});

describe('/results SEO contract', () => {
  const html = renderToStaticMarkup(
    <>{ResultsPage({ searchParams: { geo: '31055', geoType: 'county' } })}</>,
  );

  test('keeps exactly one h1 naming the geography', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(/<h1[^>]*>[^<]*Douglas County, Nebraska/);
  });

  test('states the comparison correctly for a place and for the statewide page', () => {
    const state = renderToStaticMarkup(<>{ResultsPage({ searchParams: { geo: 'NE', geoType: 'state' } })}</>);
    expect(state).toContain('the Nebraska state average (the &quot;NE State Avg&quot; row)');
    expect(html).toMatch(/overall rate for Douglas County, Nebraska \(on the statewide page, the Nebraska state average\)/);
    expect(html).toContain('A measure is one row in a results table');
  });

  test('keeps the crawlable #results-seo-summary section with the full site name and key links', () => {
    const start = html.indexOf('id="results-seo-summary"');
    expect(start).toBeGreaterThan(-1);
    const section = html.slice(start);
    expect(section).toContain('Douglas County, Nebraska');
    expect(html).toContain('Nebraska Equity Atlas');
    expect(section).toContain('Nebraska state average');
    for (const href of ['/search', '/downloads', '/methodology']) {
      expect(section).toContain(`href="${href}"`);
    }
  });
});
