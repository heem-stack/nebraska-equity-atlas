/**
 * reliability.test.ts -- fixtures for every rule of lib/reliability.ts (topic-reliability, 2026-12-23).
 * Numeric reference values for the interval functions come from R 4.6.1 (qbeta / qgamma / Wilson formula); the ACS
 * formulas are the worked examples of the ACS Handbook, chapter 8 (never-married females, Virginia, 2015).
 */
import {
  classifyReliability, clopperPearson, wilsonInterval, poissonExact, seFromMoe,
  aggregateEstimates, shareMoe, ratioMoe, classifyDifference, classifyRatio, poolCounts, poolRatesFromEvents,
  chooseFallback, worstStatus, usagePolicy, inferSourceFamily, thinDataMessage, normalizePrecisionBasis,
  type ReliabilityInput,
} from '@/lib/reliability';

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('interval functions (against R)', () => {
  test('Clopper-Pearson', () => {
    const c = clopperPearson(5, 100); near(c[0], 0.0164318791821); near(c[1], 0.112834911105);
    const z = clopperPearson(0, 100); expect(z[0]).toBe(0); near(z[1], 0.0362166926452);
    const f = clopperPearson(100, 100); near(f[0], 0.963783307355); expect(f[1]).toBe(1);
    const k = clopperPearson(12.5, 40); near(k[0], 0.175619805742); near(k[1], 0.478360673488);
    const b = clopperPearson(45, 1000); near(b[0], 0.0330096254311); near(b[1], 0.0597528326934);
  });
  test('Poisson exact (gamma method)', () => {
    const p0 = poissonExact(0); expect(p0[0]).toBe(0); near(p0[1], 3.68887945411);
    const p5 = poissonExact(5); near(p5[0], 1.62348639012); near(p5[1], 11.6683320793);
    const p20 = poissonExact(20); near(p20[0], 12.2165195854); near(p20[1], 30.8883779027);
    const pb = poissonExact(2000); near(pb[0], 1913.29870963, 1e-5); near(pb[1], 2089.61743945, 1e-5);
    const pm = poissonExact(1e6); near(pm[0], 998040.98334, 1e-2); near(pm[1], 1001961.91195, 1e-2);
  });
  test('Wilson: stays inside [0,1] at 0 and 1, matches R', () => {
    const a = wilsonInterval(0.05, 100); near(a[0], 0.0215436791544); near(a[1], 0.111750469232);
    const z = wilsonInterval(0, 50); expect(z[0]).toBe(0); near(z[1], 0.0713475991334);
    const h = wilsonInterval(0.5, 400); near(h[0], 0.45123450417); near(h[1], 0.54876549583);
    const o = wilsonInterval(1, 50); expect(o[1]).toBe(1); near(o[0], 1 - 0.0713475991334);
  });
  test('the normal approximation would leave [0,1]; ours never does', () => {
    const [lo, hi] = wilsonInterval(0.01, 30);
    expect(lo).toBeGreaterThanOrEqual(0); expect(hi).toBeLessThanOrEqual(1);
  });
});

describe('ACS handbook formulas (chapter 8)', () => {
  test('SE = MOE / 1.645', () => { near(seFromMoe(1036)!, 629.8, 0.1); expect(seFromMoe(null)).toBeNull(); expect(seFromMoe(-1)).toBeNull(); });
  test('aggregated count MOE is the root of the summed squares (Subgroup 1 = 1,036)', () => {
    const r = aggregateEstimates([{ value: 1, moe: 743 }, { value: 1, moe: 722 }]);
    near(r.moe, 1036, 1); expect(r.value).toBe(2);
  });
  test('zero estimates: only the largest zero-MOE enters the sum', () => {
    const r = aggregateEstimates([{ value: 100, moe: 30 }, { value: 0, moe: 11 }, { value: 0, moe: 12 }, { value: 0, moe: 9 }]);
    near(r.moe, Math.sqrt(30 * 30 + 12 * 12), 1e-9);
  });
  test('MOE of a proportion (example: 203,119 / 630,498 = 32.2%, MOE 0.8 points)', () => {
    const p = 203119 / 630498; const m = shareMoe(203119, 5070, 630498, 831);
    near(p, 0.322, 0.0005); near(m * 100, 0.8, 0.05);
  });
  test('proportion MOE falls back to the ratio formula when the radicand is negative', () => {
    // numerator 5 of 10, tiny denominator MOE huge relative: radicand 5^2 - 0.25*40^2 < 0
    const m = shareMoe(5, 5, 10, 40);
    expect(m).toBeGreaterThan(0); expect(Number.isFinite(m)).toBe(true);
    near(m, ratioMoe(5, 5, 10, 40), 1e-12);
  });
});

