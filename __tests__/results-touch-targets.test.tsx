/**
 * ROUND 8 (gate-report-release7 F3): at 375 px /results had 24+ interactive controls under 44 px
 * (pre-existing, not from the emoji diff). The fix is CSS inside the phone breakpoint only, so the
 * desktop layout is unchanged. These tests read app/globals.css and pin two contracts:
 *   1. every touch-target rule lives inside `@media (max-width: 768px)`;
 *   2. nothing for those hooks leaks outside it (a leak would resize desktop controls).
 * The measured result (0 controls under 44 px on /results for state, county, place, CDP) is checked
 * live in the browser at 375 px; see the round-8 report.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SeoIntro from '@/components/seo-intro';

// Production components use Next's automatic JSX runtime; ts-jest compiles classic JSX here.
(globalThis as unknown as { React: typeof React }).React = React;

const ROOT = path.resolve(__dirname, '..');
const CSS = fs.readFileSync(path.join(ROOT, 'app', 'globals.css'), 'utf8').replace(/\r\n/g, '\n');

interface Block { prelude: string; body: string }

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Splits CSS text into its top-level `prelude { body }` blocks (brace matching). */
function topLevelBlocks(css: string): Block[] {
  const out: Block[] = [];
  let depth = 0;
  let start = 0;
  let bodyStart = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') {
      if (depth === 0) bodyStart = i + 1;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        out.push({ prelude: css.slice(start, bodyStart - 1).trim(), body: css.slice(bodyStart, i) });
        start = i + 1;
      }
    }
  }
  return out;
}

const blocks = topLevelBlocks(stripComments(CSS));
const PHONE = /^@media\s*\(\s*max-width:\s*768px\s*\)$/;
const phoneRules: Block[] = blocks.filter(b => PHONE.test(b.prelude)).flatMap(b => topLevelBlocks(b.body));
const plainRules: Block[] = blocks.filter(b => !b.prelude.startsWith('@'));
const otherMediaRules: Block[] = blocks
  .filter(b => b.prelude.startsWith('@media') && !PHONE.test(b.prelude))
  .flatMap(b => topLevelBlocks(b.body));

const selectors = (b: Block) => b.prelude.split(',').map(s => s.trim().replace(/\s+/g, ' '));
const decl = (b: Block, prop: string): string | undefined => {
  const m = new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*([^;]+)`, 'i').exec(b.body);
  return m ? m[1].trim() : undefined;
};
const phoneRuleFor = (selector: string): Block[] => phoneRules.filter(b => selectors(b).includes(selector));

/** Hooks this round added; none may be styled outside the phone breakpoint. */
const ROUND8_HOOKS = ['.rc-root', '.dl-root', '.search-sidebar button', '.nebraska-map-wrapper button', '.nebraska-map-wrapper > button', '.seo-intro__links', '.seo-intro__body'];

describe('round 8: 375 px touch targets live only inside @media (max-width: 768px)', () => {
  it('finds the phone breakpoint rules (parser sanity)', () => {
    expect(phoneRules.length).toBeGreaterThan(5);
  });

  describe.each([
    // selector, property, expected value
    ['.rc-root button', 'min-height', '44px !important'],
    ['.rc-root button', 'min-width', '44px !important'],
    ['.rc-root select', 'min-height', '44px !important'],
    ['.rc-root summary', 'min-height', '44px !important'],
    ['.rc-root input[type="search"]', 'min-height', '44px'],
    ['.dl-root button', 'min-height', '44px !important'],
    ['.dl-root button', 'min-width', '44px !important'],
    ['.search-sidebar button', 'min-height', '44px !important'],
    ['.nebraska-map-wrapper button', 'min-height', '44px !important'],
    ['.nebraska-map-wrapper button', 'min-width', '44px !important'],
    // the 44 px zoom group is 88 px tall; the Satellite button moves below it so their tap areas never overlap
    ['.nebraska-map-wrapper > button', 'top', '108px !important'],
    ['.breadcrumb__link', 'min-width', '44px'],
    ['.page-header h1 button', 'min-height', '44px'],
    ['.seo-intro__links a', 'min-height', '44px'],
    ['.seo-intro__links a', 'min-width', '44px'],
    ['.seo-intro__body a', 'padding-block', '13px'],
    ['.seo-intro__body a', 'margin-block', '-13px'],
    ['button.topic-pill', 'min-height', '44px'],
    ['a.topic-pill', 'min-height', '44px'],
    ['.btn', 'min-height', '44px'],
    ['.zip-search__btn', 'min-height', '44px'],
    ['.zip-search__pill', 'min-height', '44px'],
    ['.sidebar-option', 'min-height', '44px'],
    ['main select', 'min-height', '44px'],
    ['main input[type="search"]', 'min-height', '44px'],
  ])('%s', (selector, prop, value) => {
    it(`sets ${prop}: ${value} inside the phone breakpoint`, () => {
      const rules = phoneRuleFor(selector);
      expect(rules.length).toBeGreaterThan(0);
      expect(rules.map(r => decl(r, prop))).toContain(value);
    });
  });

  it('does not style any round-8 hook outside the phone breakpoint', () => {
    const outside = [...plainRules, ...otherMediaRules];
    const leaks = outside.filter(b => selectors(b).some(s => ROUND8_HOOKS.some(h => s.includes(h))));
    expect(leaks.map(b => b.prelude)).toEqual([]);
  });

  it('does not add min-height / min-width 44px to the shared classes outside the phone breakpoint', () => {
    const SHARED = ['.breadcrumb__link', '.topic-pill', 'button.topic-pill', 'a.topic-pill', '.btn', '.zip-search__btn', '.zip-search__pill', '.sidebar-option'];
    const outside = [...plainRules, ...otherMediaRules];
    const leaks = outside.filter(
      b => selectors(b).some(s => SHARED.includes(s)) && /min-(?:height|width)\s*:\s*44px/.test(b.body),
    );
    expect(leaks.map(b => b.prelude)).toEqual([]);
  });

  it('never loosens the existing touch rules: no min-height below 44px is introduced for the hooks', () => {
    const touch = phoneRules.filter(b => selectors(b).some(s => s.startsWith('.rc-root') || s.startsWith('.seo-intro__')));
    expect(touch.length).toBeGreaterThan(0);
    for (const b of touch) {
      const mh = decl(b, 'min-height');
      if (mh) expect(parseInt(mh, 10)).toBeGreaterThanOrEqual(44);
    }
  });
});

describe('round 8: the CSS hooks exist in the markup', () => {
  it('SeoIntro marks its links list and its body so phone CSS can reach them', () => {
    const html = renderToStaticMarkup(
      <SeoIntro heading="About" links={[{ href: '/search', label: 'Search' }]}>
        <p>See the <a href="/methodology">methodology page</a>.</p>
      </SeoIntro>,
    );
    expect(html).toMatch(/<nav[^>]*class="seo-intro__links"/);
    expect(html).toMatch(/<div[^>]*class="seo-intro__body"/);
  });

  it('DownloadsClient marks its main content root with dl-root', () => {
    const src = fs.readFileSync(path.join(ROOT, 'components', 'downloads-client.tsx'), 'utf8');
    expect(src).toMatch(/<div\s+className="container dl-root"/);
  });

  it('ResultsClient marks its main content root with rc-root', () => {
    const src = fs.readFileSync(path.join(ROOT, 'components', 'results-client.tsx'), 'utf8');
    expect(src).toMatch(/<section\s+className="rc-root"/);
  });
});
