import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import shared from '../lib/data-standard-constants.json';
import {
  isSuppressedRow, publishedValue, safeRateRatio, raceBasisCaption, canonicalDomain, registryDomain, domainLabel,
  CANONICAL_DOMAINS, indicatorCount, indicatorsWithData, canonicalUnit,
} from '../lib/data-guards';
import { encodeShard, decodeShard } from '../lib/geo-shard';
import { createRegistry, RACE_BASIS_CAPTION } from '../lib/indicator-registry';
import RaceBasisNote from '../components/race-basis-note';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REASONS = ['high_moe', 'low_n', 'top_coded', 'bottom_coded', 'zero_population', 'invalid_negative', 'api_no_estimate'];

describe('suppressed rows never publish their raw value', () => {
  test.each(REASONS)('suppressed:true with reason %s -> null, even though the raw value is kept', (reason) => {
    const row = { value: 41.5, suppressed: true, suppression_reason: reason };
    expect(isSuppressedRow(row)).toBe(true);
    expect(publishedValue(row)).toBeNull();
  });
  test('an F97-style row (raw 0 kept, suppressed, high_moe) is null', () => {
    expect(publishedValue({ value: 0, suppressed: true, suppression_reason: 'high_moe', moe: 16.98 }, 'percent_0_100')).toBeNull();
  });
  test('1 / "true" flags and marker strings are suppression too', () => {
    expect(isSuppressedRow({ value: 5, suppressed: 1 })).toBe(true);
    expect(isSuppressedRow({ value: 5, suppressed: 'true' })).toBe(true);
    expect(isSuppressedRow({ value: '*' })).toBe(true);
    expect(isSuppressedRow(null)).toBe(true);
  });
  test('an ordinary row publishes its value (numeric strings parsed); 0 with a small margin is real', () => {
    expect(publishedValue({ value: 12.5 })).toBe(12.5);
    expect(publishedValue({ value: '7.25', suppressed: false })).toBe(7.25);
    expect(publishedValue({ value: 0, moe: 4.93, unit: 'percent_0_100' })).toBe(0);
    expect(publishedValue({ value: 0 })).toBe(0);
  });
  test('0% with a margin above the shared limit, and CV > 0.40, are not published', () => {
    expect(publishedValue({ value: 0, moe: shared.ZERO_PCT_MAX_MOE_PTS + 0.01, unit: 'percent_0_100' })).toBeNull();
    expect(publishedValue({ value: 0, moe: shared.ZERO_PCT_MAX_MOE_PTS, unit: 'percent_0_100' })).toBe(0);
    expect(publishedValue({ value: 0, moe: 0.1, unit: 'proportion' })).toBeNull();
    expect(publishedValue({ value: 31.8, moe: 22.6 })).toBeNull();
    expect(publishedValue({ value: 31.8, moe: 5 })).toBe(31.8);
  });
  test('missing, null and non-numeric values are null', () => {
    expect(publishedValue({})).toBeNull();
    expect(publishedValue({ value: null })).toBeNull();
    expect(publishedValue({ value: 'abc' })).toBeNull();
    expect(publishedValue(undefined)).toBeNull();
  });
});

describe('safeRateRatio is null whenever a ratio would be wrong', () => {
  const g = (value: number | null, extra = {}) => ({ value, unit: 'percent_0_100', ...extra });
  test('a normal pair gives the direction-aware ratio', () => {
    expect(safeRateRatio(g(30), g(10), { direction: 'lower_better' })).toBeCloseTo(3);
    expect(safeRateRatio(g(5), g(10), { direction: 'higher_better' })).toBeCloseTo(2);
  });
  test.each(['lower_better', 'higher_better', 'neutral'] as const)('zero reference -> null (%s)', (direction) => {
    expect(safeRateRatio(g(6), g(0), { direction })).toBeNull();
  });
  test('suppressed or null group or reference -> null, even with raw values kept', () => {
    expect(safeRateRatio(g(30, { suppressed: true }), g(10))).toBeNull();
    expect(safeRateRatio(g(30), g(10, { suppressed: true, suppression_reason: 'high_moe' }))).toBeNull();
    expect(safeRateRatio(g(null), g(10))).toBeNull();
    expect(safeRateRatio(g(30), g(null))).toBeNull();
    expect(safeRateRatio(g(30), undefined)).toBeNull();
  });
  test('a suppressed F97-style zero group (higher_better) is not "infinitely" disadvantaged', () => {
    expect(safeRateRatio(g(0, { suppressed: true, suppression_reason: 'high_moe' }), g(10), { direction: 'higher_better' })).toBeNull();
    // an unsuppressed real 0 on a higher_better indicator is Infinity upstream; the guard says null unless asked
    expect(safeRateRatio(g(0), g(10), { direction: 'higher_better' })).toBeNull();
    expect(safeRateRatio(g(0), g(10), { direction: 'higher_better', allowInfinity: true })).toBe(Infinity);
  });
  test('different units, a registry that says not comparable, and differing race bases -> null', () => {
    expect(safeRateRatio({ value: 30, unit: 'usd' }, { value: 10, unit: 'percent_0_100' })).toBeNull();
    expect(safeRateRatio(g(30), g(10), { meta: { comparableAcrossRaces: false } })).toBeNull();
    expect(safeRateRatio(g(30), g(10), { meta: { comparableAcrossRaces: true, hidden: true } })).toBeNull();
    expect(safeRateRatio(g(30), g(10), { meta: { comparableAcrossRaces: true } })).toBeCloseTo(3);
    expect(safeRateRatio(g(30), g(10), { basesDiffer: true })).toBeNull();
  });
  test('an unreliable zero (wide margin) group or reference is null', () => {
    expect(safeRateRatio(g(6), g(0, { moe: 16.98 }))).toBeNull();
    expect(safeRateRatio(g(0, { moe: 16.98 }), g(10), { direction: 'lower_better' })).toBeNull();
  });
});

