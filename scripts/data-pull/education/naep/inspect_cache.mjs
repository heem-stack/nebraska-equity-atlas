import { naepCached } from './naep_api.mjs';
import { plan } from './plan.mjs';
const labels = {}; let have = 0, miss = 0, nonarr = 0, emp = 0; const flags = {};
for (const c of plan()) {
  const r = naepCached(c.params); if (!r) { miss++; continue; } have++;
  if (!Array.isArray(r.result)) { nonarr++; continue; } if (!r.result.length) { emp++; continue; }
  for (const x of r.result) {
    const k = x.variable + '|' + x.varValue + '|' + x.varValueLabel; labels[k] = (labels[k] || 0) + 1;
    const f = `${x.isStatDisplayable}|${x.errorFlag}`; flags[f] = (flags[f] || 0) + 1;
  }
}
console.log({ have, miss, nonarr, emp });
console.log(Object.entries(labels).sort().map(([k, v]) => k + ' x' + v).join('\n'));
console.log(JSON.stringify(flags));
