/**
 * Racial Equity Index (REI-NE) method: scripts/data-quality/rei-method.mjs + build-rei-scores.mjs.
 * Fixture geographies recompute by hand: formula, direction, White reference, suppression and denominator rules, minimums,
 * rank order and ties, tiers, bootstrap determinism, and that the generator constants equal the ones lib/rei-tier.ts shows.
 * Each "v1" test names the behaviour of the pre-Release-12 index that it fails on.
 */
import path from 'path';
import { execFileSync } from 'child_process';
import { TIER_CUTS, MIXED_DOMAIN_PARITY, reiTier } from '@/lib/rei-tier';

const ROOT = path.resolve(__dirname, '..');
/** run `body` (a function of the imported modules m = rei-method, b = build-rei-scores) in node and return its JSON result */
function run<T>(body: string): T {
  const code = `(async () => { const m = await import('./scripts/data-quality/rei-method.mjs'); const b = await import('./scripts/data-quality/build-rei-scores.mjs'); const out = await (async () => { ${body} })(); console.log(JSON.stringify(out, (k, v) => (v === Infinity ? '__inf__' : v))); })()`;
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8' }));
}
const cell = (ref: number, groups: Record<string, number | { v: number; n?: number; s?: 1 }>, year = '2023-24') => ({
  year,
  ref: { v: ref, n: 5000 },
  groups: Object.fromEntries(Object.entries(groups).map(([r, g]) => [r, typeof g === 'number' ? { v: g, n: 5000 } : g])),
});

describe('parity of one group against White', () => {
  test('higher_better: parity = value / White, capped at 100', () => {
    const r = run<number[]>(`return [m.parityOf(30, 60, 'higher_better'), m.parityOf(60, 60, 'higher_better'), m.parityOf(90, 60, 'higher_better'), m.parityOf(0, 60, 'higher_better')];`);
    expect(r).toEqual([50, 100, 100, 0]);
  });
  test('lower_better: parity = White / value (twice the bad-outcome rate = 50), capped at 100, zero rate = 100', () => {
    const r = run<unknown[]>(`return [m.parityOf(20, 10, 'lower_better'), m.parityOf(10, 10, 'lower_better'), m.parityOf(5, 10, 'lower_better'), m.parityOf(0, 10, 'lower_better')];`);
    expect(r).toEqual([50, 100, 100, 100]);
  });
  test('v1 failure: a group doing BETTER than White is not a disparity (v1 used |RR - 1|, scoring 40 percent above the reference as 40 points of disparity)', () => {
    const [better, worse] = run<number[]>(`return [m.parityOf(84, 60, 'higher_better'), m.parityOf(36, 60, 'higher_better')];`);
    expect(better).toBe(100); // v1: 100 - 40 = 60
    expect(worse).toBe(60);
  });
  test('v1 failure: direction is applied (a higher poverty rate is worse, a higher income is better)', () => {
    const r = run<number[]>(`return [m.parityOf(16.6, 8.3, 'lower_better'), m.parityOf(16.6, 8.3, 'higher_better')];`);
    expect(r).toEqual([50, 100]);
  });
  test('undefined inputs give null, never a made-up number', () => {
    const r = run<unknown[]>(`return [m.parityOf(10, 0, 'higher_better'), m.parityOf(-1, 5, 'higher_better'), m.parityOf(NaN, 5, 'higher_better'), m.parityOf(5, 5, 'neutral')];`);
    expect(r).toEqual([null, null, null, null]);
  });
  test('directional rate ratio follows lib/disparity-metrics (> 1 = worse off than White)', () => {
    const r = run<unknown[]>(`return [m.disadvantageRR(30, 60, 'higher_better'), m.disadvantageRR(20, 10, 'lower_better'), m.disadvantageRR(84, 60, 'higher_better')];`);
    expect(r).toEqual([2, 2, 1 / 1.4]);
  });
});