describe('classifyReliability: ACS-style estimates with a margin of error', () => {
  const acs = (o: Partial<ReliabilityInput>): ReliabilityInput => ({ value: 100, unit: 'count', source_family: 'acs', ...o });
  test('CV < 15% reliable', () => { const r = classifyReliability(acs({ moe: 16.45 })); expect(r.status).toBe('reliable'); near(r.cv!, 0.1); });
  test('CV exactly 15% is use_with_caution (15-30)', () => { expect(classifyReliability(acs({ moe: 24.675 })).status).toBe('use_with_caution'); });
  test('CV between 30% and 40% unreliable', () => { expect(classifyReliability(acs({ moe: 57.575 })).status).toBe('unreliable'); });
  test('CV above 40% is suppressed (data standard section 6)', () => {
    const r = classifyReliability(acs({ moe: 82.25 })); expect(r.status).toBe('suppressed'); expect(r.reason).toMatch(/40%/);
  });
  test('ci95 uses 1.96 x SE for a count', () => {
    const r = classifyReliability(acs({ moe: 16.45 })); near(r.ci95![0], 100 - 1.959964 * 10, 1e-3); near(r.ci95![1], 100 + 1.959964 * 10, 1e-3);
  });
  test('negative signed dollar estimates use |value|', () => {
    expect(classifyReliability(acs({ value: -100, moe: 16.45, unit: 'usd' })).status).toBe('reliable');
  });
  test('zero count with an MOE: CV undefined, never plain reliable', () => {
    const r = classifyReliability(acs({ value: 0, moe: 11 })); expect(r.cv).toBeNull(); expect(r.status).toBe('use_with_caution');
  });
  test('an explicit SE beats an MOE', () => { expect(classifyReliability(acs({ se: 35, moe: 1 })).status).toBe('unreliable'); });
  test('moe_level 0.95 changes the SE divisor', () => { near(classifyReliability(acs({ moe: 19.6, moe_level: 0.95 })).se!, 10, 0.01); });
});

describe('classifyReliability: proportions', () => {
  const pct = (o: Partial<ReliabilityInput>): ReliabilityInput => ({ value: 10, unit: 'percent_0_100', source_family: 'acs', ...o });
  test('percent with MOE in points: CV 20% is caution, effective n derived', () => {
    const r = classifyReliability(pct({ moe: 3.29 })); expect(r.status).toBe('use_with_caution'); near(r.effective_n!, 225, 0.5);
  });
  test('ci95 is a Wilson interval on the percent scale, inside 0-100', () => {
    const r = classifyReliability(pct({ value: 1, moe: 1.2 })); expect(r.ci95![0]).toBeGreaterThanOrEqual(0); expect(r.ci95![1]).toBeLessThanOrEqual(100);
  });
  test('denominator below 100 is suppressed (project minimum)', () => {
    const r = classifyReliability(pct({ value: 40, n_numerator: 32, n_denominator: 80, source_family: 'generic' }));
    expect(r.status).toBe('suppressed'); expect(r.reason).toMatch(/100/);
  });
  test('NCHS 2017: a sample size under 30 is always suppressed', () => {
    expect(classifyReliability(pct({ value: 40, n_numerator: 10, n_denominator: 25, source_family: 'nchs' })).status).toBe('suppressed');
  });
  test('NCHS 2017: relative CI width above 130% is unreliable (10 of 200 = 5%, width 0.0658)', () => {
    const r = classifyReliability(pct({ value: 5, n_numerator: 10, n_denominator: 200, source_family: 'generic' }));
    expect(r.status).toBe('unreliable'); expect(r.reason).toMatch(/130%/);
  });
  test('3 of 150 (CV 57%) is suppressed by the 40% rule; 200 of 400 is reliable', () => {
    expect(classifyReliability(pct({ value: 2, n_numerator: 3, n_denominator: 150, source_family: 'generic' })).status).toBe('suppressed');
    expect(classifyReliability(pct({ value: 50, n_numerator: 200, n_denominator: 400, source_family: 'generic' })).status).toBe('reliable');
  });
  test('absolute CI width of 0.30 or more is unreliable even at 50%', () => {
    // n = 30, x = 15: Clopper-Pearson width = 0.3556
    expect(classifyReliability(pct({ value: 50, n_numerator: 15, n_denominator: 120, source_family: 'generic' })).status).not.toBe('suppressed');
    const r = classifyReliability({ value: 50, unit: 'percent_0_100', n_numerator: 15, n_denominator: 30, source_family: 'nchs' });
    expect(r.status === 'unreliable' || r.status === 'suppressed').toBe(true);
  });
  test('zero events are never plain reliable (flagged for review)', () => {
    const r = classifyReliability(pct({ value: 0, n_numerator: 0, n_denominator: 150, source_family: 'generic' }));
    expect(r.status).toBe('use_with_caution'); near(r.ci95![1], 2.42925971661, 1e-3);
  });
  test('exactly 100 percent from a small group is caution or worse, never reliable', () => {
    const r = classifyReliability(pct({ value: 100, n_numerator: 150, n_denominator: 150, source_family: 'generic' }));
    expect(['use_with_caution', 'unreliable', 'suppressed']).toContain(r.status);
  });
  test('zero percent with a wide MOE (F97: more than 9 points) is unreliable; a narrow one is caution', () => {
    expect(classifyReliability(pct({ value: 0, moe: 12 })).status).toBe('unreliable');
    expect(classifyReliability(pct({ value: 0, moe: 4 })).status).toBe('use_with_caution');
  });
  test('proportion unit (0-1) behaves like percent', () => {
    expect(classifyReliability({ value: 0.5, unit: 'proportion', n_numerator: 200, n_denominator: 400, source_family: 'generic' }).status).toBe('reliable');
  });
  test('BRFSS: sample under 50 suppressed', () => {
    expect(classifyReliability({ value: 20, unit: 'percent_0_100', n_denominator: 45, source_family: 'brfss' }).status).toBe('suppressed');
  });
});