describe('race basis captions', () => {
  const registry = createRegistry({
    schemaVersion: 1,
    indicators: {
      a: { label: 'A', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'neutral', comparableAcrossRaces: true, race_basis: 'acs_iteration' },
      b: { label: 'B', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'neutral', comparableAcrossRaces: true, race_basis: 'acs_iteration' },
      c: { label: 'C', domain: 'health', unit: 'rate_per_100k', decimals: 1, kind: 'rate', direction: 'neutral', comparableAcrossRaces: true, race_basis: 'nonhispanic_all' },
      d: { label: 'D', domain: 'health', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, race_basis: 'not_applicable' },
    },
  });
  test('one caption per distinct basis, most frequent first, with counts', () => {
    const out = raceBasisCaption(['a', 'b', 'c', 'a'], registry);
    expect(out.map(o => [o.code, o.count])).toEqual([['acs_iteration', 2], ['nonhispanic_all', 1]]);
    expect(out[0].caption).toBe(RACE_BASIS_CAPTION.acs_iteration);
  });
  test('not_applicable adds nothing; an unknown id is unverified', () => {
    expect(raceBasisCaption(['d'], registry)).toEqual([]);
    expect(raceBasisCaption(['nope'], registry).map(o => o.code)).toEqual(['unverified']);
  });
  test('<RaceBasisNote> prints each caption, and nothing when no id has a race breakdown', async () => {
    const c1 = document.createElement('div'); document.body.appendChild(c1);
    const r1 = createRoot(c1);
    await act(async () => { r1.render(<RaceBasisNote ids={['a', 'c']} registry={registry} />); });
    expect(c1.textContent).toContain(RACE_BASIS_CAPTION.acs_iteration);
    expect(c1.textContent).toContain(RACE_BASIS_CAPTION.nonhispanic_all);
    act(() => r1.unmount()); c1.remove();
    const c2 = document.createElement('div'); document.body.appendChild(c2);
    const r2 = createRoot(c2);
    await act(async () => { r2.render(<RaceBasisNote ids={['d']} registry={registry} />); });
    expect(c2.innerHTML).toBe('');
    act(() => r2.unmount()); c2.remove();
  });
});

describe('domains and counts', () => {
  test('the canonical list is the 14 slugs of domains_meta.json', () => {
    expect(CANONICAL_DOMAINS).toHaveLength(14);
    expect(CANONICAL_DOMAINS).toEqual(expect.arrayContaining(['economics', 'health', 'criminal_justice', 'education', 'housing', 'demographics', 'workforce_development', 'infrastructure', 'civic', 'child_family_welfare', 'social_justice', 'social_services', 'health_insurance', 'environmental_health']));
  });
  test('workforce and workforce_development are one domain; old spellings resolve', () => {
    expect(canonicalDomain('workforce')).toBe('workforce_development');
    expect(canonicalDomain('workforce_development')).toBe('workforce_development');
    expect(canonicalDomain('justice')).toBe('criminal_justice');
    expect(canonicalDomain('civic_engagement')).toBe('civic');
    expect(canonicalDomain('housing_infrastructure')).toBe('housing');
    expect(canonicalDomain('Economics ')).toBe('economics');
  });
  test('labels never show a raw slug', () => {
    expect(domainLabel('workforce')).toBe(domainLabel('workforce_development'));
    expect(domainLabel('criminal_justice')).toBe('Criminal Justice');
    expect(domainLabel('housing_infrastructure')).toBe('Housing & Infrastructure');
    expect(domainLabel('some_new_thing')).toBe('Some New Thing');
    expect(domainLabel(undefined)).toBe('Other');
    for (const d of CANONICAL_DOMAINS) expect(domainLabel(d)).not.toMatch(/_/);
  });
  const reg = createRegistry({
    schemaVersion: 1,
    indicators: {
      keep: { label: 'K', domain: 'workforce', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'neutral', comparableAcrossRaces: true },
      old: { label: 'O', domain: 'economics', unit: 'usd', decimals: 0, kind: 'amount', direction: 'neutral', comparableAcrossRaces: true, supersededBy: 'keep' },
      denom: { label: 'D', domain: 'economics', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, hidden: true },
      other: { label: 'X', domain: 'health', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false },
    },
  });
  test('registryDomain returns the canonical domain, null for an unknown id', () => {
    expect(registryDomain(reg, 'keep')).toBe('workforce_development');
    expect(registryDomain(reg, 'nope')).toBeNull();
  });
  test('indicatorCount excludes superseded and hidden ids', () => {
    expect(indicatorCount(reg)).toBe(2);
  });
  test('indicatorsWithData counts distinct ids with a published value, skipping suppressed cells and superseded ids', () => {
    const rows = [
      { indicator_id: 'keep', value: 5 }, { indicator_id: 'keep', value: 6 },
      { indicator_id: 'other', value: 9, suppressed: true }, { indicator_id: 'other', value: null },
      { indicator_id: 'old', value: 3 },
      { indicator_id: 'unregistered', value: 1 },
    ];
    expect(indicatorsWithData(rows, reg)).toBe(2); // keep + unregistered
    expect(indicatorsWithData(rows)).toBe(3); // without a registry, 'old' counts too
  });
});

