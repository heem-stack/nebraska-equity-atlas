/**
 * R-2 item 11: rank-eligibility per label. An indicator published under several measures where some share a label and others do not
 * (nea_housing_psh_occupancy: 6 of 49 measures read alike): the ones that share a label cannot be told apart on screen and stay out of the ranked list;
 * the ones with a label of their own are ranked. Before, one shared pair blocked every measure of the indicator.
 */
import { measureLabelCollisions, type ShardRowLike } from '../lib/grant-builder-gaps';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import fs from 'fs';
import path from 'path';

const base = { domain: 'housing', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'neutral', comparableAcrossRaces: true, measureType: 'share' } as const;
const doc = {
  schemaVersion: 1,
  indicators: {
    zz_mixed: { ...base, label: 'Subsidized units', measures: { k01: { label: 'Households in public housing' }, k02: { label: 'Households in public housing' }, k03: { label: 'Households with a voucher' } } },
    zz_all_alike: { ...base, label: 'Same name', measures: { k01: { label: 'Alike' }, k02: { label: 'Alike' } } },
    zz_all_different: { ...base, label: 'Different names', measures: { k01: { label: 'One' }, k02: { label: 'Two' } } },
    zz_single: { ...base, label: 'A single measure' },
  },
} as unknown as IndicatorRegistry;
const registry = createRegistry(doc);
const row = (id: string, measure?: string): ShardRowLike => ({ indicator_id: id, race_group: 'black', value: 1, year: 2022, measure });

describe('measureLabelCollisions', () => {
  it('blocks only the measures that share a label with another measure of the same indicator', () => {
    const blocked = measureLabelCollisions([row('zz_mixed', 'k01'), row('zz_mixed', 'k02'), row('zz_mixed', 'k03')], registry);
    expect([...blocked].sort()).toEqual(['zz_mixed\u0000k01', 'zz_mixed\u0000k02']);
  });
  it('still blocks every measure when all labels are alike, and none when all differ or there is one', () => {
    const blocked = measureLabelCollisions([row('zz_all_alike', 'k01'), row('zz_all_alike', 'k02'), row('zz_all_different', 'k01'), row('zz_all_different', 'k02'), row('zz_single')], registry);
    expect([...blocked].sort()).toEqual(['zz_all_alike\u0000k01', 'zz_all_alike\u0000k02']);
  });
  it('decides over every row, published or not (a suppressed row of a measure still counts)', () => {
    const blocked = measureLabelCollisions([{ ...row('zz_mixed', 'k01'), value: null, suppressed: true }, row('zz_mixed', 'k02'), row('zz_mixed', 'k03')], registry);
    expect(blocked.has('zz_mixed\u0000k01')).toBe(true);
    expect(blocked.has('zz_mixed\u0000k03')).toBe(false);
  });
  it('real registry: nea_housing_psh_occupancy ranks the measures that have a label of their own and blocks only the alike ones', () => {
    const real = createRegistry(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')) as IndicatorRegistry);
    const id = 'nea_housing_psh_occupancy';
    const measures = Object.keys((real.get(id)?.measures ?? {}) as Record<string, unknown>).filter((m) => real.get(id, m)?.comparableAcrossRaces === true);
    const counts = new Map<string, number>();
    for (const m of measures) counts.set(real.label(id, m), (counts.get(real.label(id, m)) ?? 0) + 1);
    const alike = measures.filter((m) => (counts.get(real.label(id, m)) ?? 0) > 1);
    const blocked = measureLabelCollisions(measures.map((m) => row(id, m)), real);
    expect(alike.length).toBeGreaterThan(0);
    expect(alike.length).toBeLessThan(measures.length);
    expect([...blocked].sort()).toEqual(alike.map((m) => `${id}\u0000${m}`).sort());
  });
});
