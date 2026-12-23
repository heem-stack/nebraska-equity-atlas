/**
 * Desktop body alignment: at 1024 px and wider the body of /budget, /cna, /grant-builder, /legislation, /results and the breadcrumb must
 * start at the same left edge as the shared `.page-header` text (see page-header-desktop.test.ts), which is the `.container` content edge:
 * ((viewport - 1200) / 2) + 16 px. Measured before the fix at 1440 px (header text 128.3 px):
 *   /budget +50 (own 1100px wrapper), /cna +150 (own 900px centred wrapper), /grant-builder +8 (24px side padding instead of 16),
 *   /legislation -112 (1440px grid), /results +58 / +158 (own 1100px / 900px centred sections), breadcrumb -16 (band padded the box).
 * Every change is either a `min-width: 1024px` rule or a custom property whose fallback is the old value, so 375 / 768 px are unchanged.
 */
import fs from 'fs';
import path from 'path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const rawCss = read('app/globals.css');
const css = rawCss.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

function mediaBlocks(src: string, query: RegExp): string[] {
  const out: string[] = [];
  const re = new RegExp(String.raw`@media\s*\(\s*${query.source}\s*\)\s*\{`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 1; let i = re.lastIndex;
    while (i < src.length && depth > 0) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
    out.push(src.slice(re.lastIndex, i - 1));
  }
  return out;
}
const stripMedia = (src: string): string => {
  let out = ''; let i = 0;
  while (i < src.length) {
    const at = src.indexOf('@media', i);
    if (at < 0) { out += src.slice(i); break; }
    out += src.slice(i, at);
    const open = src.indexOf('{', at); let depth = 1; let j = open + 1;
    while (j < src.length && depth > 0) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
    i = j;
  }
  return out;
};
const rule = (block: string, selector: string): string | null => {
  for (const m of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim().split(/\s*,\s*/).includes(selector)) return m[2];
  }
  return null;
};
const decl = (body: string | null, prop: string): string | null => {
  if (!body) return null;
  const m = new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`).exec(body);
  return m ? m[1].trim() : null;
};

const base = stripMedia(css);
const desktop = mediaBlocks(css, /min-width:\s*1024px/).join('\n');
const maxBlocks = mediaBlocks(css, /max-width:\s*\d+px/).join('\n');

describe('breadcrumb shares the header text edge at >= 1024px', () => {
  it('drops the band side padding and pads the inner box like .container', () => {
    expect(decl(rule(desktop, '.breadcrumb'), 'padding-left')).toBe('0');
    expect(decl(rule(desktop, '.breadcrumb'), 'padding-right')).toBe('0');
    expect(decl(rule(desktop, '.breadcrumb__inner'), 'padding')).toBe(decl(rule(base, '.container'), 'padding'));
    // same width token as the header and the container, so all three boxes centre identically
    expect(decl(rule(base, '.breadcrumb__inner'), 'max-width')).toBe('var(--max-w-content)');
  });

  it('keeps the base (phone and tablet) breadcrumb padding as it was', () => {
    expect(decl(rule(base, '.breadcrumb'), 'padding')).toBe('var(--space-2) var(--space-4)');
    expect(decl(rule(base, '.breadcrumb__inner'), 'padding')).toBeNull();
    expect(decl(rule(maxBlocks, '.breadcrumb'), 'padding')).toBeNull();
    expect(rule(maxBlocks, '.breadcrumb__inner')).toBeNull();
  });
});

describe('/legislation three-panel grid lines up with the container', () => {
  const grid = rule(base, '.legislation-three-panel');
  it('is as wide as the container with the same 16px side padding (was 1440px)', () => {
    expect(decl(grid, 'max-width')).toBe('var(--max-w-content)');
    expect(decl(grid, 'padding')).toMatch(/^var\(--space-\d+\) var\(--space-4\)$/);
    expect(decl(grid, 'margin')).toBe('0 auto');
  });
  it('uses the compact 220px panels at every desktop width so the bill column stays 680px wide inside 1200px', () => {
    expect(decl(grid, 'grid-template-columns')).toBe('220px 1fr 220px');
    expect(css).not.toMatch(/280px\s+1fr\s+280px/);
  });
  it('still collapses to one column at 1024px and below', () => {
    expect(maxBlocks).toMatch(/\.legislation-three-panel\s*\{\s*grid-template-columns:\s*1fr;\s*\}/);
  });
});

describe('page wrappers that size themselves inline use guarded custom properties set only at >= 1024px', () => {
  it('sets the properties inside the min-width: 1024px block and nowhere else', () => {
    expect(decl(rule(desktop, '.cna-root'), '--cna-max-w')).toBe('var(--max-w-content)');
    expect(decl(rule(desktop, '.cna-root > *'), 'max-width')).toBe('868px');
    expect(decl(rule(desktop, '.gb-root'), '--gb-pad-x')).toBe('var(--space-4)');
    const rc = rule(desktop, '[data-body-align="results"]');
    expect(rc).not.toBeNull();
    expect(decl(rc, '--rc-pad-l')).toBe('var(--space-4)');
    expect(decl(rc, '--rc-trim')).toBe('8px');
    expect(decl(rc, '--rc-ml')).toBe('max(0px, calc((100% - var(--max-w-content)) / 2))');
    for (const prop of ['--cna-max-w', '--gb-pad-x', '--rc-pad-l', '--rc-trim', '--rc-ml']) {
      expect(base).not.toContain(prop);
      expect(maxBlocks).not.toContain(prop);
    }
  });
});

describe('component wrappers keep their old value as the fallback (375 / 768 px unchanged)', () => {
  const budget = read('components/budget-client.tsx');
  const cna = read('components/cna-client.tsx');
  const gb = read('components/grant-builder-client.tsx');
  const rc = read('components/results-client.tsx');

  it('/budget: the wrapper is container-wide (1100px viewports and below never reach the cap)', () => {
    expect(budget).toContain(`<div className="budget-page" style={{ maxWidth: 'var(--max-w-content)', margin: '0 auto', padding: '1.5rem 1rem' }}>`);
  });
  it('/cna: 900px fallback, 16px side padding unchanged, cna-root class carries the desktop rule', () => {
    expect(cna).toContain(`<div className="cna-root" style={{ maxWidth: 'var(--cna-max-w, 900px)', margin: '0 auto', padding: '0 16px 48px' }}>`);
  });
  it('/grant-builder: 1.5rem side padding fallback, 1200px cap unchanged', () => {
    expect(gb).toContain(`padding: '1.5rem var(--gb-pad-x, 1.5rem)',\n        maxWidth: '1200px',`);
    expect(gb).toContain('className="gb-root"');
  });
  it('/results: the three centred sections (loading, results, place not found; marked data-body-align="results", not .rc-root, which is a phone-only hook) anchor to the container edge on desktop only', () => {
    expect(rc).toMatch(/<section\s+className="rc-root"\s+data-body-align="results"\s+style=\{\{ padding: '1\.5rem 1\.5rem 1\.5rem var\(--rc-pad-l, 1\.5rem\)', maxWidth: 'calc\(1100px - var\(--rc-trim, 0px\)\)', margin: '0 auto 0 var\(--rc-ml, auto\)' \}\}>/);
    expect(rc).toContain(`<section\n        data-body-align="results"\n        style={{ padding: '1.5rem 1.5rem 1.5rem var(--rc-pad-l, 1.5rem)', maxWidth: 'calc(1100px - var(--rc-trim, 0px))', margin: '0 auto 0 var(--rc-ml, auto)' }}`);
    expect(rc).toContain(`<section data-body-align="results" style={{ padding: '2rem 1.5rem 2rem var(--rc-pad-l, 1.5rem)', maxWidth: 'calc(900px - var(--rc-trim, 0px))', margin: '0 auto 0 var(--rc-ml, auto)' }}>`);
    // no bare 1100px / 900px centred wrapper is left
    expect(rc).not.toMatch(/maxWidth: '(1100|900)px', margin: '0 auto'/);
  });
});

describe('routes and encodings', () => {
  it('keeps the edge runtime on the routes that declare it', () => {
    for (const p of ['app/budget/page.tsx', 'app/legislation/page.tsx', 'app/results/page.tsx']) {
      expect(read(p)).toMatch(/export const runtime = 'edge';/);
    }
  });
  it('keeps app/globals.css as UTF-8 BOM + CRLF and the touched components as LF', () => {
    expect(rawCss.charCodeAt(0)).toBe(0xfeff);
    expect(rawCss.replace(/\r\n/g, '')).not.toContain('\n');
    for (const p of ['components/budget-client.tsx', 'components/cna-client.tsx', 'components/grant-builder-client.tsx', 'components/results-client.tsx']) {
      expect(read(p)).not.toContain('\r');
    }
  });
});