describe('classifyReliability: rates from counts (NCHS, FBI)', () => {
  const rate = (o: Partial<ReliabilityInput>): ReliabilityInput => ({ value: 50, unit: 'rate_per_100k', source_family: 'nchs', n_numerator: 25, n_denominator: 50000, ...o });
  test('under 10 events: suppressed for NCHS/vital sources', () => { expect(classifyReliability(rate({ n_numerator: 5 })).status).toBe('suppressed'); });
  test('10-19 events: unreliable (NCHS legacy rule: under 20)', () => { expect(classifyReliability(rate({ n_numerator: 15 })).status).toBe('unreliable'); });
  test('under 20 events for FBI is unreliable (not hidden by the source)', () => {
    expect(classifyReliability(rate({ source_family: 'fbi', n_numerator: 5 })).status).toBe('unreliable');
    expect(classifyReliability(rate({ source_family: 'fbi', n_numerator: 15 })).status).toBe('unreliable');
  });
  test('20-44 events: CV 15-22% is use_with_caution; 100 events CV 10% reliable', () => {
    const c = classifyReliability(rate({ n_numerator: 25 })); expect(c.status).toBe('use_with_caution'); near(c.cv!, 0.2);
    const ok = classifyReliability(rate({ n_numerator: 100 })); expect(ok.status).toBe('reliable'); near(ok.cv!, 0.1);
  });
  test('Poisson ci95 on the rate scale', () => {
    const r = classifyReliability(rate({ value: 20, n_numerator: 20, n_denominator: 100000 }));
    near(r.ci95![0], 12.2165195854, 1e-3); near(r.ci95![1], 30.8883779027, 1e-3);
  });
  test('zero events with a large denominator: caution with the upper bound; with a tiny one suppressed', () => {
    const z = classifyReliability(rate({ value: 0, n_numerator: 0, n_denominator: 1000000 })); expect(z.status).toBe('use_with_caution');
    near(z.ci95![1], 3.68887945411 / 1000000 * 100000, 1e-6);
    expect(classifyReliability(rate({ value: 0, n_numerator: 0, n_denominator: 60 })).status).toBe('suppressed');
  });
  test('a rate with no counts and no error is unknown, not reliable', () => {
    expect(classifyReliability({ value: 50, unit: 'rate_per_100k', source_family: 'nchs' }).status).toBe('unknown');
  });
});

