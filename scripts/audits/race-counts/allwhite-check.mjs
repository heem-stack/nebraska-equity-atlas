// all == white in small places: is it real (a place where nearly everyone is White NH has the same table value) or a copy? Compare the API's own B20017 (all) vs B20017H (White NH) for 2009 places.
import './lib/boot.mjs';
import { pullGroup } from '../census-verify/lib/api.mjs';
const A = await pullGroup(2009, 'acs5', 'B20017', 'place'), H = await pullGroup(2009, 'acs5', 'B20017H', 'place'), W = await pullGroup(2009, 'acs5', 'B20017A', 'place');
let n = 0, eqH = 0, eqA = 0;
for (const [g, r] of A.rows) { const a = r.vars[1]?.E, h = H.rows.get(g)?.vars[1]?.E, w = W.rows.get(g)?.vars[1]?.E; if (a == null || h == null) continue; n++; if (a === h) eqH++; if (a === w) eqA++; }
console.log(JSON.stringify({ status: [A.status, H.status, W.status], places_with_both: n, api_all_equals_whiteNH: eqH, api_all_equals_whiteAlone: eqA }));