describe('reference handling (v1 divided by the unweighted mean of the group values)', () => {
  test('adding or dropping another group never changes a group\'s own parity', () => {
    const r = run<Array<Record<string, number>>>(`
      const base = { year: '2023-24', ref: { v: 60, n: 5000 }, groups: { black: { v: 30, n: 5000 }, hispanic: { v: 45, n: 5000 } } };
      const more = { ...base, groups: { ...base.groups, asian: { v: 120, n: 5000 }, aian: { v: 6, n: 5000 } } };
      return [m.scoreCell(base, 'higher_better').groups, m.scoreCell(more, 'higher_better').groups];`);
    expect(r[0].black).toBe(r[1].black);
    expect(r[0].hispanic).toBe(r[1].hispanic);
    expect(r[1].black).toBe(50);
  });
  test('a cell without a usable White reference is skipped with a reason', () => {
    const r = run<Array<{ ok: boolean; reason?: string }>>(`
      const g = { black: { v: 3, n: 500 }, hispanic: { v: 4, n: 500 } };
      return [m.scoreCell({ year: '2023', ref: { v: 5, s: 1 }, groups: g }, 'lower_better'), m.scoreCell({ year: '2023', ref: { v: 0, n: 500 }, groups: g }, 'lower_better'), m.scoreCell({ year: '2023', ref: { v: 5, n: 20 }, groups: g }, 'lower_better'), m.scoreCell({ year: '2023', groups: g }, 'lower_better')];`);
    expect(r.every((x) => x.ok === false)).toBe(true);
    expect(r[1].reason).toMatch(/zero/);
  });
});

describe('suppression and small-group rules (v1 let groups of 2 students set a county\'s education score)', () => {
  const dropped = (cellObj: object, opts = {}) => run<{ ok: boolean; groups?: Record<string, number>; dropped?: Record<string, string> }>(`return m.scoreCell(${JSON.stringify(cellObj)}, 'higher_better', ${JSON.stringify(opts)});`);
  test('a suppressed value is not used', () => {
    const r = dropped(cell(10, { black: 5, hispanic: 8, aian: { v: 1, n: 5000, s: 1 } }));
    expect(Object.keys(r.groups!).sort()).toEqual(['black', 'hispanic']);
    expect(r.dropped!.aian).toBe('suppressed');
  });
  test('a denominator below 100 is not used, 100 is', () => {
    const r = dropped(cell(10, { black: { v: 5, n: 99 }, hispanic: { v: 8, n: 100 }, asian: { v: 9, n: 500 } }));
    expect(Object.keys(r.groups!).sort()).toEqual(['asian', 'hispanic']);
  });
  test('below state level a value with no published denominator is not used; at state level it is', () => {
    const c = { year: '2024', ref: { v: 10, n: 900 }, groups: { black: { v: 5 }, hispanic: { v: 8, n: 800 }, asian: { v: 9, n: 800 } } };
    expect(Object.keys(dropped(c, { requireDenominator: true }).groups!).sort()).toEqual(['asian', 'hispanic']);
    expect(Object.keys(dropped(c, {}).groups!).sort()).toEqual(['asian', 'black', 'hispanic']);
    expect(dropped({ ...c, ref: { v: 10 } }, { requireDenominator: true }).ok).toBe(false);
  });
  test('an exact 0 with no denominator is never used (an empty group reports 0)', () => {
    const c = { year: '2024', ref: { v: 10 }, groups: { nhpi: { v: 0 }, black: { v: 5 }, hispanic: { v: 6 } } };
    const r = dropped(c);
    expect(r.groups!.nhpi).toBeUndefined();
    expect(r.dropped!.nhpi).toMatch(/zero/);
  });
  test('a value the reliability standard forbids deriving from (u) is not used, for a group or for White', () => {
    const r = dropped(cell(10, { black: 5, hispanic: 8, aian: { v: 1, n: 5000, u: 'unreliable' } as never }));
    expect(Object.keys(r.groups!).sort()).toEqual(['black', 'hispanic']);
    expect(r.dropped!.aian).toMatch(/reliability standard/);
    const w = dropped({ ...cell(10, { black: 5, hispanic: 8 }), ref: { v: 10, n: 5000, u: 'unreliable' } });
    expect(w.ok).toBe(false);
  });
  test('fewer than two reliable comparison groups: the cell is dropped', () => {
    expect(dropped(cell(10, { black: 5 })).ok).toBe(false);
  });
});

