/**
 * Direction carry-through (register: stat-datawriter-11, topic-vital-births-6): the hand-written direction map (lib/indicator-directions.ts,
 * which wins at run time and feeds the registry build) and public/data/indicator_registry.json must agree for every id they share, and the
 * generated map must equal the registry. Reviewed exceptions are listed here with a reason.
 */
import fs from 'fs';
import path from 'path';
import { INDICATOR_DIRECTION_MAP, getIndicatorDirection } from '@/lib/indicator-directions';
import { GENERATED_DIRECTIONS } from '@/lib/indicator-directions.generated';

const registry = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators as Record<string, { direction: string }>;
/** hand-map ids whose registry direction intentionally differs (none expected: each must carry a reason) */
const REVIEWED: Record<string, string> = {
  // registry-overrides.json rule D05 labels this id "lack of coverage: higher is worse", but its values are the share WITH coverage (White NE 90.5);
  // the run-time direction (hand map) is right, the id is superseded by brfss_q.hcvu651 (higher_better). Reported to stat-datawriter 2026-12-24.
};

describe('indicator directions: hand map, registry and generated map agree', () => {
  test('every id in both has the same direction (or a reviewed reason)', () => {
    const diffs = Object.entries(INDICATOR_DIRECTION_MAP).filter(([id, d]) => registry[id] && registry[id].direction !== d && !REVIEWED[id]).map(([id, d]) => `${id}: hand ${d} vs registry ${registry[id].direction}`);
    expect(diffs).toEqual([]);
  });
  test('the generated map equals the registry (directional ids only)', () => {
    const want = Object.fromEntries(Object.entries(registry).filter(([, v]) => v.direction === 'higher_better' || v.direction === 'lower_better').map(([k, v]) => [k, v.direction]));
    expect(GENERATED_DIRECTIONS).toEqual(want);
  });
  test('getIndicatorDirection returns the registry direction for every registered id without a hand entry', () => {
    const bad = Object.entries(registry).filter(([id, v]) => !(id in INDICATOR_DIRECTION_MAP) && getIndicatorDirection(id) !== v.direction).map(([id, v]) => `${id}: ${getIndicatorDirection(id)} vs ${v.direction}`);
    expect(bad.slice(0, 20)).toEqual([]);
  });
});
