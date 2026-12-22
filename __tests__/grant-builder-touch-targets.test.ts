/**
 * Round 9 (F3): at phone width every interactive control of /grant-builder is at least 44 px tall with a 44 px hit area (live gate: 46 of 64 controls
 * were 18 to 39 px). The sizes come from inline styles, so the rules are !important CSS in the component's own <style>, and only inside the phone
 * @media: desktop is unchanged.
 */
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(process.cwd(), 'components/grant-builder-client.tsx'), 'utf8');
const style = /<style>\{`([\s\S]*?)`\}<\/style>/.exec(src)![1];

/** the CSS inside each top-level @media (...) { ... } block, and the CSS outside every block */
function split(css: string): { media: Array<{ query: string; body: string }>; outside: string } {
  const media: Array<{ query: string; body: string }> = [];
  let outside = '';
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf('@media', i);
    if (at === -1) { outside += css.slice(i); break; }
    outside += css.slice(i, at);
    const open = css.indexOf('{', at);
    let depth = 1; let j = open + 1;
    while (j < css.length && depth > 0) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    media.push({ query: css.slice(at, open).trim(), body: css.slice(open + 1, j - 1) });
    i = j;
  }
  return { media, outside };
}
const { media, outside } = split(style.replace(/\/\*[\s\S]*?\*\//g, ''));
const phone = media.filter((m) => /max-width:\s*640px/.test(m.query)).map((m) => m.body).join('\n');

describe('Grant Builder touch targets (phone breakpoint only)', () => {
  it('the style text has no quote character: the server escapes it (&quot; / &#x27;) and React reports a hydration mismatch (seen live)', () => {
    expect(style).not.toMatch(/["']/);
  });

  it('the rules live inside @media (max-width: 640px); nothing outside a media block sizes a control', () => {
    expect(phone).toMatch(/min-height:\s*44px/);
    expect(outside).not.toMatch(/min-height/);
    expect(outside.replace(/\s+/g, '')).toBe('');
  });

  it('selects, text inputs, textareas, buttons and summaries are at least 44 px tall', () => {
    for (const sel of ['.gb-root select', '.gb-root textarea', '.gb-root input:not([type=checkbox]):not([type=radio])', '.gb-root button', '.gb-root summary']) {
      expect(phone).toContain(sel);
    }
    expect(phone).toMatch(/\.gb-root summary\s*\{[^}]*min-height:\s*44px\s*!important/);
  });

  it('a checkbox sits in a label that is 44 px tall and full width (the label is the hit area)', () => {
    expect(phone).toMatch(/label\.gb-check\s*\{[^}]*min-height:\s*44px\s*!important[^}]*\}/);
    expect(phone).toMatch(/label\.gb-check\s*\{[^}]*width:\s*100%/);
  });

  it('buttons keep a 44 px width as well (icon-only and glossary buttons)', () => {
    expect(phone).toMatch(/\.gb-root button\s*\{[^}]*min-width:\s*44px/);
  });

  it('every checkbox label of the component carries gb-check, and the page root carries gb-root', () => {
    const checks = [...src.matchAll(/^\s+type="checkbox"$/gm)].length;
    const labels = [...src.matchAll(/className="gb-check"/g)].length;
    expect(checks).toBe(labels);
    expect(src).toContain('className="gb-root"');
  });
});
