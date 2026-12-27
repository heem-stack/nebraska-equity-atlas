/**
 * fix-p12-display items 1 and 2 (Phase 1.1 gate, measured at 375 px on /results):
 *  1  the "Full glossary ->" link inside every glossary popover was 87 x 17 px: components/glossary-term.tsx PopoverBody styled it as running text
 *     (display inline-block, no padding, no min-height).
 *  2  the popover is `position:absolute; left:0` of an inline-block wrapper, so its right edge is the trigger's left + 304 px and nothing keeps it
 *     inside the viewport. The REI badge sits in the page title (app/results/page.tsx h1) at an x that depends on where the title text ends:
 *     at x = 166 the popover reaches 470 and the document scrolls sideways. The popover must be shifted back inside the viewport.
 *
 * jsdom has no layout, so getBoundingClientRect is mocked the way a browser lays the popover out: the dialog's left is the wrapper's left plus the
 * inline `left` the component sets, and it is 304 px wide.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

jest.mock('@/lib/fetch-data', () => ({
  fetchData: jest.fn(async () => ({
    ok: true,
    json: async () => [{ geo_id: '31055', geo_type: 'county', name: 'Douglas', status: 'rated', rei: 99, rei_range: [90, 100], domain_scores: { economics: 99, education: 99 } }],
  })),
}));

import { GlossaryTerm, GlossaryIcon } from '@/components/glossary-term';
import ReiScoreBadge from '@/components/rei-score-badge';

(globalThis as unknown as { React: typeof React }).React = React;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VIEWPORT = 375;
const MARGIN = 8;
const POPOVER_W = 304;
let wrapperLeft = 16;

const realRect = HTMLElement.prototype.getBoundingClientRect;
const realClientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');

function rect(left: number, width: number): DOMRect {
  return { left, right: left + width, top: 0, bottom: 20, width, height: 20, x: left, y: 0, toJSON() { return this; } } as DOMRect;
}

beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.getAttribute('role') === 'dialog') {
      const shift = parseFloat(this.style.left || '0') || 0;
      return rect(wrapperLeft + shift, POPOVER_W);
    }
    const own = this.getAttribute('data-rect');
    if (own) { const [l, w] = own.split(',').map(Number); return rect(l, w); }
    return rect(wrapperLeft, 120);
  };
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, get: () => VIEWPORT });
});
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = realRect;
  if (realClientWidth) Object.defineProperty(Element.prototype, 'clientWidth', realClientWidth);
  delete (document.documentElement as unknown as { clientWidth?: number }).clientWidth;
  document.body.innerHTML = '';
});

async function mount(el: React.ReactElement): Promise<{ root: Root; box: HTMLElement }> {
  const box = document.createElement('div'); document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => { root.render(el); });
  await act(async () => { await Promise.resolve(); });
  return { root, box };
}
const openFirst = async (box: HTMLElement) => {
  await act(async () => { (box.querySelector('button[aria-expanded]') as HTMLButtonElement).click(); });
  return box.querySelector('[role="dialog"]') as HTMLElement;
};
const bounds = (dlg: HTMLElement) => dlg.getBoundingClientRect();

describe('item 1: the "Full glossary" link is a 44 px tap target', () => {
  test.each([
    ['GlossaryTerm', <GlossaryTerm key="t" glossaryKey="rr">ratio</GlossaryTerm>],
    ['GlossaryIcon', <GlossaryIcon key="i" glossaryKey="rr" />],
  ])('%s popover: the link has min-height 44 px, is vertically centred and has side padding', async (_n, el) => {
    const { root, box } = await mount(el);
    const dlg = await openFirst(box);
    const link = dlg.querySelector('a[href="/help#glossary"]') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.style.minHeight).toBe('44px');
    expect(link.style.display).toBe('inline-flex');
    expect(link.style.alignItems).toBe('center');
    expect(parseFloat(link.style.paddingLeft || link.style.padding || '0')).toBeGreaterThan(0);
    await act(async () => root.unmount());
  });
});

describe('item 2: the popover stays inside the viewport wherever its trigger is', () => {
  test.each([16, 71, 166, 250, 340])('trigger at x=%i: the open popover lies within [8, 367] and the page does not widen', async (x) => {
    wrapperLeft = x;
    const { root, box } = await mount(<GlossaryTerm glossaryKey="rr">ratio</GlossaryTerm>);
    const dlg = await openFirst(box);
    const r = bounds(dlg);
    expect(r.right).toBeLessThanOrEqual(VIEWPORT - MARGIN);
    expect(r.left).toBeGreaterThanOrEqual(MARGIN);
    await act(async () => root.unmount());
  });

  test('a trigger already inside the viewport is not moved (left stays 0)', async () => {
    wrapperLeft = 16;
    const { root, box } = await mount(<GlossaryTerm glossaryKey="rr">ratio</GlossaryTerm>);
    const dlg = await openFirst(box);
    expect(parseFloat(dlg.style.left)).toBe(0);
    await act(async () => root.unmount());
  });

  test('the REI badge in the page title (trigger at x=166, the gate case: popover right edge 470) is pulled back inside the viewport', async () => {
    wrapperLeft = 166;
    const { root, box } = await mount(<h1><ReiScoreBadge geo="31055" /></h1>);
    const dlg = await openFirst(box);
    expect(dlg).not.toBeNull();
    const r = bounds(dlg);
    expect(r.right).toBeLessThanOrEqual(VIEWPORT - MARGIN);
    expect(r.left).toBeGreaterThanOrEqual(MARGIN);
    await act(async () => root.unmount());
  });

  test('inside a horizontally scrolling table wrapper the popover is kept inside the wrapper as well', async () => {
    wrapperLeft = 300;
    const { root, box } = await mount(
      <div data-rect="16,343" style={{ overflowX: 'auto' }}><GlossaryTerm glossaryKey="rr">ratio</GlossaryTerm></div>,
    );
    const dlg = await openFirst(box);
    const r = bounds(dlg);
    expect(r.right).toBeLessThanOrEqual(16 + 343 - MARGIN);
    expect(r.left).toBeGreaterThanOrEqual(16 + MARGIN);
    await act(async () => root.unmount());
  });

  test('on a viewport narrower than the popover the popover shrinks to fit (max-width follows the viewport, not a fixed 85vw)', async () => {
    wrapperLeft = 16;
    const { root, box } = await mount(<GlossaryTerm glossaryKey="rr">ratio</GlossaryTerm>);
    const dlg = await openFirst(box);
    expect(dlg.style.maxWidth).toMatch(/100vw/);
    await act(async () => root.unmount());
  });

  test('choosing a related term re-measures: the popover is still inside the viewport after the content changes', async () => {
    wrapperLeft = 250;
    const { root, box } = await mount(<GlossaryTerm glossaryKey="rei">REI</GlossaryTerm>);
    const dlg = await openFirst(box);
    const pill = dlg.querySelector('button') as HTMLButtonElement | null;
    if (pill) await act(async () => { pill.click(); });
    const r = bounds(box.querySelector('[role="dialog"]') as HTMLElement);
    expect(r.right).toBeLessThanOrEqual(VIEWPORT - MARGIN);
    expect(r.left).toBeGreaterThanOrEqual(MARGIN);
    await act(async () => root.unmount());
  });
});
