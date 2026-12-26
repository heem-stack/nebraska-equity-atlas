/**
 * lib/disparity-stats equals an independent numpy/scipy recomputation on REAL served cells (scripts/audits/disparity-verify/real-oracle.py).
 * Rerun that script with --prefix <new families> after new series (vital, cancer, disability, provider, rural ...) are integrated into the shards.
 */
import fixture from './fixtures/disparity-real-oracle.json';
import { directionalRatio, lnRRStats, seFromMoe, benjaminiHochbergFull } from '@/lib/disparity-stats';

const F = fixture as any;
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-9, 1e-9 * Math.abs(b));

describe('real-cell oracle', () => {
  test('the fixture has real pairs from several indicators', () => {
    expect(F.n).toBeGreaterThan(50);
    expect(F.ids).toBeGreaterThan(5);
  });
  test('ratio, difference, SE, CI, z and p of every sampled real pair equal the Python values to 1e-9', () => {
    let checked = 0;
    for (const p of F.pairs) {
      const rr = directionalRatio(p.g, p.r, p.direction);
      expect(close(rr as number, p.rr)).toBe(true);
      const st = lnRRStats({ rate: p.g, refRate: p.r, direction: p.direction, seRate: seFromMoe(p.mg), seRef: seFromMoe(p.mr) })!;
      expect(close(st.seLnRR, p.se)).toBe(true);
      expect(close(st.ci95[0], p.lo)).toBe(true);
      expect(close(st.ci95[1], p.hi)).toBe(true);
      expect(close(st.z, p.z)).toBe(true);
      expect(Math.abs(st.p - p.p_raw)).toBeLessThanOrEqual(1e-9 * Math.max(p.p_raw, 1e-300) + 1e-15);
      checked++;
    }
    expect(checked).toBe(F.n);
  });
  test('Benjamini-Hochberg over the whole sample equals statsmodels (decisions and adjusted p)', () => {
    const bh = benjaminiHochbergFull(F.pairs.map((p: any) => p.p_raw), 0.05);
    F.pairs.forEach((p: any, i: number) => {
      expect(bh.reject[i]).toBe(p.sig);
      expect(Math.abs((bh.adjusted[i] as number) - p.p_adj)).toBeLessThanOrEqual(1e-9 * Math.max(p.p_adj, 1e-300) + 1e-12);
    });
  });
});