describe('denominator policy (one switch) and the Black-vs-White gaps shown for not-rated places', () => {
  test('the policy is one constant: strict by default, permissive only through REI_DENOMINATOR_POLICY; state is never required to carry a denominator', () => {
    const r = run<unknown[]>(`return [m.DENOMINATOR_POLICY, m.requireDenominatorFor('county'), m.requireDenominatorFor('city'), m.requireDenominatorFor('state'), m.requireDenominatorFor('county', 'permissive')];`);
    expect(r).toEqual(['strict', true, true, false, false]);
    const perm = JSON.parse(execFileSync(process.execPath, ['-e', "import('./scripts/data-quality/rei-method.mjs').then((m) => console.log(JSON.stringify(m.DENOMINATOR_POLICY)))"], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, REI_DENOMINATOR_POLICY: 'permissive' } }));
    expect(perm).toBe('permissive');
  });
  test('permissive still drops suppressed values, denominators below 100 and exact zeros with no denominator', () => {
    const c = { year: '2024', ref: { v: 10 }, groups: { black: { v: 5 }, hispanic: { v: 6, n: 99 }, asian: { v: 7, s: 1 }, aian: { v: 0 } } };
    const r = run<{ ok: boolean; groups?: Record<string, number> }>(`return m.scoreCell(${JSON.stringify(c)}, 'higher_better', { requireDenominator: false });`);
    expect(r.ok).toBe(false); // only Black is usable: one group
    const c2 = { ...c, groups: { ...c.groups, nhpi: { v: 8 } } };
    const r2 = run<{ ok: boolean; groups?: Record<string, number> }>(`return m.scoreCell(${JSON.stringify(c2)}, 'higher_better', { requireDenominator: false });`);
    expect(Object.keys(r2.groups!).sort()).toEqual(['black', 'nhpi']);
  });
  test('blackWhiteGap: a reliable pair gives the directional rate ratio; each unreliable case says why', () => {
    const g = (cellObj: object, dir = 'lower_better', strict = true) => run<{ ok: boolean; reason?: string; rr?: number; black?: number }>(`return m.blackWhiteGap(${JSON.stringify(cellObj)}, '${dir}', { requireDenominator: ${strict} });`);
    const ok = g({ year: '2022', ref: { v: 4, n: 900 }, groups: { black: { v: 12, n: 300 } } });
    expect(ok).toMatchObject({ ok: true, rr: 3, black: 12 });
    expect(g({ year: '2022', ref: { v: 4, n: 900 }, groups: { black: { v: 12, s: 1 } } }).reason).toMatch(/suppressed/);
    expect(g({ year: '2022', ref: { v: 4, n: 900 }, groups: { black: { v: 12, n: 40 } } }).reason).toMatch(/below 100/);
    expect(g({ year: '2022', ref: { v: 4 }, groups: { black: { v: 12 } } }).reason).toMatch(/no published population/);
    expect(g({ year: '2022', ref: { v: 4 }, groups: { black: { v: 12 } } }, 'lower_better', false).ok).toBe(true);
    expect(g({ year: '2022', ref: { v: 4, n: 900 }, groups: {} }).reason).toMatch(/no Black/);
  });
  test('a not-rated row carries the verified gaps (worst first), a plain cause sentence, and the policy; a rated row carries none', () => {
    const r = run<Array<{ geo_id: string; status: string; gaps?: Array<{ indicator_id: string; rr: number; unit: string }>; cause?: string; denominator_policy: string }>>(`
      const meta = { a: { domain: 'economics', direction: 'lower_better', label: 'Poverty rate', unit: 'percent_0_100' }, b: { domain: 'economics', direction: 'higher_better', label: 'Income', unit: 'usd' }, c: { domain: 'economics', direction: 'lower_better', label: 'Unemployment', unit: 'percent_0_100' } };
      const geos = { '31009': { type: 'county', name: 'Blaine', cells: {
        a: { year: '2022', ref: { v: 5, n: 900 }, groups: { black: { v: 10, n: 400 } } },
        b: { year: '2022', ref: { v: 80000, n: 900 }, groups: { black: { v: 60000, n: 400 } } },
        c: { year: '2022', ref: { v: 3, n: 900 }, groups: { black: { v: 9 } } } } } };
      const { scores } = b.buildScores({ definition: { denominatorPolicy: 'strict' }, indicators: meta, geos });
      return scores;`);
    const s = r[0];
    expect(s.status).toBe('not_rated');
    expect(s.gaps!.map((x) => [x.indicator_id, x.rr])).toEqual([['a', 2], ['b', 1.33]]);
    expect(s.gaps![1].unit).toBe('usd');
    expect(s.cause).toBe('no_denominator');
    expect(s.denominator_policy).toBe('strict');
  });
});

