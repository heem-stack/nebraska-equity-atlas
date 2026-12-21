/**
 * R1 / R2 of the compare page: the Indicator picker is a searchable listbox whose options WRAP, so a label is always
 * read in full (a native <select> clips long option text); one entry per indicator, grouped by domain; keyboard operable.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import IndicatorPicker, { type PickerItem } from '../app/analyze/compare/indicator-picker';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LONG = 'Respondents aged 50-75 who have fully met the USPSTF recommendation for colorectal cancer screening - Received one or more of the recommended CRC tests within the guideline interval';
const items: PickerItem[] = [
  { value: 'pov', label: 'Poverty rate', domain: 'economics' },
  { value: 'mhi', label: 'Median household income', domain: 'economics' },
  { value: 'crc', label: LONG, domain: 'health' },
  { value: 'dep', label: 'Ever told you that you have a form of depression', domain: 'health' },
];
const groupLabel = (d: string) => (d === 'economics' ? 'Economics' : 'Health');

async function setup(selected = '', grouped = true) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  const picked: string[] = [];
  const el = (sel: string) => React.createElement(IndicatorPicker, { id: 'cmp-indicator', items, grouped, groupLabel, selected: sel, onSelect: (v: string) => picked.push(v) });
  await act(async () => { root.render(React.createElement('div', null, React.createElement('label', { htmlFor: 'cmp-indicator' }, 'Indicator'), el(selected))); });
  const input = () => container.querySelector('input') as HTMLInputElement;
  const options = () => Array.from(container.querySelectorAll('[role="option"]')) as HTMLElement[];
  const open = async () => { await act(async () => { input().focus(); input().dispatchEvent(new FocusEvent('focus', { bubbles: true })); input().click(); }); };
  const type = async (text: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input(), text); input().dispatchEvent(new Event('input', { bubbles: true })); });
  };
  const key = async (k: string) => { await act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); }); };
  return { container, root, picked, input, options, open, type, key, done: () => { act(() => root.unmount()); container.remove(); } };
}

describe('IndicatorPicker', () => {
  test('is a combobox named by its visible label, closed until used', async () => {
    const t = await setup();
    expect(t.input().getAttribute('role')).toBe('combobox');
    expect(t.input().getAttribute('aria-expanded')).toBe('false');
    expect(t.container.querySelector('label[for="cmp-indicator"]')?.textContent).toBe('Indicator');
    expect(t.options()).toHaveLength(0);
    t.done();
  });

  test('opening lists every indicator once, under its domain heading', async () => {
    const t = await setup();
    await t.open();
    expect(t.input().getAttribute('aria-expanded')).toBe('true');
    expect(t.options().map((o) => o.getAttribute('data-value'))).toEqual(['pov', 'mhi', 'crc', 'dep']);
    const groups = Array.from(t.container.querySelectorAll('[role="group"]')).map((g) => g.getAttribute('aria-label'));
    expect(groups).toEqual(['Economics', 'Health']);
    t.done();
  });

  test('a very long label is shown in full and wraps: no ellipsis, no clipping', async () => {
    const t = await setup();
    await t.open();
    const long = t.options().find((o) => o.getAttribute('data-value') === 'crc')!;
    expect(long.textContent).toContain(LONG);
    expect(long.style.whiteSpace).toBe('normal');
    expect(long.style.textOverflow || '').not.toBe('ellipsis');
    expect(long.style.overflow || '').not.toBe('hidden');
    for (const o of t.options()) expect(o.textContent ?? '').not.toMatch(/…|\.\.\.$/);
    expect(t.container.innerHTML).not.toMatch(/text-overflow:\s*ellipsis/);
    t.done();
  });

  test('typing filters by every word, in any case and order, and says how many match', async () => {
    const t = await setup();
    await t.open();
    await t.type('INCOME household');
    expect(t.options().map((o) => o.getAttribute('data-value'))).toEqual(['mhi']);
    expect(t.container.querySelector('[role="status"]')?.textContent).toMatch(/1 indicator/);
    await t.type('zzzz');
    expect(t.options()).toHaveLength(0);
    expect(t.container.textContent).toMatch(/No indicators match/);
    t.done();
  });

  test('the domain heading is searchable too', async () => {
    const t = await setup();
    await t.open();
    await t.type('health');
    expect(t.options().map((o) => o.getAttribute('data-value'))).toEqual(['crc', 'dep']);
    t.done();
  });

  test('arrow keys move through options, Enter picks, and the pick shows in full with a way to clear it', async () => {
    const t = await setup();
    await t.open();
    await t.key('ArrowDown'); await t.key('ArrowDown'); await t.key('ArrowDown');
    const active = t.input().getAttribute('aria-activedescendant')!;
    expect(document.getElementById(active)?.getAttribute('data-value')).toBe('crc');
    await t.key('Enter');
    expect(t.picked).toEqual(['crc']);
    expect(t.input().getAttribute('aria-expanded')).toBe('false');
    t.done();
  });

  test('the selected indicator is written out in full next to the box, and Clear resets it', async () => {
    const t = await setup('crc');
    expect(t.container.textContent).toContain(LONG);
    const clear = Array.from(t.container.querySelectorAll('button')).find((b) => /clear/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))!;
    await act(async () => { clear.click(); });
    expect(t.picked).toEqual(['']);
    t.done();
  });

  test('Escape closes without choosing; clicking an option chooses it', async () => {
    const t = await setup();
    await t.open();
    await t.key('Escape');
    expect(t.input().getAttribute('aria-expanded')).toBe('false');
    expect(t.picked).toEqual([]);
    await t.open();
    await act(async () => { t.options()[1].click(); });
    expect(t.picked).toEqual(['mhi']);
    t.done();
  });

  test('ungrouped (one domain chosen): a flat list with no group headings', async () => {
    const t = await setup('', false);
    await t.open();
    expect(t.container.querySelectorAll('[role="group"]')).toHaveLength(0);
    expect(t.options()).toHaveLength(4);
    t.done();
  });
});

describe('IndicatorPicker keyboard and focus', () => {
  test('after Clear, focus stays in the search box instead of falling to the page', async () => {
    const t = await setup('crc');
    const clear = Array.from(t.container.querySelectorAll('button')).find((b) => /clear/i.test(b.getAttribute('aria-label') ?? ''))!;
    await act(async () => { clear.click(); });
    expect(document.activeElement).toBe(t.input());
    t.done();
  });

  test('a resting mouse pointer does not take the keyboard cursor; moving it does', async () => {
    const t = await setup();
    await t.open();
    const second = t.options()[1];
    await act(async () => { second.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(t.input().getAttribute('aria-activedescendant')).toBeNull();
    await act(async () => { second.dispatchEvent(new MouseEvent('mousemove', { bubbles: true })); });
    expect(document.getElementById(t.input().getAttribute('aria-activedescendant')!)?.getAttribute('data-value')).toBe('mhi');
    t.done();
  });

  test('Home and End stay with the text box (caret movement), and Tab or blur closes the list', async () => {
    const t = await setup();
    await t.open();
    for (const k of ['Home', 'End']) {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
      await act(async () => { t.input().dispatchEvent(ev); });
      expect(ev.defaultPrevented).toBe(false);
    }
    await t.key('Tab');
    expect(t.input().getAttribute('aria-expanded')).toBe('false');
    await t.open();
    await act(async () => { t.input().blur(); });
    expect(t.input().getAttribute('aria-expanded')).toBe('false');
    t.done();
  });
});