describe('classifyReliability: other states', () => {
  test('an EXACT zero population (decennial, administrative) is not_applicable, never 0 or a number', () => {
    expect(classifyReliability({ value: 0, unit: 'percent_0_100', group_population: 0, zero_is_exact: true }).status).toBe('not_applicable');
    expect(classifyReliability({ value: 12, unit: 'percent_0_100', n_denominator: 0, zero_is_exact: true }).status).toBe('not_applicable');
    expect(classifyReliability({ value: null, unit: 'percent_0_100', suppressed: true, suppression_reason: 'zero_population', zero_is_exact: true }).status).toBe('not_applicable');
  });
  test('an ACS zero is an estimate with a margin of error, never "no residents": a rate shown for it is unreliable', () => {
    // topic-race-counts: 153 of 424 ACS-zero places had 1-27 Black residents in the exact 2020 Census
    const r = classifyReliability({ value: 12, unit: 'percent_0_100', source_family: 'acs', group_population: 0 });
    expect(r.status).toBe('unreliable'); expect(r.reason_code).toBe('zero_estimated_population'); expect(r.reason).toMatch(/margin of error/);
    expect(classifyReliability({ value: 0, unit: 'percent_0_100', group_population: 0 }).status).toBe('unreliable');
    const sup = classifyReliability({ value: null, unit: 'percent_0_100', suppressed: true, suppression_reason: 'zero_population' });
    expect(sup.status).toBe('suppressed'); expect(sup.reason).toMatch(/estimate/);
  });
  test('a COUNT of 0 for a group with no residents is a true zero, not not_applicable; a rate or amount for an exact-zero group is', () => {
    expect(classifyReliability({ value: 0, unit: 'count', source_family: 'crdc', group_population: 0 }).status).toBe('reliable');
    expect(classifyReliability({ value: 40000, unit: 'usd', source_family: 'acs', moe: 1000, group_population: 0, zero_is_exact: true }).status).toBe('not_applicable');
    expect(classifyReliability({ value: 40000, unit: 'usd', source_family: 'acs', moe: 1000, group_population: 0 }).status).toBe('unreliable');
    expect(classifyReliability({ value: 4, unit: 'count', source_family: 'crdc', group_population: 0 }).caveats).toContain('count_in_zero_population_group');
  });
  test('an effective n below 30 DERIVED from a margin of error is unreliable (warning style); a real denominator below 30 is suppressed', () => {
    // 50% with MOE 20 points: se 12.16 pts, n_eff = 0.25 / 0.01478 = 16.9
    expect(classifyReliability({ value: 50, unit: 'percent_0_100', source_family: 'acs', moe: 20 }).status).toBe('unreliable');
  });
  test('suppressed flag passes the reason through', () => {
    const r = classifyReliability({ value: null, unit: 'percent_0_100', suppressed: true, suppression_reason: 'small_denominator' });
    expect(r.status).toBe('suppressed'); expect(r.reason).toMatch(/small_denominator|small denominator/);
  });
  test('a suppressed row with a stored value is still suppressed', () => {
    expect(classifyReliability({ value: 33, unit: 'percent_0_100', suppressed: true }).status).toBe('suppressed');
  });
  test('null value with no flag is unknown (no value)', () => { expect(classifyReliability({ value: null, unit: 'count' }).status).toBe('unknown'); });
  test('CDC PLACES / SAHIE / SAIPE are modeled and carry their interval', () => {
    const r = classifyReliability({ value: 12, unit: 'percent_0_100', source_family: 'places', moe: 3 });
    expect(r.status).toBe('modeled'); expect(r.reason).toMatch(/model/i); expect(r.ci95).not.toBeNull();
    expect(classifyReliability({ value: 9, unit: 'percent_0_100', source_family: 'sae', moe: 1 }).status).toBe('modeled');
  });
  test('ACS percent with no MOE is unknown', () => { expect(classifyReliability({ value: 12, unit: 'percent_0_100', source_family: 'acs' }).status).toBe('unknown'); });
  test('complete-count administrative counts are reliable as counts; survey counts without error are unknown', () => {
    expect(classifyReliability({ value: 7, unit: 'count', source_family: 'fbi' }).status).toBe('reliable');
    expect(classifyReliability({ value: 7, unit: 'count', source_family: 'crdc' }).status).toBe('reliable');
    expect(classifyReliability({ value: 7, unit: 'count', source_family: 'qwi' }).status).toBe('unknown');
    expect(classifyReliability({ value: 7, unit: 'count', source_family: 'acs' }).status).toBe('unknown');
  });
});

describe('derived values: differences, ratios, aggregates', () => {
  const good: ReliabilityInput = { value: 20, unit: 'percent_0_100', source_family: 'acs', moe: 1.645, n_denominator: 4000 };
  const goodRef: ReliabilityInput = { value: 10, unit: 'percent_0_100', source_family: 'acs', moe: 0.8225, n_denominator: 9000 };
  const bad: ReliabilityInput = { value: 30, unit: 'percent_0_100', source_family: 'acs', moe: 30 };
  test('worstStatus ordering', () => {
    expect(worstStatus(['reliable', 'use_with_caution'])).toBe('use_with_caution');
    expect(worstStatus(['reliable', 'unreliable', 'use_with_caution'])).toBe('unreliable');
    expect(worstStatus(['unreliable', 'suppressed'])).toBe('suppressed');
    expect(worstStatus(['reliable'])).toBe('reliable');
  });
  test('difference: SE adds in quadrature; status is the worse input', () => {
    const d = classifyDifference(good, goodRef);
    near(d.value!, 10, 1e-9); near(d.se!, Math.sqrt(1 ** 2 + 0.5 ** 2), 1e-9); expect(d.status).toBe('reliable');
    expect(classifyDifference(good, bad).status).not.toBe('reliable');
    expect(classifyDifference(bad, good).status).toBe(classifyDifference(good, bad).status);
  });
  test('ratio: delta-method CV, a ratio is only as reliable as its worse input', () => {
    const r = classifyRatio(good, goodRef); near(r.value!, 2, 1e-9); near(r.cv!, Math.sqrt(0.05 ** 2 + 0.05 ** 2), 1e-9);
    expect(classifyRatio(good, bad).status).toBe(worstStatus([classifyReliability(good).status, classifyReliability(bad).status, 'use_with_caution']));
    expect(classifyRatio(good, bad).status).not.toBe('reliable');
  });
  test('ratio with a zero or missing denominator is not_applicable, never Infinity', () => {
    expect(classifyRatio(good, { ...goodRef, value: 0 }).status).toBe('not_applicable');
    expect(classifyRatio(good, { ...goodRef, value: null }).status).not.toBe('reliable');
  });
  test('an unknown input makes the derived value unknown', () => {
    expect(classifyRatio(good, { value: 10, unit: 'percent_0_100', source_family: 'acs' }).status).toBe('unknown');
  });
  test('a suppressed or unreliable input blocks use in derived values', () => {
    const blocked = classifyRatio({ value: null, unit: 'percent_0_100', suppressed: true }, goodRef);
    expect(blocked.status).toBe('suppressed'); expect(blocked.value).toBeNull();
  });
});

