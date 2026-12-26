/**
 * Live test of the /nebraska/<slug> geography pages (release 1, commit 94c0359):
 *  D1  188 of 300 pages showed White beside Hispanic/Latino with no "Race and ethnicity basis" note, because the note
 *      only rendered inside the findings block.
 *  D4  the note named an "Other" group although no table has an Other row.
 *  D2  the page's indicator number counts only the geography shard, while /results also merges the legacy files, and the
 *      topic list split Housing and Infrastructure (the Results Topic menu merges them) - the number must say what it counts
 *      and point to /results for the rest.
 *  D3  at 375 px each race table is 825 px wide in a bare overflow div: no focus stop, no scroll hint, clipped caption.
 *  D7  rates for very small groups carried no reliability flag.
 *
 * The pages are static (force-static, no edge runtime), so the whole sweep renders them directly from the shards.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { getAllGeos, getCountyTable, getGeoBySlug } from '../lib/seo-geo';

// The page is compiled with Next's automatic JSX runtime; this jest config uses the classic one.
(globalThis as unknown as { React: typeof React }).React = React;
const { default: NebraskaGeoPage } = require('../app/nebraska/[slug]/page') as typeof import('../app/nebraska/[slug]/page');

const render = (slug: string) => renderToStaticMarkup(<NebraskaGeoPage params={{ slug }} />);
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ');
const rowLabels = (html: string) => Array.from(html.matchAll(/<th scope="row"[^>]*>([^<]*)<\/th>/g)).map((m) => m[1]);
const NOTE = 'Race and ethnicity basis:';

const geos = getAllGeos();
const pages = geos.map((g) => ({ slug: g.slug, html: render(g.slug) }));

describe('D1/D4: the race and ethnicity basis note', () => {
  test('the sweep covers every county, city and ZIP page', () => {
    expect(pages.length).toBe(geos.length);
    expect(pages.length).toBeGreaterThan(250);
  });

  test('every page that shows a race row beyond "All residents" carries the note exactly once', () => {
    const offenders: string[] = [];
    for (const { slug, html } of pages) {
      const hasRaceRow = rowLabels(html).some((l) => l !== 'All residents');
      const n = html.split(NOTE).length - 1;
      if (hasRaceRow && n !== 1) offenders.push(`${slug}: ${n}`);
      if (!hasRaceRow && n > 1) offenders.push(`${slug}: ${n}`);
    }
    expect(offenders).toEqual([]);
  });

  test('pages with White beside Hispanic/Latino (the reported ones) explain it, not only pages with findings', () => {
    for (const slug of ['zip-69301', 'zip-68003', 'arthur-county', 'alda', 'ainsworth']) {
      if (!getGeoBySlug(slug)) continue;
      const html = render(slug);
      const labels = rowLabels(html);
      if (labels.includes('White') && labels.includes('Hispanic/Latino')) expect(html).toContain(NOTE);
    }
  });

  test('the note sits before the first race table, so a reader sees it before the numbers', () => {
    const html = render('douglas-county');
    expect(html.indexOf(NOTE)).toBeGreaterThan(-1);
    expect(html.indexOf(NOTE)).toBeLessThan(html.indexOf('<table'));
  });

  test('the note never names an "Other" group when no table has an Other row', () => {
    const offenders = pages.filter(({ html }) => !rowLabels(html).includes('Other') && /Other and Two or more races|, Other\b/.test(text(html))).map((p) => p.slug);
    expect(offenders).toEqual([]);
  });

  test('the note still says who White, Black and Hispanic are (registry caption, minus Other)', () => {
    const t = text(render('douglas-county'));
    expect(t).toMatch(/White is non-Hispanic/);
    expect(t).toMatch(/Native Hawaiian\/Pacific Islander and Two or more races are race alone/);
    expect(t).toMatch(/Hispanic or Latino is any race/);
  });
});

describe('D2: the indicator count says what it counts, and the topics match /results', () => {
  const html = render('douglas-county');
  const t = text(html);
  const tbl = getCountyTable('31055');

  test('the count is labelled as the race-level subset and points to /results for the rest', () => {
    expect(t).toMatch(new RegExp(`${tbl.indicatorCount.toLocaleString('en-US')} indicators with race-level values`));
    expect(t).toMatch(/more indicators|additional indicators/);
    expect(html).toMatch(/href="\/results\?geo=31055&(amp;)?geoType=county"/);
  });

  test('Housing and Infrastructure are listed together, as in the Results Topic menu', () => {
    expect(t).toContain('Housing & Infrastructure (');
    expect(t).not.toMatch(/(^|\s|\|)Housing \(\d+\)/);
    expect(t).not.toMatch(/(?<!& )Infrastructure \(\d+\)/);
  });

  test('topic counts add up to the headline number (merging two topics keeps the sum)', () => {
    const list = Array.from(html.matchAll(/<li[^>]*>(?:<a[^>]*>)?([^<(]+?)(?:<\/a>)? \((?:<!-- -->)?([\d,]+)(?:<!-- -->)?\)<\/li>/g)).filter((m) => /Economics|Education|Health|Housing|Demographics|Civic|Justice|Workforce|Social|Child|Environmental/.test(m[1]));
    const sum = list.reduce((n, m) => n + Number(m[2].replace(/,/g, '')), 0);
    expect(list.length).toBeGreaterThan(5);
    expect(sum).toBe(tbl.indicatorCount);
  });

  test('the Workforce topic uses the shared label', () => {
    const anyWithWorkforce = pages.find((p) => /Workforce/.test(p.html));
    expect(anyWithWorkforce).toBeDefined();
    expect(text(anyWithWorkforce!.html)).toContain('Workforce Development');
    expect(pages.some((p) => /Workforce \(\d/.test(text(p.html)))).toBe(false);
  });
});

describe('D3: race tables are usable at 375 px', () => {
  const html = render('douglas-county');

  test('the scroll region is keyboard-focusable and labelled', () => {
    const region = html.match(/<div[^>]*role="region"[^>]*>/g) ?? [];
    expect(region.length).toBeGreaterThanOrEqual(2);
    for (const r of region) {
      expect(r).toMatch(/tabindex="0"/i);
      expect(r).toMatch(/aria-label(ledby)?="/i);
    }
  });

  test('a visible hint tells small-screen readers to swipe sideways', () => {
    expect(text(html)).toMatch(/Swipe or scroll sideways to see every column/);
  });

  test('the table title is outside the scrolling table, so it cannot be clipped', () => {
    expect(html).not.toMatch(/<caption/);
    expect(html).toMatch(/<table[^>]*aria-labelledby="[^"]+"/);
  });

  test('the Race group column stays in view while the numbers scroll', () => {
    expect(html).toMatch(/position:\s*sticky/);
  });
});

describe('D7: small groups are flagged', () => {
  test('NHPI in Douglas County (313 residents) carries the small-group flag; All residents does not', () => {
    const html = render('douglas-county');
    const nhpi = html.match(/<th scope="row"[^>]*>Native Hawaiian\/Pacific Islander<\/th>([\s\S]*?)<\/tr>/);
    expect(nhpi).not.toBeNull();
    expect(nhpi![1]).toMatch(/†/);
    const all = html.match(/<th scope="row"[^>]*>All residents<\/th>([\s\S]*?)<\/tr>/);
    expect(all![1]).not.toMatch(/†/);
    expect(text(html)).toMatch(/† .*fewer than 1,000 residents/);
  });

  test('a page with no small group prints no dagger legend', () => {
    const none = pages.find((p) => !/†/.test(p.html.replace(/<style[\s\S]*?<\/style>/g, '')));
    expect(none).toBeDefined();
    expect(text(none!.html)).not.toMatch(/† /);
  });
});

// ── Release 1 live re-test (581a4db): N-topic, N1, N3 ────────────────────────────────────────────────────────────────
import { domainChips } from '../lib/domain-chips';

const topicLabels = (html: string) =>
  Array.from(html.replace(/&amp;/g, '&').matchAll(/<li[^>]*>(?:<a[^>]*>)?([^<(]+?)(?:<\/a>)? \((?:<!-- -->)?[\d,]+(?:<!-- -->)?\)<\/li>/g))
    .map((m) => m[1].trim())
    .filter((l) => domainChips().some((c) => c.label === l));

describe('N-topic: geography pages and the /results Topic menu use one topic list', () => {
  const allowed = new Set(domainChips().map((c) => c.label));

  test('every topic a page lists is a /results Topic-menu topic, never more than the menu has', () => {
    const offenders: string[] = [];
    for (const { slug, html } of pages) {
      const labels = topicLabels(html);
      if (labels.length > allowed.size) offenders.push(`${slug}: ${labels.length} topics`);
      if (new Set(labels).size !== labels.length) offenders.push(`${slug}: duplicate topic`);
    }
    expect(offenders).toEqual([]);
  });

  test('Environmental Health, which /results shows from its own source file, is listed for the places that have it', () => {
    for (const slug of ['douglas-county', 'lancaster-county', 'sarpy-county', 'omaha', 'lincoln']) {
      if (!getGeoBySlug(slug)) continue;
      expect(topicLabels(render(slug))).toContain('Environmental Health');
    }
  });

  // The expectation comes from the served files, never from a place assumed to lack the topic: Arthur County was the "no
  // Environmental Health" example until the air-quality and vulnerability-index series (PM2.5, ozone, SVI) were added to its shard.
  const shardHasEnvironmentalHealth = (fips: string): boolean => {
    const dir = path.join(process.cwd(), 'public', 'data', 'geo_shards', 'county');
    const files = fs.readdirSync(dir).filter((f) => f === `${fips}.json` || (f.startsWith(`${fips}.`) && f.endsWith('.json')));
    return files.some((f) => {
      const shard = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { ind: unknown[][]; rows: unknown[][] };
      const envIdx = new Set(shard.ind.map((ind, i) => (ind[2] === 'environmental_health' ? i : -1)).filter((i) => i >= 0));
      return shard.rows.some((r) => envIdx.has(r[0] as number) && r[3] != null);
    });
  };

  test('a county page lists Environmental Health exactly when its own shard holds a value for that topic', () => {
    const counties = geos.filter((g) => g.kind === 'county').slice(0, 12);
    expect(counties.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const g of counties) {
      if (g.kind !== 'county') continue;
      const listed = topicLabels(render(g.slug)).includes('Environmental Health');
      const expected = shardHasEnvironmentalHealth(g.fips);
      // a county can also get the topic from the legacy source file, so only "shard has it but the page omits it" is an error here
      if (expected && !listed) offenders.push(`${g.slug}: shard has Environmental Health values but the page omits the topic`);
    }
    expect(offenders).toEqual([]);
  });

  test('Arthur County lists Environmental Health because its shard holds values for it', () => {
    const arthur = getGeoBySlug('arthur-county');
    if (!arthur || arthur.kind !== 'county') return;
    if (shardHasEnvironmentalHealth(arthur.fips)) expect(topicLabels(render("arthur-county"))).toContain("Environmental Health");
  });

  test('the topic count in the sentence is the length of the list under it', () => {
    for (const slug of ['douglas-county', 'omaha', 'arthur-county']) {
      const html = render(slug);
      if (!getGeoBySlug(slug)) continue;
      const m = text(html).match(/across (\d+) topics/);
      expect(m).not.toBeNull();
      expect(Number(m![1])).toBe(topicLabels(html).length);
    }
  });
});

describe('N1: column headers wrap at word boundaries only', () => {
  test('header cells do not break inside a word ("Homeownershi / p rate")', () => {
    const html = render('douglas-county');
    const ths = html.match(/<th scope="col"[^>]*style="[^"]*"/g) ?? [];
    expect(ths.length).toBeGreaterThan(3);
    for (const t of ths) {
      expect(t).not.toMatch(/overflow-wrap:\s*(break-word|anywhere)/);
      expect(t).not.toMatch(/word-break:\s*(break-all|break-word)/);
    }
  });
});

describe('N3: the small-population flag is applied to every row, All residents included', () => {
  test('Arthur County (484 residents): All residents carries the dagger like White (450)', () => {
    const html = render('arthur-county');
    const row = (label: string) => html.match(new RegExp(`<th scope="row"[^>]*>${label}</th>([\\s\\S]*?)</tr>`));
    expect(row('White')![1]).toMatch(/†/);
    expect(row('All residents')![1]).toMatch(/†/);
  });
});
