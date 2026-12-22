/**
 * No-emoji guard (round 8).
 *
 * Owner rule: NO emoji or pictographic symbols anywhere on the site. Decorative or
 * meaningful glyphs must be official `lucide-react` icons (see components/icon.tsx);
 * text that cannot hold a component (exports, aria-labels, titles, meta) uses words only.
 *
 * This test scans source for:
 *   - literal pictographic characters (emoji, dingbats, misc symbols, misc technical,
 *     misc symbols and arrows, geometric shapes, diagonal/two-way arrows, circled-i, variation
 *     selector U+FE0F, ZWJ U+200D, keycap U+20E3)
 *   - the same code points written as JS escapes (\u{1F3DB}, \u26A0, \uD83C\uDFD9) or as HTML numeric
 *     entities (&#9888; &#x26A0;)
 *
 * Allowed (not pictographic): the plain text arrows U+2190-2193 (<- -> up down), x, >=, <=, +/-, minus,
 * en/em dash, middle dot, bullet, non-breaking hyphen, superscripts, etc. Those are outside the ranges.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');

// [from, to] inclusive code point ranges that are forbidden.
const FORBIDDEN: Array<[number, number]> = [
  [0x1f000, 0x1faff], // emoji, pictographs, transport, supplemental symbols
  [0x2600, 0x27bf], // misc symbols + dingbats (check marks, warning sign, scales, sparkle, pencil ...)
  [0x2b00, 0x2bff], // misc symbols and arrows (down arrow U+2B07, star U+2B50, circle U+2B55)
  [0x2300, 0x23ff], // misc technical (hourglass U+23F3, watch, keyboard ...)
  [0x25a0, 0x25ff], // geometric shapes (sort triangles, circles)
  [0x2194, 0x21ff], // diagonal / two-way arrows (U+2190-2193 plain arrows stay allowed)
  [0x2139, 0x2139], // information source
  [0x24d8, 0x24d8], // circled latin small letter i
  [0xfe0f, 0xfe0f], // emoji variation selector
  [0x200d, 0x200d], // zero width joiner (emoji sequences)
  [0x20e3, 0x20e3], // combining enclosing keycap
];

function isForbidden(cp: number): boolean {
  return FORBIDDEN.some(([a, b]) => cp >= a && cp <= b);
}

const SOURCE_EXT = /\.(tsx?|css|js|mjs|txt|html|xml|json|webmanifest)$/i;

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (SOURCE_EXT.test(e.name)) out.push(p);
  }
}

function targetFiles(): string[] {
  const files: string[] = [];
  walk(path.join(ROOT, 'app'), files);
  walk(path.join(ROOT, 'components'), files);
  walk(path.join(ROOT, 'lib'), files);
  // public/ top-level static text files only (public/data is generated data, handled separately).
  const pub = path.join(ROOT, 'public');
  for (const e of fs.readdirSync(pub, { withFileTypes: true })) {
    if (e.isFile() && /\.(txt|html|xml|json|webmanifest)$/i.test(e.name)) files.push(path.join(pub, e.name));
  }
  return files;
}

const ESCAPE_BRACE = /\\u\{([0-9a-fA-F]{1,6})\}/g;
const ESCAPE_4 = /\\u([0-9a-fA-F]{4})/g;
const ENTITY_DEC = /&#(\d{2,7});/g;
const ENTITY_HEX = /&#[xX]([0-9a-fA-F]{2,6});/g;

function findings(file: string): string[] {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const text = fs.readFileSync(file, 'utf8');
  const out: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const hits: string[] = [];
    for (const ch of line) {
      const cp = ch.codePointAt(0)!;
      if (isForbidden(cp)) hits.push(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
    }
    for (const m of line.matchAll(ESCAPE_BRACE)) {
      const cp = parseInt(m[1], 16);
      if (isForbidden(cp)) hits.push(`escape ${m[0]}`);
    }
    // Surrogate pair written as two \uXXXX escapes, and single BMP escapes.
    const four = [...line.matchAll(ESCAPE_4)].map((m) => parseInt(m[1], 16));
    for (let k = 0; k < four.length; k++) {
      const hi = four[k];
      const lo = four[k + 1];
      if (hi >= 0xd800 && hi <= 0xdbff && lo !== undefined && lo >= 0xdc00 && lo <= 0xdfff) {
        const cp = (hi - 0xd800) * 0x400 + (lo - 0xdc00) + 0x10000;
        if (isForbidden(cp)) hits.push(`surrogate escape U+${cp.toString(16).toUpperCase()}`);
        k++;
      } else if (isForbidden(hi)) {
        hits.push(`escape \\u${hi.toString(16).toUpperCase().padStart(4, '0')}`);
      }
    }
    for (const m of line.matchAll(ENTITY_DEC)) if (isForbidden(parseInt(m[1], 10))) hits.push(`entity ${m[0]}`);
    for (const m of line.matchAll(ENTITY_HEX)) if (isForbidden(parseInt(m[1], 16))) hits.push(`entity ${m[0]}`);
    if (hits.length) out.push(`${rel}:${i + 1}  ${hits.join(', ')}  |  ${line.trim().slice(0, 100)}`);
  });
  return out;
}

describe('no emoji / pictographic symbols in site source', () => {
  const files = targetFiles();

  it('scans a sensible set of files', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.some((f) => f.replace(/\\/g, '/').endsWith('components/grant-builder-client.tsx'))).toBe(true);
    expect(files.some((f) => f.replace(/\\/g, '/').endsWith('public/llms.txt'))).toBe(true);
  });

  it('has no forbidden glyphs (fails with file:line)', () => {
    const all = files.flatMap(findings);
    expect(all.join('\n')).toBe('');
  });

  it('detector self-check: flags emoji, escapes and entities; allows plain arrows', () => {
    const probe = (s: string) => {
      const tmp = path.join(ROOT, '__tests__', '.emoji-probe.tmp.ts');
      fs.writeFileSync(tmp, s, 'utf8');
      try {
        return findings(tmp);
      } finally {
        fs.unlinkSync(tmp);
      }
    };
    expect(probe('const a = "\u{1F4CA}";').length).toBe(1);
    expect(probe('const a = "\u26A0";').length).toBe(1);
    expect(probe('const a = "\\u{1F3DB}";').length).toBe(1);
    expect(probe('const a = "\\uD83C\\uDFD9";').length).toBe(1);
    expect(probe('<b>&#9888;</b>').length).toBe(1);
    expect(probe('<b>&#x2705;</b>').length).toBe(1);
    expect(probe('x \u2192 y \u2190 z \u2191 \u2193 \u00d7 \u2265 \u2264 \u2014 \u00b7').length).toBe(0);
  });
});
