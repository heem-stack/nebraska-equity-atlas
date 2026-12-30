/**
 * R-2 release gate, finding 1: /budget was 437 px wide at 375 px. The two "Race Equity Overlay" selects (Focal, Compared with) sized to their longest option,
 * "Composite of groups of color (definition not published by the source)" (397 px), and a hidden Recharts tooltip kept a translate(310px) that still counted
 * as scrollable overflow (417 px). The two source links in the budget prose were 41.6 px high. Measured after the fix in a 375 px viewport: scrollWidth 375,
 * 0 controls under 44 px. This test pins the rules that do it (the browser measurement is in fix-reports/p2-wiring.md).
 */
import fs from 'fs';
import path from 'path';

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'app', 'globals.css'), 'utf8').replace(/\r\n/g, '\n');
const tsx = fs.readFileSync(path.join(root, 'components', 'budget-client.tsx'), 'utf8').replace(/\r\n/g, '\n');

/** the body of every `@media (max-width: 768px) { ... }` block, brace-matched */
function phoneBlocks(src: string): string[] {
  const out: string[] = [];
  const re = /@media \(max-width: 768px\) \{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 1; let i = re.lastIndex;
    while (i < src.length && depth > 0) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
    out.push(src.slice(re.lastIndex, i - 1));
  }
  return out;
}
const phone = phoneBlocks(css).join('\n');
const outsideMedia = (() => { let s = css; for (const b of phoneBlocks(css)) s = s.replace(b, ''); return s; })();

describe('/budget at phone width', () => {
  test('both race selects wear the phone class and can never be wider than their column', () => {
    expect(tsx.match(/className="budget-race-select"/g)?.length).toBe(2);
    expect(tsx.match(/className="budget-race-field"/g)?.length).toBe(2);
    expect(phone).toMatch(/\.budget-page \.budget-race-select \{[^}]*max-width: 100%;/);
    expect(phone).toMatch(/\.budget-page \.budget-race-select \{[^}]*width: 100%;/);
    expect(phone).toMatch(/\.budget-page \.budget-race-field \{[^}]*min-width: 0;/);
  });

  test('the chosen group is printed in full under each select on phones (a closed select shows one line), and not on desktop', () => {
    expect(tsx).toMatch(/className="budget-race-full"[^>]*>\{RACE_GROUPS\.find\(r => r\.value === focalRace\)\?\.label\}/);
    expect(tsx).toMatch(/className="budget-race-full"[^>]*>\{RACE_GROUPS\.find\(r => r\.value === referenceRace\)\?\.label\}/);
    expect(phone).toMatch(/\.budget-page \.budget-race-full \{[^}]*display: block;/);
    expect(phone).toMatch(/\.budget-page \.budget-race-full \{[^}]*overflow-wrap: anywhere;/);
    expect(outsideMedia).toMatch(/\.budget-page \.budget-race-full \{ display: none; \}/);
    expect(css).not.toMatch(/budget-race[^{]*\{[^}]*text-overflow:\s*ellipsis/); // never a silent cut
  });

  test('the two source links in the prose get a 44 px tap area (padding trick, text does not move)', () => {
    expect(tsx.match(/<a className="budget-prose-link" href=/g)?.length).toBe(2);
    expect(tsx).toMatch(/budget-prose-link" href="https:\/\/dhhs\.ne\.gov\//);
    expect(tsx).toMatch(/budget-prose-link" href="https:\/\/www\.unomaha\.edu\//);
    expect(phone).toMatch(/\.budget-page a\.budget-prose-link \{[^}]*padding-block: 16px;[^}]*margin-block: -16px;/);
  });

  test('a hidden chart tooltip cannot widen the page', () => {
    expect(phone).toMatch(/\.budget-page \.recharts-wrapper \{[^}]*overflow: hidden;/);
  });

  test('desktop is untouched: none of the new rules sits outside the phone block except the caption default', () => {
    expect(outsideMedia).not.toMatch(/budget-race-select|budget-race-field|budget-prose-link|recharts-wrapper/);
  });
});