describe('aggregation, minimums and not-rated geographies', () => {
  const META = { a1: { domain: 'economics', direction: 'higher_better' }, a2: { domain: 'economics', direction: 'lower_better' }, e1: { domain: 'education', direction: 'higher_better' }, e2: { domain: 'education', direction: 'higher_better' }, h1: { domain: 'health', direction: 'lower_better' } };
  const score = (cells: object) => run<{ rated: boolean; rei: number | null; reason?: string; n_domains: number; domains: Record<string, { parity: number }>; group_parity?: Record<string, number> }>(`return m.scoreGeo(${JSON.stringify(cells)}, ${JSON.stringify(META)});`);
  const cells = {
    a1: cell(100, { black: 50, hispanic: 80 }), // parity 50, 80 -> 65
    a2: cell(10, { black: 20, hispanic: 10 }), // lower_better: 50, 100 -> 75
    e1: cell(10, { black: 5, hispanic: 10 }), // 50, 100 -> 75
    e2: cell(10, { black: 10, hispanic: 10 }), // 100, 100 -> 100
    h1: cell(10, { black: 20, hispanic: 20 }), // single-indicator domain
  };
  test('indicator = mean over groups, domain = mean over indicators, REI = mean over domains (equal domain weights)', () => {
    const r = score(cells);
    expect(r.rated).toBe(true);
    expect(r.domains.economics.parity).toBe(70); // (65 + 75) / 2
    expect(r.domains.education.parity).toBe(87.5); // (75 + 100) / 2
    expect(r.rei).toBe(78.75);
    expect(r.n_domains).toBe(2);
    expect(r.group_parity!.black).toBeCloseTo((50 + 50 + 50 + 100) / 4, 10);
  });
  test('a domain with a single indicator is not scored (health above); it does not enter the mean', () => {
    expect(score(cells).domains.health).toBeUndefined();
  });
  test('fewer than 2 qualifying domains: NOT RATED with a reason, rei null', () => {
    const r = score({ a1: cells.a1, a2: cells.a2, h1: cells.h1 });
    expect(r.rated).toBe(false);
    expect(r.rei).toBeNull();
    expect(r.reason).toMatch(/Only 1 domain/);
    const none = score({});
    expect(none.rated).toBe(false);
    expect(none.reason).toMatch(/No domain/);
  });
  test('the REI is never outside 0-100 (parity is bounded, v1 relied on clamping)', () => {
    const r = score({ a1: cell(100, { black: 0, hispanic: 0 }), a2: cell(10, { black: 1e9, hispanic: 1e9 }), e1: cell(10, { black: 0, hispanic: 0 }), e2: cell(10, { black: 0, hispanic: 0 }) });
    expect(r.rei!).toBeGreaterThanOrEqual(0);
    expect(r.rei!).toBeLessThan(0.001);
  });
});

