/**
 * fix-layout D3 + D8 (live re-test of Phase 1, measured at 375 px):
 *  D3  /analyze/compare: the Domain, Indicator, Geography A / B and Year controls were 40 px tall and the Clear button 46 x 28 px. The cause is
 *      the inline `minHeight: 40` / `28` on those elements: an inline declaration beats the phone rule `main select { min-height: 44px }`.
 *  D8  /results: the four pooled-area links were 38 px tall (inline padding 0.375rem and minHeight 1.75rem).
 * The fix is one class per control family and one !important rule per family inside the existing phone breakpoint (max-width: 768px); nothing
 * outside a phone block mentions those classes, so desktop is unchanged.
 */
import fs from 'fs';
import path from 'path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import IndicatorPicker from '../app/analyze/compare/indicator-picker';
import PooledAreaPicker from '../components/pooled-area-picker';
import { POOLED_AREAS } from '../lib/pooled-areas';

(globalThis as unknown as { React: typeof React }).React = React;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const blocks = topLevelBlocks(stripComments(read('app/globals.css')));
const PHONE = /^@media\s*\(\s*max-width:\s*768px\s*\)$/;
const phoneRules = blocks.filter((b) => PHONE.test(b.prelude)).flatMap((b) => topLevelBlocks(b.body));
const outsidePhone = blocks.filter((b) => !PHONE.test(b.prelude)).map((b) => `${b.prelude}{${b.body}}`).join('\n');
const phoneRule = (cls: string) => phoneRules.find((r) => r.prelude.split(',').map((s) => s.trim()).includes(cls));

describe('D3: compare controls reach 44 px at phone width', () => {
  test.each(['.cmp-control', '.cmp-clear'])('the phone block sizes %s to at least 44 px with !important (an inline minHeight would win otherwise)', (cls) => {
    const rule = phoneRule(cls);
    expect(rule).toBeDefined();
    expect(rule!.body).toMatch(/min-height:\s*44px\s*!important/);
  });

  test('the Clear button is also 44 px wide and centres its label', () => {
    const rule = phoneRule('.cmp-clear')!;
    expect(rule.body).toMatch(/min-width:\s*44px\s*!important/);
  });

  test('nothing outside the phone block mentions those classes, so desktop is unchanged', () => {
    expect(outsidePhone).not.toMatch(/cmp-control|cmp-clear/);
  });

  test('every <select> of the compare page carries the class', () => {
    const src = read('app/analyze/compare/compare-client.tsx');
    const selects = (src.match(/<select\b/g) ?? []).length;
    expect(selects).toBeGreaterThanOrEqual(5);
    expect((src.match(/className="cmp-control" style=\{selectStyle\}/g) ?? []).length).toBe(selects);
  });

  test('the indicator box and its Clear button render with the classes', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<IndicatorPicker id="cmp-indicator" items={[{ value: 'pov', label: 'Child poverty rate', domain: 'economics' }]} grouped={false} groupLabel={(d) => d} selected="pov" onSelect={() => undefined} />);
    });
    expect(container.querySelector('input')!.className).toContain('cmp-control');
    const clear = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Clear')!;
    expect(clear.className).toContain('cmp-clear');
    expect(clear.getAttribute('aria-label')).toBe('Clear selected indicator');
    act(() => root.unmount()); container.remove();
  });

  test('desktop heights are unchanged: the inline minHeight values stay', () => {
    expect(read('app/analyze/compare/indicator-picker.tsx')).toMatch(/minHeight: 40/);
    expect(read('app/analyze/compare/indicator-picker.tsx')).toMatch(/minHeight: 28/);
    expect(read('app/analyze/compare/compare-client.tsx')).toMatch(/minHeight: 40/);
  });
});

describe('D8: pooled-area links reach 44 px at phone width', () => {
  test('the phone block sizes .pooled-area-link to 44 px (inline padding and minHeight otherwise win)', () => {
    const rule = phoneRule('.pooled-area-link');
    expect(rule).toBeDefined();
    expect(rule!.body).toMatch(/min-height:\s*44px\s*!important/);
    expect(rule!.body).toMatch(/display:\s*inline-flex/);
    expect(rule!.body).toMatch(/align-items:\s*center/);
    expect(outsidePhone).not.toMatch(/pooled-area-link/);
  });

  test('every link in the picker carries the class and keeps its href and aria-current', () => {
    const html = renderToStaticMarkup(<PooledAreaPicker current={POOLED_AREAS[0].key} />);
    const links = html.match(/<a\b[^>]*>/g) ?? [];
    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const a of links) {
      expect(a).toContain('class="pooled-area-link"');
      expect(a).toMatch(/href="\/results\?geo=/);
    }
    expect(html).toContain('aria-current="page"');
  });
});

describe('D3 follow-up: the other compare controls reach 44 px at phone width', () => {
  test('the phone block sizes the Export CSV button, the "Which ... are these?" summaries and the in-sentence Downloads links', () => {
    const exp = phoneRule('.cmp-export');
    expect(exp).toBeDefined();
    expect(exp!.body).toMatch(/min-height:\s*44px/);
    expect(exp!.body).toMatch(/min-width:\s*44px/);
    const sum = phoneRule('.cmp-more-summary');
    expect(sum).toBeDefined();
    expect(sum!.body).toMatch(/display:\s*flex/);
    expect(sum!.body).toMatch(/min-height:\s*44px/);
    // a link inside a 12 px sentence keeps its line: padding cancelled by an equal negative margin (the repo's pattern for running-text links)
    const link = phoneRule('.cmp-tap-link');
    expect(link).toBeDefined();
    expect(link!.body).toMatch(/padding-block:\s*16px/);
    expect(link!.body).toMatch(/margin-block:\s*-16px/);
  });

  test('nothing outside the phone block styles them (desktop unchanged)', () => {
    expect(outsidePhone).not.toMatch(/cmp-export|cmp-more-summary|cmp-tap-link/);
  });

  test('the compare page carries the classes: 1 export button, 2 summaries, 3 Downloads links', () => {
    const src = read('app/analyze/compare/compare-client.tsx');
    expect((src.match(/className="cmp-export"/g) ?? []).length).toBe(1);
    expect((src.match(/<summary className="cmp-more-summary"/g) ?? []).length).toBe(2);
    expect((src.match(/<a className="cmp-tap-link" href="\/downloads">Downloads page<\/a>/g) ?? []).length).toBe(3);
    expect(src).not.toMatch(/<a href="\/downloads">/);
  });
});
