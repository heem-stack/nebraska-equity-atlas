/**
 * R1 + R2 contract for the indicator picker:
 *  - an indicator that exists for several years / sources is ONE option in the select;
 *  - its years / sources are chips in a radiogroup, latest year selected by default;
 *  - the selected indicator's full label is printed in a wrapping line (a closed native select clips it);
 *  - nothing is truncated, no ellipsis, no inline text-overflow / line-clamp / nowrap.
 */
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import IndicatorVariantPicker from '../components/indicator-variant-picker';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ITEMS = [
  { id: 'a24', label: 'Uninsured Rate (ACS 2024)' },
  { id: 's', label: 'Uninsured Rate (SAHIE)' },
  { id: 's24', label: 'Uninsured Rate (SAHIE 2024)' },
  { id: 'h24', label: 'Home Purchase Mortgage Denial Rate (HMDA 2024)' },
  { id: 'h25', label: 'Home Purchase Mortgage Denial Rate (HMDA 2025)' },
  { id: 'long', label: 'Owner households with a mortgage paying 30% or more of their income on housing costs (ACS 2024)' },
];

let host: HTMLDivElement;
let root: Root;
let last = '';

function Harness({ initial }: { initial: string }) {
  const [v, setV] = useState(initial);
  last = v;
  return <IndicatorVariantPicker label="Indicator" items={ITEMS} value={v} onChange={(id) => { last = id; setV(id); }} />;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('IndicatorVariantPicker', () => {
  it('lists each indicator once', () => {
    act(() => root.render(<Harness initial="a24" />));
    const opts = [...host.querySelectorAll('select option')].map((o) => o.textContent);
    expect(opts).toEqual([
      'Uninsured Rate',
      'Home Purchase Mortgage Denial Rate',
      'Owner households with a mortgage paying 30% or more of their income on housing costs (ACS 2024)',
    ]);
  });

  it('shows the full option text without any truncation', () => {
    act(() => root.render(<Harness initial="long" />));
    const opts = [...host.querySelectorAll('select option')].map((o) => o.textContent ?? '');
    expect(opts.every((t) => !t.includes('…'))).toBe(true);
    const selected = host.querySelector('[data-testid="ivp-selected"]')!;
    expect(selected.textContent).toContain('Owner households with a mortgage paying 30% or more of their income on housing costs');
  });

  it('shows year / source chips for a multi-variant indicator, latest year selected by default', () => {
    act(() => root.render(<Harness initial="h25" />));
    const chips = [...host.querySelectorAll('[role="radio"]')];
    expect(chips.map((c) => c.textContent)).toEqual(['HMDA 2025', 'HMDA 2024']);
    expect(chips[0].getAttribute('aria-checked')).toBe('true');
    expect(chips[1].getAttribute('aria-checked')).toBe('false');
  });

  it('shows no chips for a single-variant indicator', () => {
    act(() => root.render(<Harness initial="long" />));
    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(0);
  });

  it('picking a chip selects that variant id', () => {
    act(() => root.render(<Harness initial="h25" />));
    const chips = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    act(() => chips[1].click());
    expect(last).toBe('h24');
  });

  it('changing the indicator selects its latest-year variant', () => {
    act(() => root.render(<Harness initial="a24" />));
    const sel = host.querySelector('select') as HTMLSelectElement;
    const key = [...sel.options].find((o) => o.textContent === 'Home Purchase Mortgage Denial Rate')!.value;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(sel, key);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(last).toBe('h25');
  });

  it('has an accessible name on the select and the chip group', () => {
    act(() => root.render(<Harness initial="a24" />));
    const sel = host.querySelector('select')!;
    const lab = host.querySelector(`label[for="${sel.id}"]`);
    expect(lab?.textContent).toBe('Indicator');
    expect(host.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Year or source');
  });

  it('never clips: no inline text-overflow, line-clamp or nowrap on any element', () => {
    act(() => root.render(<Harness initial="long" />));
    host.querySelectorAll<HTMLElement>('*').forEach((el) => {
      expect(el.style.textOverflow).toBe('');
      expect(el.style.whiteSpace).not.toBe('nowrap');
      expect((el.style as unknown as Record<string, string>).webkitLineClamp ?? '').toBe('');
    });
  });
});