describe('pooling and fallback', () => {
  test('pooling counts adds numerators and denominators (does not average percents)', () => {
    const p = poolCounts([{ num: 10, den: 100 }, { num: 90, den: 900 }, { num: 5, den: 5 }]);
    near(p.value, 105 / 1005, 1e-12); expect(p.value).not.toBeCloseTo((0.1 + 0.1 + 1) / 3);
    expect(p.n_numerator).toBe(105); expect(p.n_denominator).toBe(1005); expect(p.ci95[0]).toBeLessThan(p.value);
  });
  test('pooled Poisson rate: events over person-years', () => {
    const r = poolRatesFromEvents([{ events: 6, population: 20000 }, { events: 9, population: 30000 }], 100000);
    near(r.value, 15 / 50000 * 100000, 1e-9); expect(r.n_numerator).toBe(15);
  });
  test('pooling then classifying: three thin years become usable together', () => {
    const one = classifyReliability({ value: 20, unit: 'rate_per_100k', source_family: 'fbi', n_numerator: 8, n_denominator: 40000 });
    expect(one.status).toBe('unreliable');
    const pooled = poolRatesFromEvents([{ events: 8, population: 40000 }, { events: 9, population: 40500 }, { events: 7, population: 40800 }], 100000);
    const r = classifyReliability({ value: pooled.value, unit: 'rate_per_100k', source_family: 'fbi', n_numerator: pooled.n_numerator, n_denominator: pooled.n_denominator });
    expect(r.status).toBe('use_with_caution');
  });
  test('fallback: first candidate with caution-or-better wins, and the message names both areas', () => {
    const thin = classifyReliability({ value: 20, unit: 'rate_per_100k', source_family: 'fbi', n_numerator: 8, n_denominator: 40000 });
    const county = classifyReliability({ value: 18, unit: 'rate_per_100k', source_family: 'fbi', n_numerator: 120, n_denominator: 600000 });
    const pick = chooseFallback([{ label: 'Wayne County', level: 'county', value: 20, result: thin }, { label: 'Nebraska', level: 'state', value: 18, result: county }]);
    expect(pick.kind).toBe('fallback'); expect(pick.chosen!.label).toBe('Nebraska'); expect(pick.message).toContain('Nebraska');
  });
  test('fallback: when the local value is fine it is used as is; when none qualifies, say so', () => {
    const ok = classifyReliability({ value: 18, unit: 'rate_per_100k', source_family: 'fbi', n_numerator: 120, n_denominator: 600000 });
    expect(chooseFallback([{ label: 'A', level: 'county', value: 18, result: ok }]).kind).toBe('local');
    const bad = classifyReliability({ value: 20, unit: 'rate_per_100k', source_family: 'fbi', n_numerator: 8, n_denominator: 40000 });
    const none = chooseFallback([{ label: 'A', level: 'county', value: 20, result: bad }]);
    expect(none.kind).toBe('none'); expect(none.message).toMatch(/No reliable/);
  });
  test('thinDataMessage uses the exact contract string', () => {
    expect(thinDataMessage({ group: 'Black', area: 'McPherson County', fallbackLabel: 'the Nebraska rural counties pool' }))
      .toBe('Too few Black residents in McPherson County for a reliable estimate; the Nebraska rural counties pool estimate shown instead.');
  });
});

