// source-verify / lib / arith.mjs  (pure)
// ACS arithmetic for the verifier: the VALUE arithmetic is identical to census-verify/lib/eval.mjs (which agreed with 18.5M comparisons);
// the MARGIN of error follows the ACS Handbook ch. 8 and the p2 precision rules:
//  * sums: root-sum-of-squares; when several estimates are 0, only the single largest zero-estimate margin is added
//  * a controlled estimate (Census publishes M = -555555555; state / county totals fixed to PEP) contributes margin 0; a result made only of
//    controlled components has NO margin (null), never an invented one
//  * proportions: Census proportion formula (ratio formula when the radicand is negative)
export { cell, isSentinel, SENTINELS, sumVars, linesOf } from '../../census-verify/lib/eval.mjs';

function sumComp(vars, lines) {
  let e = 0, m2 = 0, zeroMax = 0, anyMargin = false, mp2 = 0;
  for (const n of lines) {
    const v = vars[n];
    if (!v || v.E === null || v.E === undefined) return null;
    e += v.E;
    const hasM = v.M !== null && v.M !== undefined;
    if (hasM) anyMargin = true;
    if (v.E === 0) zeroMax = Math.max(zeroMax, hasM ? v.M : 0); else m2 += (hasM ? v.M : 0) ** 2;
    mp2 += (hasM ? v.M : 0) ** 2;
  }
  // m = ACS Handbook zero-estimate rule; mp = plain root-sum-of-squares (some generators use it): a served margin that equals EITHER is a match
  return { e, m: anyMargin ? Math.sqrt(m2 + zeroMax ** 2) : null, mp: anyMargin ? Math.sqrt(mp2) : null };
}

export function propMoe(N, D) {
  const p = N.e / D.e;
  const rad = N.m ** 2 - p ** 2 * D.m ** 2;
  return (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(N.m ** 2 + p ** 2 * D.m ** 2)) / D.e;
}

export function evaluate(spec, vars) {
  if (spec.kind === 'count') {
    const s = sumComp(vars, spec.vars);
    return s ? { value: s.e, moe: s.m, moeAlt: s.mp, num: null, den: null } : null;
  }
  if (spec.kind === 'median') {
    const v = vars[spec.var];
    if (!v || v.E === null || v.E === undefined) return null;
    const coded = typeof v.EA === 'string' && /^[\d,.]+[+-]$/.test(v.EA.trim()) ? (v.EA.trim().endsWith('+') ? 'top_coded' : 'bottom_coded') : null;
    return { value: v.E, moe: v.M ?? null, num: null, den: null, coded };
  }
  if (spec.kind === 'ratio') {
    const a = vars[spec.num[0]], b = vars[spec.den[0]];
    if (!a || !b || a.E === null || b.E === null || a.E === undefined || b.E === undefined || !(b.E > 0)) return null;
    if ([a.E, b.E].some((x) => x === 2499 || x === 250001)) return { value: null, bracket: true };
    const r = a.E / b.E;
    return { value: r, moe: Math.sqrt((a.M ?? 0) ** 2 + r ** 2 * (b.M ?? 0) ** 2) / b.E, num: a.E, den: b.E };
  }
  const N = sumComp(vars, spec.num);
  const Dp = sumComp(vars, spec.den);
  if (!N || !Dp) return null;
  let D = Dp;
  if (spec.denMinus && spec.denMinus.length) {
    const Dm = sumComp(vars, spec.denMinus);
    if (!Dm) return null;
    D = { e: Dp.e - Dm.e, m: Dp.m === null || Dm.m === null ? (Dp.m ?? Dm.m) : Math.sqrt(Dp.m ** 2 + Dm.m ** 2), mp: Dp.mp === null || Dm.mp === null ? (Dp.mp ?? Dm.mp) : Math.sqrt(Dp.mp ** 2 + Dm.mp ** 2) };
  }
  if (!(D.e > 0)) return { zeroDen: true, num: N.e, den: D.e };
  const k = spec.scale ?? 100;
  const moe = N.m === null || D.m === null ? null : k * propMoe(N, D);
  const moeAlt = N.mp === null || D.mp === null ? null : k * propMoe({ e: N.e, m: N.mp }, { e: D.e, m: D.mp });
  return { value: (k * N.e) / D.e, moe, moeAlt, num: N.e, den: D.e };
}
