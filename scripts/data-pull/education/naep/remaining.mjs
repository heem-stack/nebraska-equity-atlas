import { naepCached } from './naep_api.mjs';
import { plan } from './plan.mjs';
const rem = plan().filter((c) => !naepCached(c.params));
const by = {}; for (const c of rem) { const k = c.kind + '|' + c.variable; by[k] = (by[k] || 0) + 1; }
console.log(rem.length, JSON.stringify(by));
const subj = {}; for (const c of rem) { const k = c.c.subject + c.c.grade; subj[k] = (subj[k] || 0) + 1; } console.log(JSON.stringify(subj));