describe('display policy and family inference', () => {
  const r = (status: any) => ({ status } as any);
  test('unreliable and suppressed values are never bare, ranked or used in derived values', () => {
    for (const s of ['unreliable', 'suppressed', 'not_applicable']) {
      const p = usagePolicy(r(s), { level: 'county', unit: 'percent_0_100', race: 'black' });
      expect(p.bareNumber).toBe(false); expect(p.rank).toBe(false); expect(p.derived).toBe(false);
    }
    expect(usagePolicy(r('unreliable'), { level: 'county', unit: 'count', race: 'black' }).display).toBe('warn');
    expect(usagePolicy(r('suppressed'), { level: 'county', unit: 'count', race: 'black' }).display).toBe('hide');
  });
  test('reliable and caution values may be ranked; modeled only among modeled', () => {
    expect(usagePolicy(r('reliable'), { level: 'zcta', unit: 'percent_0_100', race: 'black' }).rank).toBe(true);
    expect(usagePolicy(r('use_with_caution'), { level: 'zcta', unit: 'percent_0_100', race: 'black' }).display).toBe('value_with_note');
    const m = usagePolicy(r('modeled'), { level: 'tract', unit: 'percent_0_100', race: 'all' });
    expect(m.rank).toBe(false); expect(m.rankAmongModeled).toBe(true); expect(m.display).toBe('value_with_note');
  });
  test('unknown reliability is not ranked below county-all-races', () => {
    expect(usagePolicy(r('unknown'), { level: 'zcta', unit: 'percent_0_100', race: 'black' }).rank).toBe(false);
    expect(usagePolicy(r('unknown'), { level: 'state', unit: 'percent_0_100', race: 'black' }).rank).toBe(true);
    expect(usagePolicy(r('unknown'), { level: 'county', unit: 'percent_0_100', race: 'black' }).rank).toBe(false);
    expect(usagePolicy(r('unknown'), { level: 'county', unit: 'percent_0_100', race: 'all' }).rank).toBe(true);
  });
  test('inferSourceFamily', () => {
    expect(inferSourceFamily('U.S. Census Bureau, American Community Survey 5-Year Estimates')).toBe('acs');
    expect(inferSourceFamily('CDC PLACES: Local Data for Better Health, 2025 release')).toBe('places');
    expect(inferSourceFamily('CDC BRFSS Prevalence Data (data.cdc.gov dttw-5yxu)')).toBe('brfss');
    expect(inferSourceFamily('CDC NCHS National Vital Statistics System via data.cdc.gov')).toBe('nchs');
    expect(inferSourceFamily('FBI Crime Data Explorer /arrest/agency/{ORI}')).toBe('fbi');
    expect(inferSourceFamily('ED Civil Rights Data Collection 2021-22 school-level file')).toBe('crdc');
    expect(inferSourceFamily('U.S. Census Bureau, Quarterly Workforce Indicators (QWI)')).toBe('qwi');
    expect(inferSourceFamily('U.S. Census Bureau, Small Area Health Insurance Estimates')).toBe('sae');
    expect(inferSourceFamily('Consumer Financial Protection Bureau / FFIEC, Home Mortgage Disclosure Act')).toBe('hmda');
    expect(inferSourceFamily('ACS5-2019 B18102')).toBe('acs');
    expect(inferSourceFamily('acs5_pooled_rural')).toBe('acs');
    expect(inferSourceFamily('ACS1-2010')).toBe('acs');
    expect(inferSourceFamily('500Cities-2016-release')).toBe('places');
    expect(inferSourceFamily('CDC U.S. Cancer Statistics (USCS) NPCR incidence')).toBe('nchs');
    expect(inferSourceFamily('ABSCS-2017')).toBe('abs');
    expect(inferSourceFamily('U.S. Bureau of Labor Statistics, Local Area Unemployment Statistics')).toBe('laus');
    expect(inferSourceFamily('EAC EAVS public release (bulk CSV)')).toBe('admin');
    expect(inferSourceFamily('U.S. Bureau of Justice Statistics, Census of Jails 2019')).toBe('admin');
    expect(inferSourceFamily('U.S. Census Bureau, County Business Patterns')).toBe('admin');
    for (const src of ['EPA Safe Drinking Water Information System', 'CMS National Plan and Provider Enumeration System', 'BLS-QCEW-2022', 'U.S. Small Business Administration PPP', 'NOAA NCEI Storm Events Database', 'FEMA OpenFEMA DisasterDeclarations', 'SAMHSA Behavioral Health Treatment Services Locator', 'FCC Form 477 Area Table', 'NES-2010', 'ECN-2012', 'CBP-2010', 'Centers for Medicare & Medicaid Services', 'SSA OASDI Beneficiaries by State and ZIP', 'HUD Picture of Subsidized Households', 'BDS-2010']) expect(inferSourceFamily(src)).toBe('admin');
    expect(inferSourceFamily('CDC/ATSDR Environmental Justice Index')).toBe('generic');
    expect(inferSourceFamily('U.S. Bureau of Economic Analysis')).toBe('generic');
    expect(inferSourceFamily(undefined)).toBe('generic');
    expect(inferSourceFamily('something else')).toBe('generic');
  });
});