describe('ranks and ties', () => {
  test('rank 1 = highest REI, competition ranking, equal scores share a rank and the next is skipped', () => {
    const r = run<Array<[string, number]>>(`const x = m.competitionRanks([{ id: 'a', score: 70 }, { id: 'b', score: 80 }, { id: 'c', score: 70 }, { id: 'd', score: 60 }]); return [...x.entries()];`);
    expect(Object.fromEntries(r)).toEqual({ b: 1, a: 2, c: 2, d: 4 });
  });
  test('rank is computed on the unrounded score, only among rated geographies of one type scored on identical domains, and only for peer groups of 5 or more', () => {
    const r = run<Array<{ geo_id: string; rank: number | null; rank_of: number | null; status: string }>>(`
      const meta = { a1: { domain: 'economics', direction: 'higher_better', label: 'a1' }, a2: { domain: 'economics', direction: 'higher_better', label: 'a2' }, e1: { domain: 'education', direction: 'higher_better', label: 'e1' }, e2: { domain: 'education', direction: 'higher_better', label: 'e2' }, h1: { domain: 'health', direction: 'higher_better', label: 'h1' }, h2: { domain: 'health', direction: 'higher_better', label: 'h2' } };
      const mk = (x, withHealth) => { const c = (v) => ({ year: '2024', ref: { v: 100, n: 5000 }, groups: { black: { v, n: 5000 }, hispanic: { v, n: 5000 } } }); const o = { a1: c(x), a2: c(x), e1: c(x), e2: c(x) }; if (withHealth) { o.h1 = c(x); o.h2 = c(x); } return { type: 'county', name: 'n', cells: o }; };
      const geos = { '31001': mk(50.004), '31002': mk(50.001), '31003': mk(50.004), '31004': mk(90), '31005': mk(20), '31006': mk(70, true), '31007': { type: 'county', name: 'bare', cells: {} } };
      const { scores } = b.buildScores({ indicators: meta, geos });
      return scores.map((s) => ({ geo_id: s.geo_id, rank: s.rank, rank_of: s.rank_of, status: s.status }));`);
    const by = Object.fromEntries(r.map((x) => [x.geo_id, x]));
    expect(by['31004'].rank).toBe(1);
    expect(by['31001'].rank).toBe(2); // 50.004 ties with 31003 on the unrounded score
    expect(by['31003'].rank).toBe(2);
    expect(by['31002'].rank).toBe(4); // 50.001 is below them although all three round to 50.0
    expect(by['31005'].rank).toBe(5);
    expect(by['31005'].rank_of).toBe(5);
    expect(by['31006'].rank).toBeNull(); // different domain set (health): no peers
    expect(by['31007'].status).toBe('not_rated');
    expect(by['31007'].rank).toBeNull();
  });
  test('a not-rated geography has no rei, tier, rank or county score, only a reason', () => {
    const r = run<{ s: Record<string, unknown>; c: Record<string, unknown> }>(`
      const { scores, countyIndex } = b.buildScores({ indicators: {}, geos: { '31009': { type: 'county', name: 'Blaine', cells: {} } } });
      return { s: scores[0], c: countyIndex['31009'] };`);
    expect(r.s).toMatchObject({ status: 'not_rated', rei: null, tier: null, rank: null });
    expect(String(r.s.reason).length).toBeGreaterThan(10);
    expect(r.c.score).toBeNull();
    expect(r.c.median_rr).toBeNull();
  });
});

