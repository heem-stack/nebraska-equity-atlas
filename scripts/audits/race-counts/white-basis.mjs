import './lib/boot.mjs';
import { pullGroup } from '../census-verify/lib/api.mjs';
import { servedRows } from './lib/engine.mjs';
const B = await pullGroup(2024, 'acs5', 'B02001', 'zcta'), N = await pullGroup(2024, 'acs5', 'B03002', 'zcta');
const t = { alone_only: 0, nh_only: 0, both: 0, neither: 0 }; const ex = [];
for await (const r of servedRows('zcta', '2024', new Set(['acs_racial_composition_zcta']))) {
  if (r.race !== 'white' || r.value === null) continue;
  const a = B.rows.get(r.gid)?.vars, n = N.rows.get(r.gid)?.vars; if (!a || !a[1].E) continue;
  const pa = 100 * a[2].E / a[1].E, pn = 100 * n[3].E / n[1].E;
  const ma = Math.abs(r.value - pa) <= 0.0101, mn = Math.abs(r.value - pn) <= 0.0101;
  if (ma && mn) t.both++; else if (ma) t.alone_only++; else if (mn) t.nh_only++; else { t.neither++; if (ex.length < 3) ex.push([r.gid, r.value, pa, pn]); }
}
console.log(JSON.stringify(t), JSON.stringify(ex));