describe('fast path equals the exact interval', () => {
  test('same status and reason code on a grid of (events, n) and on ACS-style (p, se) inputs', () => {
    let checked = 0;
    for (const n of [30, 45, 60, 100, 150, 200, 400, 1000, 5000, 20000]) {
      for (const k of [0.5, 1, 2, 3, 5, 8, 12, 20, 0.05 * n, 0.1 * n, 0.25 * n, 0.5 * n, 0.8 * n, 0.95 * n, n - 2]) {
        if (!(k > 0 && k < n)) continue;
        const base = { value: k / n * 100, unit: 'percent_0_100', source_family: 'generic' as const, n_numerator: k, n_denominator: n, noCi: true };
        const a = classifyReliability(base); const b = classifyReliability({ ...base, exactInterval: true });
        expect([a.status, a.reason_code]).toEqual([b.status, b.reason_code]); checked++;
      }
    }
    for (const p of [1, 2, 5, 10, 25, 50, 75, 90, 97]) {
      for (const se of [0.3, 0.8, 1.5, 3, 6, 10, 15]) {
        const base = { value: p, unit: 'percent_0_100', source_family: 'acs' as const, moe: se * 1.645, noCi: true };
        const a = classifyReliability(base); const b = classifyReliability({ ...base, exactInterval: true });
        expect([a.status, a.reason_code]).toEqual([b.status, b.reason_code]); checked++;
      }
    }
    expect(checked).toBeGreaterThan(150);
  });
});

describe('published margin of error of exactly 0', () => {
  test('a controlled COUNT (population control totals, pooled controlled estimates) is reliable', () => {
    const r = classifyReliability({ value: 1074123, unit: 'count', source_family: 'generic', moe: 0 });
    expect(r.status).toBe('reliable'); expect(r.reason_code).toBe('controlled_estimate'); expect(r.caveats).toContain('controlled_estimate');
    expect(classifyReliability({ value: 2266, unit: 'count', source_family: 'acs', moe: 0 }).status).toBe('reliable');
  });
  test('a MOE of 0 on a percent or amount is unknown (no variance carried), never reliable', () => {
    expect(classifyReliability({ value: 45.2, unit: 'percent_0_100', source_family: 'acs', moe: 0 }).status).toBe('unknown');
    expect(classifyReliability({ value: 55000, unit: 'usd', source_family: 'acs', moe: 0 }).reason_code).toBe('moe_zero_unpropagated');
  });
  test('a MOE of 0 does not hide counts-based precision', () => {
    expect(classifyReliability({ value: 12, unit: 'percent_0_100', source_family: 'acs', moe: 0, n_numerator: 3, n_denominator: 200 }).status).not.toBe('unknown');
  });
});

describe('PEP and decennial derived values (topic-demographics decisions)', () => {
  test('a Population Estimates Program value is a modeled estimate, never a complete count, whatever its unit', () => {
    for (const unit of ['count', 'percent_0_100', 'rate']) {
      const r = classifyReliability({ value: 1074123, unit, source_family: 'pep' });
      expect(r.status).toBe('modeled'); expect(r.reason_code).toBe('modeled'); expect(r.reason).toMatch(/component method/);
    }
    expect(inferSourceFamily('U.S. Census Bureau, Population Estimates Program (PEP), vintage 2025')).toBe('pep');
  });
  test('a decennial median or ratio from the complete count is reliable, with a disclosure-noise caveat from 2020', () => {
    const a = classifyReliability({ value: 36.4, unit: 'years', source_family: 'decennial', year: 2010 });
    expect(a.status).toBe('reliable'); expect(a.reason_code).toBe('complete_derived'); expect(a.caveats).not.toContain('dp_noise');
    expect(classifyReliability({ value: 36.4, unit: 'years', source_family: 'decennial', year: 2020 }).caveats).toContain('dp_noise');
    expect(classifyReliability({ value: 96.1, unit: 'ratio', source_family: 'decennial', year: 2020 }).status).toBe('reliable');
  });
  test('a decennial percent without counts stays unknown (the counts can be carried)', () => {
    expect(classifyReliability({ value: 12.5, unit: 'percent_0_100', source_family: 'decennial', year: 2020 }).status).toBe('unknown');
  });
});

describe('administrative count sources named by topic-econ-dev (finding topic-econ-dev-16)', () => {
  test.each([
    'U.S. Census Bureau, Statistics of U.S. Businesses (SUSB), state by enterprise employment size',
    'U.S. Census Bureau, Business Formation Statistics (BFS)',
    'CDFI Fund, FY2025 NMTC Public Data Release (2003-2023), Projects sheet',
    'USAspending.gov (federal award obligations by place of performance county, federal fiscal year)',
    'U.S. Treasury / CDFI Fund designated Qualified Opportunity Zones (2018 list)',
  ])('%s is an administrative family: its counts are complete', (src) => {
    expect(inferSourceFamily(src)).toBe('admin');
    expect(classifyReliability({ value: 120, unit: 'count', source_family: inferSourceFamily(src) }).reason_code).toBe('complete_count');
  });
  test('an ACS source is still ACS', () => { expect(inferSourceFamily('U.S. Census Bureau, American Community Survey 5-Year Estimates')).toBe('acs'); });
});

