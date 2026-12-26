/**
 * census-verify / lib / white.mjs (pure): the two valid meanings of a 'white' cell in the legacy row files.
 *   H = White alone, NOT Hispanic or Latino (the keeper's definition)   A = White alone, includes Hispanic (Census iteration A)
 * whiteDefinition(served, { H, A }) -> 'H' | 'A' | 'H=A' (both equal the served value, e.g. 0 / 100 / equal counts) | null (neither): a 'white' cell reconciles
 * only when it equals one of them, and the definition is ALWAYS recorded (staged column white_definition). No other letter is ever accepted for 'white'.
 */
const decimals = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
export const equalAtServedPrecision = (served, api) => api !== null && api !== undefined && Number.isFinite(api) && Number.isFinite(served) && Math.abs(served - api) <= 0.5 * Math.pow(10, -decimals(served)) * 1.0001 + 1e-9;   // half a unit of the last served digit = the value rounds to the served one
export function whiteDefinition(served, vals) {
  const h = equalAtServedPrecision(served, vals?.H); const a = equalAtServedPrecision(served, vals?.A);
  return h && a ? 'H=A' : h ? 'H' : a ? 'A' : null;
}
