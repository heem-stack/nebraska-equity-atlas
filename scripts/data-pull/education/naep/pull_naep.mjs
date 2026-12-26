// Network step: executes the call plan; every response is cached (shared cache), re-runs are free.
import { naep, naepCached } from './naep_api.mjs';
import { plan } from './plan.mjs';
const all = plan();
// main/cross (race, gender, lunch, ...) first, subscales last; skip what is already cached
const pr = (c) => (c.kind === 'sub' ? 1 : 0);
const calls = all.map((c, i) => ({ c, i })).sort((a, b) => pr(a.c) - pr(b.c) || a.i - b.i).map((x) => x.c);
if (process.argv[2] === "rev") calls.reverse();
console.log('planned calls', calls.length);
let n = 0, empty = 0, err = 0; const t0 = Date.now();
for (const c of calls) {
  let r;
  if (naepCached(c.params)) { n++; continue; }
  try { r = await naep(c.params); } catch (e) { err++; console.log('ERR', JSON.stringify(c.params).slice(0, 150), String(e).slice(0, 100)); continue; }
  if (!Array.isArray(r.result)) {
    // whole-call failure (HTTP 400 style message): split statistics into singles, results go to cache one by one
    const ss = c.stats.split(',');
    for (const s of ss) { try { await naep({ ...c.params, stattype: s }); } catch { err++; } }
  } else if (!r.result.length) empty++;
  n++;
  if (n % 100 === 0) console.log(n, 'of', calls.length, 'empty', empty, 'err', err, Math.round((Date.now() - t0) / 1000) + 's');
}
console.log('DONE', n, 'empty', empty, 'err', err, Math.round((Date.now() - t0) / 1000) + 's');
