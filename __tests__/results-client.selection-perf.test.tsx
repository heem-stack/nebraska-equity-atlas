/**
 * Pins the /results selection-latency fix.
 *
 * Root cause (measured, see the perf-results report): every click on a race chip in "Compare more groups" re-ran pivotRows() over
 * every row of the place (about 430 ms in production for Omaha, over 1 s for Douglas County), although the pivot's inputs had not
 * changed. `activeRaces` was rebuilt on every change of visibleRaces / compareRace and, with no ?races= in the address, came out as a
 * NEW array holding the same canonical groups, so rowsForPivot and then pivotedAll (and everything keyed on them) recomputed.
 *
 * pivotRows is an internal function of results-client.tsx, so it is counted through the one library call it makes once per
 * pivoted indicator row (computeIndexOfDisparity, called nowhere else on the page): when the pivot does not re-run, the count does not move.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/equity-gap', () => {
  const actual = jest.requireActual('@/lib/equity-gap');
  return { __esModule: true, ...actual, computeIndexOfDisparity: jest.fn(actual.computeIndexOfDisparity) };
});

import ResultsClient from '@/components/results-client';
import { computeIndexOfDisparity } from '@/lib/equity-gap';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();
const pivotWork = computeIndexOfDisparity as unknown as jest.Mock;

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const file = path.join(ROOT, String(url).split('?')[0]);
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

async function renderLoaded(races: string[]): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo="Omaha" geoType="city" geos={undefined} races={races} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 170_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) {
    await act(async () => { await new Promise(r => setTimeout(r, 500)); });
  }
  // let the late effects (registry, availability, hp2030) settle before counting
  await act(async () => { await new Promise(r => setTimeout(r, 1500)); });
  return { container, root };
}

const chips = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')).filter(b => b.style.minHeight === '44px' && b.style.border.includes('2px'));

async function toggleFirstOffChip(c: HTMLElement): Promise<string> {
  const chip = chips(c).find(b => b.getAttribute('aria-pressed') === 'false' && !(b.textContent ?? '').startsWith('NE State'));
  expect(chip).toBeDefined();
  const label = (chip!.textContent ?? '').trim();
  await act(async () => { chip!.click(); });
  await act(async () => { await new Promise(r => setTimeout(r, 300)); });
  return label;
}

describe('race chips: selection does not redo the pivot', () => {
  jest.setTimeout(240_000);

  test('no ?races= : turning chips on and off never re-runs the pivot, and the table still follows the chips', async () => {
    const { container, root } = await renderLoaded([]);
    try {
      expect(pivotWork.mock.calls.length).toBeGreaterThan(0); // the pivot ran for the initial load
      const columnsBefore = container.querySelectorAll('table thead th').length;
      const pressedBefore = chips(container).filter(b => b.getAttribute('aria-pressed') === 'true').length;

      for (let i = 0; i < 3; i++) {
        const callsBefore = pivotWork.mock.calls.length;
        const label = await toggleFirstOffChip(container);
        const callsAfter = pivotWork.mock.calls.length;
        expect({ chip: label, pivotCallsAddedByThisClick: callsAfter - callsBefore }).toEqual({ chip: label, pivotCallsAddedByThisClick: 0 });
      }

      // the interaction really took effect: three more groups are lit and the table gained their columns
      const pressedAfter = chips(container).filter(b => b.getAttribute('aria-pressed') === 'true').length;
      expect(pressedAfter).toBe(pressedBefore + 3);
      expect(container.querySelectorAll('table thead th').length).toBeGreaterThan(columnsBefore);
    } finally {
      act(() => root.unmount()); container.remove();
    }
  });

  test('with ?races= : a chip that adds a group to the pivot still re-runs it (the memo is by content, not frozen)', async () => {
    const { container, root } = await renderLoaded(['black', 'asian']);
    try {
      const callsBefore = pivotWork.mock.calls.length;
      await toggleFirstOffChip(container);
      expect(pivotWork.mock.calls.length).toBeGreaterThan(callsBefore);
    } finally {
      act(() => root.unmount()); container.remove();
    }
  });
});