describe('registry precision_basis', () => {
  const pct = { value: 12, unit: 'percent_0_100', source_family: 'generic' as const };
  test('accepted spellings: the decided vocabulary and the aliases topic sessions already wrote', () => {
    for (const b of ['moe', 'se', 'counts', 'exact_count', 'modeled', 'source_publishes_none']) expect(normalizePrecisionBasis(b)).toBe(b);
    expect(normalizePrecisionBasis('published_moe')).toBe('moe'); expect(normalizePrecisionBasis('counts_carried')).toBe('counts');
    expect(normalizePrecisionBasis('complete_count_no_sampling_error')).toBe('exact_count'); expect(normalizePrecisionBasis('source_publishes_no_precision')).toBe('source_publishes_none');
    expect(normalizePrecisionBasis('nonsense')).toBeNull(); expect(normalizePrecisionBasis(undefined)).toBeNull();
  });
  test('absent basis changes nothing', () => {
    expect(classifyReliability(pct)).toEqual(classifyReliability({ ...pct, precision_basis: null }));
    expect(classifyReliability(pct).reason_code).toBe('no_precision');
  });
  test('row columns win over the basis', () => {
    const withMoe = classifyReliability({ ...pct, moe: 1, precision_basis: 'source_publishes_none' });
    expect(withMoe.status).not.toBe('unknown');
    expect(classifyReliability({ ...pct, n_numerator: 60, n_denominator: 500, precision_basis: 'source_publishes_none' }).status).not.toBe('unknown');
  });
  test('source_publishes_none is an honest unknown with its own code', () => {
    const r = classifyReliability({ ...pct, precision_basis: 'source_publishes_none' });
    expect(r.status).toBe('unknown'); expect(r.reason_code).toBe('source_publishes_no_precision'); expect(r.reason).toMatch(/reliability not reported/);
    expect(classifyReliability({ value: 55, unit: 'index', precision_basis: 'source_publishes_none' }).reason_code).toBe('source_publishes_no_precision');
  });
  test('moe, se or counts declared but absent on the row is a data fault', () => {
    for (const b of ['moe', 'se', 'counts']) { const r = classifyReliability({ ...pct, precision_basis: b }); expect(r.status).toBe('unknown'); expect(r.reason_code).toBe('declared_precision_missing'); }
    expect(classifyReliability({ value: 120, unit: 'count', source_family: 'acs', precision_basis: 'moe' }).reason_code).toBe('declared_precision_missing');
  });
  test('exact_count: counts, amounts and medians are reliable; a rate or share still needs its counts', () => {
    const c = classifyReliability({ value: 4000, unit: 'count', source_family: 'generic', precision_basis: 'exact_count' });
    expect(c.status).toBe('reliable'); expect(c.reason_code).toBe('complete_count');
    expect(classifyReliability({ value: 41200, unit: 'usd', source_family: 'generic', precision_basis: 'exact_count' }).status).toBe('reliable');
    expect(classifyReliability({ value: 33.1, unit: 'years', source_family: 'decennial', year: 2020, precision_basis: 'exact_count' }).caveats).toContain('dp_noise');
    expect(classifyReliability({ ...pct, precision_basis: 'exact_count' }).reason_code).toBe('declared_precision_missing');
    expect(classifyReliability({ ...pct, n_numerator: 60, n_denominator: 500, precision_basis: 'exact_count' }).status).not.toBe('unknown');
  });
  test('modeled: a model-based estimate whatever the source family', () => {
    const r = classifyReliability({ value: 3.2, unit: 'rate', source_family: 'generic', precision_basis: 'modeled' });
    expect(r.status).toBe('modeled');
  });
});

describe('administrative and LAUS families', () => {
  test('LAUS rates are modeled, administrative counts are exact, administrative rates without counts are unknown', () => {
    expect(classifyReliability({ value: 3.1, unit: 'percent_0_100', source_family: 'laus' }).status).toBe('modeled');
    expect(classifyReliability({ value: 1200, unit: 'count', source_family: 'admin' }).status).toBe('reliable');
    expect(classifyReliability({ value: 81000, unit: 'usd', source_family: 'admin' }).status).toBe('reliable');
    expect(classifyReliability({ value: 81000, unit: 'usd', source_family: 'hmda' }).status).toBe('unknown');
    expect(classifyReliability({ value: 61, unit: 'percent_0_100', source_family: 'admin' }).status).toBe('unknown');
    expect(classifyReliability({ value: 61, unit: 'percent_0_100', source_family: 'admin', n_numerator: 610, n_denominator: 1000 }).status).toBe('reliable');
  });
});

describe('honest flags for sources that publish no precision', () => {
  test('QWI says why: noise infusion, no margin of error', () => {
    const r = classifyReliability({ value: 4500, unit: 'count', source_family: 'qwi' });
    expect(r.status).toBe('unknown'); expect(r.reason_code).toBe('source_publishes_no_precision'); expect(r.reason).toMatch(/noise/);
  });
  test('a composite index says it has no sampling error', () => {
    expect(classifyReliability({ value: 63, unit: 'percentile', source_family: 'generic' }).reason).toMatch(/Composite/);
  });
});
