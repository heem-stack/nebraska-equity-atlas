/**
 * The two ZIP-code files written by scripts/zcta-gap/build-zcta-gap.py (stat-disparity, 2026-12-23):
 * public/data/zcta_black_white_gap.json (a real Black-vs-White gap, not-enough-data with a reason, never 0) and
 * public/data/zcta_black_population_concentration.json (what equity_gap_by_zcta.json actually was).
 * The Python generator and the TypeScript statistics (lib/disparity-stats.ts) are independent implementations: they must agree.
 */
import fs from 'fs';
import path from 'path';
import { directionalRatio, lnRRStats, seFromMoe } from '@/lib/disparity-stats';

const DATA = path.join(__dirname, '..', 'public', 'data');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const gap = read('zcta_black_white_gap.json');
const conc = read('zcta_black_population_concentration.json');
const registry = read('indicator_registry.json').indicators as Record<string, { direction: string; unit: string; comparableAcrossRaces?: boolean }>;

describe('zcta_black_white_gap.json', () => {
  const entries = Object.entries(gap.zctas) as Array<[string, any]>;
  test('every ZCTA shard has an entry; status is ok or not_enough_data and nothing else', () => {
    const shards = fs.readdirSync(path.join(DATA, 'geo_shards', 'zcta')).map(f => f.replace('.json', ''));
    expect(entries.map(([z]) => z).sort()).toEqual(shards.sort());
    for (const [, v] of entries) expect(['ok', 'not_enough_data']).toContain(v.status);
  });
  test('a ZIP without enough reliable pairs says why and carries no number (never 0)', () => {
    const none = entries.filter(([, v]) => v.status === 'not_enough_data');
    expect(none.length).toBeGreaterThan(0);
    for (const [, v] of none) {
      expect(typeof v.reason).toBe('string');
      expect(v.reason.length).toBeGreaterThan(20);
      expect(v.median_rr).toBeUndefined();
      expect(v.pairs).toBeLessThan(gap._meta.rules.min_pairs);
    }
  });
  test('an ok ZIP has at least min_pairs pairs, a positive median ratio and consistent counts', () => {
    for (const [, v] of entries.filter(([, e]) => e.status === 'ok')) {
      expect(v.pairs).toBeGreaterThanOrEqual(gap._meta.rules.min_pairs);
      expect(v.median_rr).toBeGreaterThan(0);
      expect(v.sig_worse + v.sig_better).toBeLessThanOrEqual(v.pairs);
      expect(v.pairs_worse).toBeLessThanOrEqual(v.pairs);
      expect(v.top.length).toBeLessThanOrEqual(5);
      for (let i = 1; i < v.top.length; i++) expect(v.top[i - 1].rr).toBeGreaterThanOrEqual(v.top[i].rr);
    }
  });
  test('the Python generator and lib/disparity-stats agree on the ratio and on significance for sampled pairs', () => {
    const ok = entries.filter(([, e]) => e.status === 'ok');
    const sample = ok.filter((_, i) => i % Math.max(1, Math.floor(ok.length / 6)) === 0).slice(0, 6);
    expect(sample.length).toBeGreaterThan(0);
    for (const [zcta, v] of sample) {
      const shard = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'zcta', `${zcta}.json`), 'utf8'));
      for (const t of v.top as any[]) {
        const direction = registry[t.id].direction as 'higher_better' | 'lower_better';
        const rr = directionalRatio(t.black, t.white, direction);
        expect(Math.abs((rr as number) - t.rr)).toBeLessThan(1e-3);
        // find the two source cells and their margins of error
        const cell = (race: string) => {
          for (const r of shard.rows) {
            const [i, ri, y, val, sup, mi] = r; const ex = r[6] ?? {};
            if (shard.ind[i][0] === t.id && shard.race[ri][0] === race && y === t.year && sup === 0 && (mi > 0 ? shard.meas[mi] : '') === t.measure) return { val, moe: ex.moe };
          }
          return null;
        };
        const b = cell('black'); const w = cell('white');
        expect(b && w).toBeTruthy();
        expect(b!.val).toBe(t.black); expect(w!.val).toBe(t.white);
        const st = lnRRStats({ rate: b!.val, refRate: w!.val, direction, seRate: seFromMoe(b!.moe), seRef: seFromMoe(w!.moe) })!;
        // adjusted p can only be larger than the raw p; significance is exactly adjusted p <= q
        expect(t.p_adj).toBeGreaterThanOrEqual(Math.round(st.p * 1e6) / 1e6 - 1e-6);
        expect(t.significant).toBe(t.p_adj <= gap._meta.rules.fdr_q + 1e-9);
        // reliability rule: coefficient of variation of both groups is at most 0.40
        expect(seFromMoe(b!.moe)! / b!.val).toBeLessThanOrEqual(gap._meta.rules.max_cv);
        expect(seFromMoe(w!.moe)! / w!.val).toBeLessThanOrEqual(gap._meta.rules.max_cv);
      }
    }
  });
});

describe('race basis of the gap file', () => {
  test('only acs_iteration indicators (White = non-Hispanic iteration H) are compared, and _meta says so', () => {
    expect(gap._meta.race_basis).toMatch(/not Hispanic/);
    for (const v of Object.values(gap.zctas) as any[]) for (const t of v.top ?? []) {
      expect((registry[t.id] as any).race_basis).toBe('acs_iteration');
    }
  });
});

describe('zcta_black_population_concentration.json', () => {
  const entries = Object.entries(conc.zctas) as Array<[string, any]>;
  test('percentile is a 0-100 share of ZIP codes, null only with a reason', () => {
    for (const [, v] of entries) {
      if (v.percentile === null) { expect(typeof v.reason).toBe('string'); continue; }
      expect(v.percentile).toBeGreaterThanOrEqual(0); expect(v.percentile).toBeLessThan(100);
      expect(v.black_population).toBeLessThanOrEqual(v.total_population);
      expect(Math.abs(v.black_share - v.black_population / v.total_population)).toBeLessThan(1e-5);
    }
  });
  test('monotone in the Black share; a ZIP with no Black residents is 0', () => {
    const w = entries.filter(([, v]) => v.percentile !== null).map(([, v]) => v).sort((a, b) => a.black_share - b.black_share);
    for (let i = 1; i < w.length; i++) expect(w[i].percentile).toBeGreaterThanOrEqual(w[i - 1].percentile);
    for (const v of w.filter(x => x.black_population === 0)) expect(v.percentile).toBe(0);
  });
  test('the meta says it is not a disparity measure', () => { expect(conc._meta.meaning).toMatch(/NOT a measure of disparity/); });
});

describe('zcta_ids.json and lib/valid-zctas', () => {
  test('the id list is exactly the ZCTA shards, and VALID_NE_ZCTAS reads it', () => {
    const shards = fs.readdirSync(path.join(DATA, 'geo_shards', 'zcta')).map(f => f.replace('.json', '')).sort();
    expect(read('zcta_ids.json')).toEqual(shards);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { VALID_NE_ZCTAS } = require('@/lib/valid-zctas');
    expect(VALID_NE_ZCTAS.size).toBe(shards.length);
    expect(VALID_NE_ZCTAS.has('68104')).toBe(true);
    expect(VALID_NE_ZCTAS.has('36540')).toBe(false);
  });
});
