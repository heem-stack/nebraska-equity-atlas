// all == white in vital_births ACS place files: is it in the API itself? B13002 (women with a birth in the past 12 months) all vs iteration H (White alone, not Hispanic), places 2011.
import './lib/boot.mjs';
import { pullGroup } from '../census-verify/lib/api.mjs';
const out = {};
for (const y of [2011, 2013, 2015]) {
  const A = await pullGroup(y, 'acs5', 'B13002', 'place'), H = await pullGroup(y, 'acs5', 'B13002H', 'place');
  let n = 0, eq = 0; for (const [g, r] of A.rows) { const a = r.vars[2]?.E, h = H.rows.get(g)?.vars[2]?.E; if (a == null || h == null || a === 0) continue; n++; if (a === h) eq++; }
  out[y] = { status: [A.status, H.status], places_with_births: n, all_equals_whiteNH: eq, pct: n ? +(100 * eq / n).toFixed(1) : null };
}
console.log(JSON.stringify(out));
