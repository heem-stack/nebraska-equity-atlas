/**
 * stat-ui (statistical accuracy sweep): the EC-5 "Economic Mobility Score" built its components three different ways and cited "REI-NE composite methodology":
 *  - income / homeownership / education: focus / comparison x 100, uncapped (a group doing better than the comparison scored above 100),
 *  - employment: 100 - (rate ratio - 1) x 20, a linear formula that exists nowhere else (an unemployment ratio of 2.0 scored 80, REI-NE scores it 50).
 * The REI-NE rule (scripts/data-quality/rei-method.mjs steps 3-4): perf = value / reference for higher-is-better, reference / value for lower-is-better;
 * parity = 100 x min(1, perf).
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));
import AnalyzeClient from '@/components/analyze-client';
import { parityScore } from '@/lib/analyze-display';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.setTimeout(300000);

describe('parityScore', () => {
  it('higher-is-better: ratio x 100, capped at 100', () => {
    expect(parityScore(0.6, true)).toBeCloseTo(60);
    expect(parityScore(1.1, true)).toBe(100);
    expect(parityScore(1, true)).toBe(100);
  });
  it('lower-is-better: 100 / ratio, capped at 100; ratio 2.0 is 50 (not 80)', () => {
    expect(parityScore(2, false)).toBeCloseTo(50);
    expect(parityScore(0.5, false)).toBe(100);
    expect(parityScore(1.9, false)).toBeCloseTo(52.63, 1);
  });
  it('no score from a missing, zero or negative ratio', () => {
    for (const bad of [null, undefined, 0, -1, NaN, Infinity]) expect(parityScore(bad as number, true)).toBeNull();
  });
});

describe('EC-5 uses the REI-NE parity rule', () => {
  const DATA = path.join(process.cwd(), 'public/data');
  const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
  let container: HTMLDivElement; let root: Root;
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const textOf = (el: Element) => el.innerHTML.replace(/<\/(span|div|tr|td|th|summary|li|p)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); });
  it.each([['asian'], ['black']])('%s focus: every component is capped at 100 and the employment line is 100 / ratio', async (race) => {
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<AnalyzeClient data={readJson('canonical_extended_allrace.json')} countyData={[]} toolData={readJson('analyze_tools_data.json')} zctaGaps={{}} defaultDomain="all" />); });
    await flush(); await flush();
    const sel = container.querySelector<HTMLSelectElement>('#az-banner-focus-race')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, race); sel.dispatchEvent(new Event('change', { bubbles: true })); });
    const c = Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((x) => (x.querySelector('.az-num')?.textContent ?? '').split(' ')[0] === 'EC-5')!;
    await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
    const t = textOf(c.querySelector('.az-output')!);
    // Asian median household income $87,669 vs White $79,885 is above parity: capped (it printed 110/100); Black $48,119 / $79,885 = 60
    expect(t).toMatch(race === 'asian' ? /Income Parity Score 100\/100/ : /Income Parity Score 60\/100/);
    if (race === 'black') {
      const um = /Employment Parity Score[^/]*?(\d+)\/100 \(Unemp ratio: ([\d.]+)x\)/.exec(t);
      expect(um).toBeTruthy();
      expect(Number(um![1])).toBe(Math.round(Math.min(100, 100 / Number(um![2]))));
    }
    for (const m of t.matchAll(/(\d+)\/100/g)) expect(Number(m[1])).toBeLessThanOrEqual(100);
  });
});

import { parseDisparityRange } from '@/lib/analyze-display';
describe('parseDisparityRange (traffic-stop disparity in analyze_supplemental_data.json is a number or a range)', () => {
  it('reads numbers and ranges, never invents a point value, rejects junk', () => {
    expect(parseDisparityRange(1.78)).toEqual({ min: 1.78, max: 1.78 });
    expect(parseDisparityRange('0.91-0.96')).toEqual({ min: 0.91, max: 0.96 });
    expect(parseDisparityRange('0.96\u20130.91')).toEqual({ min: 0.91, max: 0.96 });
    expect(parseDisparityRange('0.93')).toEqual({ min: 0.93, max: 0.93 });
    for (const bad of [null, undefined, '', 'n/a', NaN]) expect(parseDisparityRange(bad as never)).toBeNull();
  });
});
