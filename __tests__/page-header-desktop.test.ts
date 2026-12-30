/**
 * Desktop hero for the shared `.page-header` (about 36 pages).
 * Measured live at 1707 px: the full-bleed navy band held a 640 px lead paragraph and a 2rem h1 (the right ~560 px was empty), and the
 * header's text started 16 px LEFT of the body below it, because `.page-header` carried 16 px of side padding that `.container` does not
 * (`.container` pads its own content instead). The fix lives only in a `min-width: 1024px` block, so 375 / 768 px stay as they were.
 */
import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8');
const css = raw.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

/** the text inside the braces of every `@media <query>` block (balanced braces) */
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

const base = stripMedia(css);
const desktop = mediaBlocks(css, /min-width:\s*1024px/).join('\n');
const phone = mediaBlocks(css, /max-width:\s*768px/).join('\n');
const rem = (v: string | null): number => parseFloat(String(v));

describe('desktop .page-header hero', () => {
  it('has a min-width: 1024px block that restyles the header (never a max-width one)', () => {
    expect(desktop).toMatch(/\.page-header\b/);
    expect(rule(desktop, '.page-header__inner')).not.toBeNull();
    expect(rule(desktop, '.page-header h1')).not.toBeNull();
    expect(rule(desktop, '.page-header__lead')).not.toBeNull();
  });

  it('aligns the header text with .container: no side padding on the band, the inner box pads itself like .container', () => {
    const containerPad = decl(rule(base, '.container'), 'padding');
    expect(containerPad).toBe('0 var(--space-4)');
    const band = rule(desktop, '.page-header');
    expect(decl(band, 'padding-left')).toBe('0');
    expect(decl(band, 'padding-right')).toBe('0');
    const inner = rule(desktop, '.page-header__inner');
    expect(decl(inner, 'padding')).toBe(containerPad);
    // same width token, so the two boxes are the same width and centre identically
    expect(decl(inner, 'max-width') ?? decl(rule(base, '.page-header__inner'), 'max-width')).toBe('var(--max-w-content)');
    expect(decl(rule(base, '.container'), 'max-width')).toBe('var(--max-w-content)');
  });

  it('steps the h1 up to 2.5rem and uses a larger lead (>= 1.25rem, 40-48rem wide, about 75 characters a line) with more vertical padding', () => {
    expect(decl(rule(desktop, '.page-header h1'), 'font-size')).toBe('2.5rem');
    const lead = rule(desktop, '.page-header__lead');
    expect(rem(decl(lead, 'font-size'))).toBeGreaterThanOrEqual(1.25);
    expect(decl(lead, 'font-size')).toMatch(/rem$/);
    const maxW = decl(lead, 'max-width');
    expect(maxW).toMatch(/rem$/);
    expect(rem(maxW)).toBeGreaterThanOrEqual(40);
    expect(rem(maxW)).toBeLessThanOrEqual(48);
    const band = rule(desktop, '.page-header');
    expect(decl(band, 'padding-top')).toBe('var(--space-12)');
    expect(decl(band, 'padding-bottom')).toBe('var(--space-12)');
  });

  it('leaves the base (phone and tablet) rules exactly as they were', () => {
    expect(decl(rule(base, '.page-header'), 'padding')).toBe('var(--space-10) var(--space-4)');
    expect(decl(rule(base, '.page-header__inner'), 'max-width')).toBe('var(--max-w-content)');
    expect(decl(rule(base, '.page-header__inner'), 'padding')).toBeNull();
    expect(decl(rule(base, '.page-header h1'), 'font-size')).toBe('2rem');
    expect(decl(rule(base, '.page-header__lead'), 'font-size')).toBe('1.125rem');
    expect(decl(rule(base, '.page-header__lead'), 'max-width')).toBe('640px');
  });

  it('leaves the phone-breakpoint 44 px touch rule for the header title button untouched, and adds nothing else for .page-header there', () => {
    expect(phone).toContain('.page-header h1 button { min-height: 44px; min-width: 44px; }');
    const headerRulesInPhone = [...phone.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim()).filter((s) => /\.page-header/.test(s));
    expect(headerRulesInPhone).toEqual(['.page-header h1 button']);
  });

  it('never targets .page-header inside any max-width block other than the 44 px button rule (nothing leaks to tablet)', () => {
    const maxBlocks = mediaBlocks(css, /max-width:\s*\d+px/).join('\n');
    const selectors = [...maxBlocks.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim()).filter((s) => /\.page-header/.test(s));
    expect(selectors).toEqual(['.page-header h1 button']);
  });

  it('keeps the file encoding: UTF-8 BOM and CRLF line endings', () => {
    expect(raw.charCodeAt(0)).toBe(0xfeff);
    expect(raw).toContain('\r\n');
    expect(raw.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