describe('tiers', () => {
  test('cut points are the site rate-ratio bands as parity (100/RR): 91, 67, 50', () => {
    expect(TIER_CUTS).toEqual({ strong: 91, moderate: 67, significant: 50 });
    expect([1.1, 1.5, 2.0].map((rr) => Math.round(100 / rr))).toEqual([91, 67, 50]);
  });
  test('the generator and lib/rei-tier.ts use the same cut points and the same labels at every boundary', () => {
    const gen = run<{ TIER: Record<string, number>; labels: string[] }>(`const pts = [100, 91, 90.5, 90.49, 67, 66.5, 66.49, 50, 49.5, 49.49, 0]; return { TIER: m.TIER, labels: pts.map((p) => m.tierOf(p, { economics: p })) };`);
    expect(gen.TIER).toEqual({ ...TIER_CUTS, mixedDomain: MIXED_DOMAIN_PARITY });
    const pts = [100, 91, 90.5, 90.49, 67, 66.5, 66.49, 50, 49.5, 49.49, 0];
    expect(pts.map((p) => reiTier(p, { economics: p }))).toEqual(gen.labels);
    expect(gen.labels).toEqual(['Strong equity', 'Strong equity', 'Strong equity', 'Moderate equity', 'Moderate equity', 'Moderate equity', 'Significant disparity', 'Significant disparity', 'Significant disparity', 'Severe disparity', 'Severe disparity']);
  });
  test('Mixed equity: a strong overall score with one domain in the large-disparity band', () => {
    expect(reiTier(93, { economics: 99, education: 99, justice: 60 })).toBe('Mixed equity');
    expect(reiTier(93, { economics: 99, education: 99, justice: 80 })).toBe('Strong equity');
    expect(reiTier(80, { economics: 99, justice: 40 })).toBe('Moderate equity');
  });
});

describe('race labels and uncertainty', () => {
  test('race comes from the label, never the numeric code; overlapping and unrelated groups are not mapped to a comparison group', () => {
    const lab = ['White NH', 'Mixed/other', 'Multiracial NH', 'Native American', 'AIAN NH', 'American Indian / Alaska Native', 'Asian NH', 'Asian American', 'Pacific Islander', 'NHPI NH', 'Hispanic/Latino', 'Latino', 'Black/African American', 'Black', 'People of color', 'people_of_color', 'Other', 'All', 'Total', 'Nebraska State Average', 'Asian/P.I.', 'Aian'];
    const r = run<Array<string | null>>(`return ${JSON.stringify(lab)}.map((l) => m.raceOfLabel(l));`);
    expect(r).toEqual(['white', 'multiracial', 'multiracial', 'aian', 'aian', 'aian', 'asian', 'asian', 'nhpi', 'nhpi', 'hispanic', 'hispanic', 'black', 'black', 'poc', 'poc', 'other', 'all', 'all', 'all', 'asian_pi', 'aian']);
  });
  test('the bootstrap range is deterministic and brackets the score', () => {
    const [a, b2, rei] = run<[[number, number], [number, number], number]>(`
      const meta = { i1: { domain: 'economics', direction: 'higher_better' }, i2: { domain: 'economics', direction: 'higher_better' }, i3: { domain: 'economics', direction: 'higher_better' }, j1: { domain: 'education', direction: 'higher_better' }, j2: { domain: 'education', direction: 'higher_better' }, j3: { domain: 'education', direction: 'higher_better' } };
      const c = (v) => ({ year: '2024', ref: { v: 100, n: 5000 }, groups: { black: { v, n: 5000 }, hispanic: { v: v + 5, n: 5000 } } });
      const res = m.scoreGeo({ i1: c(40), i2: c(60), i3: c(80), j1: c(30), j2: c(90), j3: c(70) }, meta);
      const r1 = m.bootstrapRange(res), r2 = m.bootstrapRange(res);
      return [[r1.lo, r1.hi], [r2.lo, r2.hi], res.rei];`);
    expect(a).toEqual(b2);
    expect(a[0]).toBeLessThanOrEqual(rei);
    expect(a[1]).toBeGreaterThanOrEqual(rei);
    expect(a[1]).toBeGreaterThan(a[0]);
  });
});
