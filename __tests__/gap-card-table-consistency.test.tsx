/**
 * E-010 guard: the headline gap cards and the table row for the SAME indicator must show the SAME ratio.
 * Root cause of the original defect (ZIP 68104 bachelor's degree: card "0.35x Large gap" vs table "2.85x"): the card printed the raw
 * race/reference value ratio while the tier and the table used the direction-adjusted ratio (reference/race on higher-is-better ids).
 * Both must come from the directional ratio (lib/equity-gap.ts computeDirectionalEquityGap).
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
import ResultsClient from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();
beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const file = path.join(ROOT, String(url).split('?')[0]);
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

const num = (s: string | null | undefined) => { const m = /([\d.,]+)\s*[x×]/.exec(s ?? ''); return m ? parseFloat(m[1].replace(/,/g, '')) : null; };

describe.each([{ name: 'ZIP 68104', geo: '68104', geoType: 'zcta' }, { name: 'Douglas County', geo: '31055', geoType: 'county' }])('gap cards agree with the table: $name', ({ geo, geoType }) => {
  test('every card ratio equals the table ratio of the same indicator row', async () => {
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<ResultsClient geo={geo} geoType={geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />); });
    const deadline = Date.now() + 170_000;
    while (!container.querySelector('#results-headline') && Date.now() < deadline) await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    const cards = Array.from(container.querySelectorAll('section ol li')).slice(0, 12);
    const table = container.querySelector('table');
    expect(cards.length).toBeGreaterThan(0);
    const heads = Array.from(table!.querySelectorAll('thead th')).map((th) => th.textContent ?? '');
    const rrCol = heads.findIndex((h) => /rate ratio|ratio|gap/i.test(h));
    const rows = Array.from(table!.querySelectorAll('tbody tr'));
    let checked = 0; const mismatches: string[] = [];
    for (const li of cards) {
      const title = (li.querySelector('div,span,p')?.textContent ?? '').trim();
      // the badge element itself ("2.85× Large gap"), not the whole card text, whose neighbouring figures can run into the number
      const badge = Array.from(li.querySelectorAll('*')).find((el) => /^\s*\d+(?:\.\d+)?\s*[×x]\s*(Large gap|Moderate gap|Small gap|Better than avg|At parity|Parity)/i.test(el.textContent ?? '') && el.children.length === 0);
      const cardRatio = badge ? num(badge.textContent) : null;
      // an indicator name can be the prefix of its siblings ("Myeloma ... 5-year pooled" and "... 5-year pooled, male"): take the row whose name
      // is exactly the card title (the next character after it is not the ", male" style qualifier), not the first row that starts with it
      const named = rows.filter((r) => (r.querySelector('td,th')?.textContent ?? '').trim().startsWith(title));
      const row = named.find((r) => !/^\s*,/.test((r.querySelector('td,th')?.textContent ?? '').trim().slice(title.length))) ?? named[0];
      if (cardRatio == null || !row || rrCol < 0) continue;
      const tableRatio = num((row.querySelectorAll('td,th')[rrCol]?.textContent ?? '') + 'x');
      if (tableRatio == null) continue;
      checked++;
      if (Math.abs(cardRatio - tableRatio) > 0.011) mismatches.push(`${title}: card ${cardRatio} vs table ${tableRatio}`);
    }
    act(() => root.unmount()); container.remove();
    expect(mismatches).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  }, 400_000);
});
