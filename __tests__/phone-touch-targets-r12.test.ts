/**
 * Release 12 touch targets (live retest10/retest11, both measured at 375 px):
 *  1. /results place-not-found: the "Return to search" link was 123 x 26 px. It now carries the class rc-notfound-link, and a rule inside the
 *     existing @media (max-width: 768px) block makes it 44 px tall; nothing outside a media block styles it, so desktop is unchanged.
 *  2. /grant-builder: the 32 checkbox inputs were 24 x 24 px (the labels around them were already 44 px). The input itself is now 44 x 44 inside
 *     @media (max-width: 640px), the visible box stays 24 px, and nothing outside that block sizes a checkbox.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

interface Block { prelude: string; body: string }
function topLevelBlocks(css: string): Block[] {
  const out: Block[] = [];
  let depth = 0; let start = 0; let bodyStart = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') { if (depth === 0) bodyStart = i + 1; depth++; }
    else if (css[i] === '}') { depth--; if (depth === 0) { out.push({ prelude: css.slice(start, bodyStart - 1).trim(), body: css.slice(bodyStart, i) }); start = i + 1; } }
  }
  return out;
}

describe('/results place-not-found link: 44 px at phone width, desktop unchanged', () => {
  const blocks = topLevelBlocks(stripComments(read('app/globals.css')));
  const phone = blocks.filter((b) => /^@media\s*\(\s*max-width:\s*768px\s*\)$/.test(b.prelude)).flatMap((b) => topLevelBlocks(b.body));
  const outside = blocks.filter((b) => !/^@media\s*\(\s*max-width:\s*768px\s*\)$/.test(b.prelude));

  test('the phone block sizes .rc-notfound-link to at least 44 x 44', () => {
    const rule = phone.find((b) => b.prelude.split(',').map((s) => s.trim()).includes('.rc-notfound-link'));
    expect(rule).toBeDefined();
    expect(rule!.body).toMatch(/min-height:\s*44px/);
    expect(rule!.body).toMatch(/min-width:\s*44px/);
    expect(rule!.body).toMatch(/line-height:\s*44px/);
  });

  test('nothing outside a phone media block mentions .rc-notfound-link, and no other media block does', () => {
    expect(outside.map((b) => b.prelude + '{' + b.body).join('\n')).not.toContain('rc-notfound-link');
  });

  test('the link in the component has the class, still points at /search, and the not-found section keeps its desktop alignment hook', () => {
    const rc = read('components/results-client.tsx');
    expect(rc).toMatch(/<a\s+href="\/search"\s+className="rc-notfound-link"/);
    expect(rc).toContain('data-body-align="results"');
    expect(rc).not.toMatch(/\.rc-root[^\n]*rc-notfound-link/);
  });
});

describe('/grant-builder checkboxes: the input itself is 44 x 44 at phone width', () => {
  const src = read('components/grant-builder-client.tsx');
  const style = /<style>\{`([\s\S]*?)`\}<\/style>/.exec(src)![1].replace(/\/\*[\s\S]*?\*\//g, '');
  const media = topLevelBlocks(style);
  const phone = media.filter((b) => /max-width:\s*640px/.test(b.prelude)).map((b) => b.body).join('\n');
  const outside = media.filter((b) => !/max-width:\s*640px/.test(b.prelude)).map((b) => b.prelude + b.body).join('\n');
  const rule = (sel: string) => new RegExp(`${sel.replace(/[.[\]()*+?^$|\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(phone)?.[1] ?? '';

  test('the checkbox rule makes the input 44 x 44, keeps flex-shrink, and is inside the phone media block only', () => {
    const r = rule('.gb-root input[type=checkbox]');
    expect(r).toMatch(/width:\s*44px\s*!important/);
    expect(r).toMatch(/height:\s*44px\s*!important/);
    expect(r).not.toMatch(/(^|[^-])(width|height):\s*24px/);
    expect(r).toMatch(/flex-shrink:\s*0\s*!important/);
    expect(outside).not.toMatch(/checkbox/);
  });

  test('the visible box is still 24 px: a 10 px transparent border, fill clipped to the padding box, 2 px outline drawn inside', () => {
    const r = rule('.gb-root input[type=checkbox]');
    expect(r).toMatch(/box-sizing:\s*border-box\s*!important/);
    expect(r).toMatch(/border:\s*10px solid transparent\s*!important/);
    expect(r).toMatch(/background-clip:\s*padding-box/);
    expect(r).toMatch(/inset 0 0 0 2px/);
    expect(r).toMatch(/appearance:\s*none\s*!important/);
  });

  test('the negative side margins keep the box and the label text where they were', () => {
    expect(rule('.gb-root input[type=checkbox]')).toMatch(/margin:\s*0 -10px\s*!important/);
  });

  test('a checked box shows a checkmark (URL-encoded SVG, no quote character) and a keyboard focus ring', () => {
    const checked = rule('.gb-root input[type=checkbox]:checked');
    expect(checked).toMatch(/background-color:\s*#005ea2/);
    expect(checked).toMatch(/url\(data:image\/svg\+xml,%3Csvg/);
    expect(rule('.gb-root input[type=checkbox]:focus-visible')).toMatch(/outline:\s*3px solid/);
    expect(/<style>\{`([\s\S]*?)`\}<\/style>/.exec(src)![1]).not.toMatch(/["']/);
  });

  test('the label row is still the 44 px full-width hit area', () => {
    expect(rule('.gb-root label.gb-check')).toMatch(/min-height:\s*44px\s*!important/);
  });
});