describe('unit spellings are normalised in one place', () => {
  test.each([
    ['percent', 'percent_0_100'], ['%', 'percent_0_100'], ['pct', 'percent_0_100'], ['percent_0_100', 'percent_0_100'], ['Percent ', 'percent_0_100'],
    ['proportion', 'proportion'], ['share_0_1', 'proportion'],
    ['per_100k', 'rate_per_100k'], ['per100k', 'rate_per_100k'], ['rate_per_100k', 'rate_per_100k'], ['per 100,000', 'rate_per_100k'],
    ['usd', 'usd'], ['dollars', 'usd'], ['count', 'count'], ['persons', 'count'],
    ['percent_change', 'percent_change'], ['usd_per_hour', 'usd_per_hour'],
  ])('%s -> %s', (raw, want) => { expect(canonicalUnit(raw)).toBe(want); });
  test('empty is undefined', () => { expect(canonicalUnit('')).toBeUndefined(); expect(canonicalUnit(null)).toBeUndefined(); });

  // rows exactly as /results, grant builder and the others receive them: encoded into a shard, then decoded
  const shardRows = (unit: string, vals: Record<string, number>, extra: Record<string, unknown> = {}) => {
    const shard = encodeShard({ level: 'zcta', id: '68801', gid: '68801' }, Object.entries(vals).map(([race, value]) => ({
      indicator_id: 'acs5_b17001_poverty_pct', indicator: 'Poverty rate', domain: 'economics', unit, race_group: race, value, year: 2023,
      geography_id: '68801', geography_level: 'zcta', ...extra,
    })) as never);
    return Object.fromEntries(decodeShard(shard).map(r => [r.race_group, r]));
  };
  test("shard 'percent' on both sides is comparable (it was 'mixed' before)", () => {
    const r = shardRows('percent', { black: 30, white: 10 });
    expect(r.black.unit).toBe('percent');
    expect(safeRateRatio(r.black as never, r.white as never, { direction: 'lower_better' })).toBeCloseTo(3);
  });
  test("shard 'percent' against registry 'percent_0_100' is the same unit", () => {
    const r = shardRows('percent', { black: 30, white: 10 });
    expect(safeRateRatio(r.black as never, { ...r.white, unit: 'percent_0_100' } as never, { direction: 'lower_better' })).toBeCloseTo(3);
    expect(safeRateRatio(r.black as never, r.white as never, { direction: 'lower_better', unit: 'percent_0_100' })).toBeCloseTo(3);
  });
  test('percent against count, and usd against a rate, stay mixed -> null', () => {
    const p = shardRows('percent', { black: 30 });
    const c = shardRows('count', { white: 10 });
    expect(safeRateRatio(p.black as never, c.white as never)).toBeNull();
    const d = shardRows('usd', { black: 40000 });
    const k = shardRows('per_100k', { white: 900 });
    expect(safeRateRatio(d.black as never, k.white as never)).toBeNull();
  });
  test('per_100k, per100k and rate_per_100k are one unit', () => {
    const a = shardRows('per_100k', { black: 900 });
    const b = shardRows('per100k', { white: 300 });
    const c = shardRows('rate_per_100k', { white: 300 });
    expect(safeRateRatio(a.black as never, b.white as never)).toBeCloseTo(3);
    expect(safeRateRatio(a.black as never, c.white as never)).toBeCloseTo(3);
  });
  test("the wide-margin zero rule recognises a shard 'percent' unit too", () => {
    const r = shardRows('percent', { black: 0 }, { moe: 16.98 });
    expect(publishedValue(r.black as never)).toBeNull();
    const ok = shardRows('percent', { black: 0 }, { moe: 4.9 });
    expect(publishedValue(ok.black as never)).toBe(0);
  });
});
