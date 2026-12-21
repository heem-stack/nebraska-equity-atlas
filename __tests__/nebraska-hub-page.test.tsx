/**
 * Live test of the /nebraska hub (release 1, commit 94c0359):
 *  D6  the <title> was 80 characters with the site suffix (every other page is at most 70); search results cut it at about 60.
 *  D5  the county/city/ZIP links were 19 px high at 375 px, under the 24 px WCAG 2.2 minimum target size.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// The page is compiled with Next's automatic JSX runtime; this jest config uses the classic one.
(globalThis as unknown as { React: typeof React }).React = React;
const hub = require('../app/nebraska/page') as typeof import('../app/nebraska/page');

describe('/nebraska hub', () => {
  test('the page title is at most 60 characters in total and keeps the search keywords', () => {
    const meta = hub.generateMetadata();
    const t = meta.title as string | { absolute: string };
    const full = typeof t === 'string' ? `${t} | Nebraska Equity Atlas` : t.absolute;
    expect(full.length).toBeLessThanOrEqual(60);
    for (const word of ['Nebraska', 'Race', 'County', 'City', 'ZIP']) expect(full).toContain(word);
    // the social cards use the same short title
    expect((meta.openGraph as { title: string }).title.length).toBeLessThanOrEqual(60);
  });

  test('the visible heading still names the full scope', () => {
    const html = renderToStaticMarkup(<hub.default />);
    expect(html).toMatch(/<h1>Nebraska Race &amp; Equity Data by County, City and ZIP Code<\/h1>/);
  });

  test('link lists carry the 24 px target-size rule', () => {
    const html = renderToStaticMarkup(<hub.default />);
    expect(html).toMatch(/\.geo-links a\s*\{[^}]*min-height:\s*24px/);
    expect((html.match(/class="geo-links"/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

describe('N-topic: the hub counts topics the way the /results Topic menu lists them', () => {
  test('the number of topics is the merged topic list (Housing and Infrastructure together), not the 14 raw domains', () => {
    const { domainChips } = require('../lib/domain-chips') as typeof import('../lib/domain-chips');
    const html = renderToStaticMarkup(<hub.default />);
    expect(html.replace(/<!-- -->/g, '')).toContain(` indicators across ${domainChips().length} topics`);
  });
});
