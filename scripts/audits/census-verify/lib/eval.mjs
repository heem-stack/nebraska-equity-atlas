/**
 * census-verify / lib / eval.mjs  (pure functions, no I/O)
 * Independent re-implementation of the ACS arithmetic used to produce the API-side truth.
 * It deliberately does NOT import the pipeline's evalIndicator: the harness is a second implementation.
 *
 * vars: { [lineNumber]: { E: number|null, M: number|null, EA?: string } }   (E/M already sentinel-cleaned)
 */

/** Census sentinel / annotation codes that must never be served as a real number. */
export const SENTINELS = [-666666666, -555555555, -333333333, -222222222, -999999999, -888888888, -777777777, -111111111];
export const isSentinel = (n) => typeof n === 'number' && (SENTINELS.includes(n) || n <= -100000000);

/** Raw API cell -> number | null (sentinels and blanks become null). Also reports whether the cell was a sentinel. */
export function cell(raw) {
  if (raw === null || raw === undefined || raw === '') return { v: null, sentinel: false };
  const n = Number(raw);
  if (Number.isNaN(n)) return { v: null, sentinel: false };
  if (isSentinel(n)) return { v: null, sentinel: true, code: n };
  return { v: n, sentinel: false };
}

function sumComp(vars, lines) {
  let e = 0, m2 = 0;
  for (const n of lines) {
    const v = vars[n];
    if (!v || v.E === null || v.E === undefined) return null;
    e += v.E;
    m2 += (v.M ?? 0) ** 2;
  }
  return { e, m: Math.sqrt(m2) };
}

/** Census-published formula for the MOE of a proportion (falls back to the ratio formula when the radicand is negative). */
export function propMoe(N, D) {
  const p = N.e / D.e;
  const rad = N.m ** 2 - p ** 2 * D.m ** 2;
  return (rad >= 0 ? Math.sqrt(rad) : Math.sqrt(N.m ** 2 + p ** 2 * D.m ** 2)) / D.e;
}

/**
 * spec: { kind: 'rate'|'count'|'median', num?:[], den?:[], denMinus?:[], vars?:[], var?:number, scale?: 100 }
 * returns { value, moe, num, den, zeroDen?, coded? } | null (a needed cell is null).
 */
export function evaluate(spec, vars) {
  if (spec.kind === 'count') {
    const s = sumComp(vars, spec.vars);
    return s ? { value: s.e, moe: s.m, num: null, den: null } : null;
  }
  if (spec.kind === 'median') {
    const v = vars[spec.var];
    if (!v || v.E === null || v.E === undefined) return null;
    const coded = typeof v.EA === 'string' && /^[\d,.]+[+-]$/.test(v.EA.trim()) ? (v.EA.trim().endsWith('+') ? 'top_coded' : 'bottom_coded') : null;
    return { value: v.E, moe: v.M ?? null, num: null, den: null, coded };
  }
  if (spec.kind === 'ratio') {
    // ratio of two published medians (e.g. female / male full-time year-round earnings); undefined when either median is a bracket edge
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
    D = { e: Dp.e - Dm.e, m: Math.sqrt(Dp.m ** 2 + Dm.m ** 2) };
  }
  if (!(D.e > 0)) return { zeroDen: true, num: N.e, den: D.e };
  const k = spec.scale ?? 100;
  return { value: (k * N.e) / D.e, moe: k * propMoe(N, D), num: N.e, den: D.e };
}

/** Sum several records' variable maps line by line (used for the all-race = sum of race-alone tables A..G check). */
export function sumVars(list, lines) {
  const out = {};
  for (const n of lines) {
    let e = 0, m2 = 0, ok = true;
    for (const rec of list) {
      const v = rec && rec[n];
      if (!v || v.E === null || v.E === undefined) { ok = false; break; }
      e += v.E; m2 += (v.M ?? 0) ** 2;
    }
    out[n] = ok ? { E: e, M: Math.sqrt(m2) } : { E: null, M: null };
  }
  return out;
}

/** All line numbers an evaluate() spec touches. */
export function linesOf(spec) {
  if (spec.kind === 'count') return [...new Set(spec.vars)];
  if (spec.kind === 'median') return [spec.var];
  if (spec.kind === 'ratio') return [spec.num[0], spec.den[0]];
  return [...new Set([...spec.num, ...spec.den, ...(spec.denMinus || [])])];
}
