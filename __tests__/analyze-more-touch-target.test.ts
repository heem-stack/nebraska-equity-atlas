/**
 * Round 12 (F2): the "and N more" expander of the geography note (a <details> / <summary>) is a 44 px tap target on a phone.
 * Live re-test 7 measured it at 56 x 11 px with 10 px text at 375 px. The 44 px rule lives in the phone breakpoint of app/globals.css only,
 * so the desktop note is unchanged, and the summary carries no inline display / font-size that would defeat the rule.
 */
import fs from 'fs';
import path from 'path';
import { geographyNote } from '@/lib/analyze-display';

const css = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8');

/** the text inside the braces of every `@media (max-width: 768px)` block (balanced braces) */
function phoneBlocks(src: string): string[] {
  const out: string[] = [];
  const re = /@media\s*\(\s*max-width:\s*768px\s*\)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 1; let i = re.lastIndex;
    while (i < src.length && depth > 0) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
    out.push(src.slice(re.lastIndex, i - 1));
  }
  return out;
}
const outsideMedia = (src: string): string => {
  let rest = src;
  for (const b of phoneBlocks(src)) rest = rest.replace(b, '');
  return rest;
};
const ruleFor = (block: string, selectorPart: RegExp): string | null => {
  for (const m of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (selectorPart.test(m[1])) return m[2];
  return null;
};

describe('F2 the "and N more" expander', () => {
  const stateOnly = Array.from({ length: 25 }, (_, i) => `Indicator number ${i + 1}`);
  const note = geographyNote({ selectedName: 'Archer CDP, NE', local: [], missing: [], stateOnly });

  it('the note collapses a long list behind a <details class="az-more"> with a summary "and 19 more"', () => {
    expect(note).toMatch(/<details class="az-more"/);
    expect(note).toMatch(/<summary[^>]*>and 19 more<\/summary>/);
  });

  it('the summary has no inline display or font-size (an inline style would override the phone rule)', () => {
    const summary = /<summary([^>]*)>/.exec(note)![1];
    expect(summary).not.toMatch(/display\s*:/);
    expect(summary).not.toMatch(/font-size\s*:/);
    expect(summary).toMatch(/class="az-more-summary"/);
  });

  it('the details element carries no inline display (the phone rule makes it a block row)', () => {
    expect(/<details([^>]*)>/.exec(note)![1]).not.toMatch(/display\s*:/);
  });

  it('inside the phone breakpoint the summary is at least 44 px tall with readable text', () => {
    const rules = phoneBlocks(css).map((b) => ruleFor(b, /\.az-more-summary|\.az-more\s*>\s*summary|\.az-more\s+summary/)).filter(Boolean) as string[];
    expect(rules.length).toBeGreaterThan(0);
    const decl = rules.join(';');
    expect(decl).toMatch(/min-height:\s*44px/);
    expect(decl).toMatch(/display:\s*(inline-flex|flex|block)/);
    const fs14 = /font-size:\s*([\d.]+)(px|rem)/.exec(decl);
    expect(fs14).not.toBeNull();
    const px = fs14![2] === 'rem' ? Number(fs14![1]) * 16 : Number(fs14![1]);
    expect(px).toBeGreaterThanOrEqual(14);
  });

  it('desktop is unchanged: no min-height rule for the summary outside the phone breakpoint', () => {
    expect(ruleFor(outsideMedia(css), /\.az-more-summary|\.az-more\s*>\s*summary/)?.includes('min-height') ?? false).toBe(false);
  });
});
