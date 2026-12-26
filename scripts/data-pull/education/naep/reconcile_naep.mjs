// Internal-consistency reconciliation of the NAEP numbers (offline, from the cached API responses).
//  R1  achievement levels partition the students: ALC:BB + ALD:BA + ALD:PR + ALC:AD = 100 within a group
//  R2  cumulative = sum of discrete: ALC:AB = ALD:BA+ALD:PR+ALC:AD ; ALC:AP = ALD:PR+ALC:AD ; ALC:AB = 100 - ALC:BB
//  R3  population shares (RP:RP) of a variable's categories sum to 100 (displayable categories sum to <= 100)
//  R4  all-student mean = share-weighted mean of the group means (exact when every group is displayable; otherwise within the bound the suppressed share allows)
import fs from 'node:fs';
import { naepCached } from './naep_api.mjs';
import { plan } from './plan.mjs';
const res = { R1: { n: 0, bad: [] }, R2: { n: 0, bad: [] }, R3: { n: 0, bad: [] }, R4: { n: 0, exact: 0, within_bound: 0, bad: [] } };
const get = (c) => { const b = naepCached(c.params); return b && Array.isArray(b.result) ? b.result : []; };
const calls = plan();
const byCell = new Map();
for (const c of calls) { if (c.kind !== 'main') continue; const k = [c.c.subject, c.c.scale, c.c.grade, c.c.ys].join('|'); (byCell.get(k) ?? byCell.set(k, {}).get(k))[c.variable] = get(c); }
for (const [cell, vars] of byCell) {
  for (const jur of ['NE', 'NP']) {
    for (const v of Object.keys(vars)) {
      const recs = vars[v].filter((x) => x.jurisdiction === jur);
      const g = {}; for (const x of recs) { (g[x.varValue] ??= {})[x.stattype] = x; }
      let shareSum = 0, shareN = 0, anyShare = false;
      const items = [];
      for (const [vv, st] of Object.entries(g)) {
        const ok = (s) => st[s] && st[s].isStatDisplayable === 1 && st[s].value !== 999 ? st[s].value : null;
        const bb = ok('ALC:BB'), ba = ok('ALD:BA'), pr = ok('ALD:PR'), ad = ok('ALC:AD'), ab = ok('ALC:AB'), ap = ok('ALC:AP');
        if ([bb, ba, pr, ad].every((x) => x !== null)) { res.R1.n++; const s = bb + ba + pr + ad; if (Math.abs(s - 100) > 0.01) res.R1.bad.push({ cell, jur, v, vv, s }); }
        if (ab !== null && ba !== null && pr !== null && ad !== null) { res.R2.n++; if (Math.abs(ab - (ba + pr + ad)) > 0.01) res.R2.bad.push({ cell, jur, v, vv, ab, sum: ba + pr + ad }); }
        if (ap !== null && pr !== null && ad !== null) { res.R2.n++; if (Math.abs(ap - (pr + ad)) > 0.01) res.R2.bad.push({ cell, jur, v, vv, ap, sum: pr + ad }); }
        if (ab !== null && bb !== null) { res.R2.n++; if (Math.abs(ab + bb - 100) > 0.01) res.R2.bad.push({ cell, jur, v, vv, ab, bb }); }
        const rp = ok('RP:RP'); if (rp !== null) { shareSum += rp; shareN++; }
        if (st['RP:RP']) anyShare = true;
        items.push({ vv, rp, mn: ok('MN:MN'), rpFlag: st['RP:RP']?.isStatDisplayable });
      }
      if (v !== 'TOTAL' && anyShare) {
        res.R3.n++; const allDisp = items.every((i) => i.rp !== null);
        if (shareSum > 100.05 || (allDisp && Math.abs(shareSum - 100) > 0.05)) res.R3.bad.push({ cell, jur, v, shareSum, allDisp });
        // R4
        const tot = (vars.TOTAL ?? []).find((x) => x.jurisdiction === jur && x.stattype === 'MN:MN' && x.isStatDisplayable === 1);
        if (tot && ['SDRACE', 'GENDER', 'IEP', 'LEP'].includes(v)) {
          const have = items.filter((i) => i.rp !== null && i.mn !== null);
          if (!have.length) continue;
          const w = have.reduce((a, i) => a + i.rp, 0);
          const wm = have.reduce((a, i) => a + i.rp * i.mn, 0);
          const rest = 100 - w;
          const lo = (wm + rest * 100) / 100, hi = (wm + rest * 400) / 100; // loose: unknown groups anywhere in 100..400 scale range
          const est = wm / 100 + (rest > 0 ? rest * (wm / w) / 100 : 0);
          res.R4.n++;
          if (rest < 0.05) { res.R4.exact++; if (Math.abs(wm / 100 - tot.value) > 0.6) res.R4.bad.push({ cell, jur, v, total: tot.value, weighted: wm / 100, rest }); }
          else { const tol = 0.6 + rest * 0.4; if (Math.abs(est - tot.value) <= tol) res.R4.within_bound++; else res.R4.bad.push({ cell, jur, v, total: tot.value, est, rest, tol }); }
        }
      }
    }
  }
}
const sum = Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { n: v.n, bad: v.bad.length, ...(k === 'R4' ? { exact: v.exact, within_bound: v.within_bound } : {}) }]));
console.log(JSON.stringify(sum));
for (const k of Object.keys(res)) console.log(k, JSON.stringify(res[k].bad.slice(0, 6)));
fs.writeFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/reconcile_result.json', JSON.stringify({ summary: sum, bad: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.bad])) }, null, 1));
