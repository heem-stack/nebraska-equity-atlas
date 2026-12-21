/**
 * Live re-test N4: the Environmental Health rows on /results said "Showing: Tot Envpoll Risk" and "Showing: Sr Tc" -- the
 * source's field codes, title-cased. R1: labels are readable in full. Every measure code in the environmental health
 * source file must come out as words a reader understands.
 */
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));

import { humanizeMeasure } from '@/components/results-client';

const FILE = path.join(__dirname, '..', 'public', 'data', 'geo_indicators_environmental_health.json');
const MEASURES = Array.from(new Set((JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, '')) as { measure?: string }[]).map((r) => r.measure).filter(Boolean))) as string[];

describe('N4: environmental health measure labels are readable', () => {
  test('the two reported codes', () => {
    expect(humanizeMeasure('tot_envpoll_risk')).toBe('Overall pollution risk');
    expect(humanizeMeasure('sr_tc')).toBe('Tree canopy cover for seniors');
  });

  test('every measure code in the source file reads as words: no underscores, no bare field abbreviations', () => {
    expect(MEASURES.length).toBeGreaterThan(20);
    const bad = MEASURES.map((m) => [m, humanizeMeasure(m)]).filter(([, l]) => /_/.test(l) || /\b(tc|envpoll|builtyr|cat\d|uhi|ur20|num|tot)\b/i.test(l));
    expect(bad).toEqual([]);
  });

  test('two different measures never share one label', () => {
    const byLabel = new Map<string, string[]>();
    for (const m of MEASURES) byLabel.set(humanizeMeasure(m), [...(byLabel.get(humanizeMeasure(m)) ?? []), m]);
    const dupes = [...byLabel.entries()].filter(([, ms]) => ms.length > 1);
    expect(dupes).toEqual([]);
  });
});
