// source-verify / lib / recipes / resolve.mjs: turn a generator's declared instances (from a Python bridge) into census-verify style specs with the lines the
// generator itself resolves for every vintage (`linesByYear`). Labels come from the verifier's cache (read-through: a table-vintage never fetched is fetched once, no key needed).
import { groupLabels } from '../backends/acs.mjs';
import { openBridge } from './bridge.mjs';

const pad = (n) => String(n).padStart(3, '0');
const lineOf = (v) => Number(String(v).match(/_(\d{3})E$/)[1]);

/**
 * bridge instance: { id, table, survey, years[], levels|null, races: 'all' | 'both' | 'iter_only', kind: 'rate'|'count', min_den, scale }
 * -> specs: mode 'all' on the plain table and/or mode 'iter' on the race-iteration tables (labels read from the H table; the layout is the same for every letter)
 */
export async function specsFromBridge({ dir, bridge, family, domain, generator }) {
  const b = openBridge({ dir, bridge });
  const out = [];
  try {
    const insts = await b.list();
    for (let i = 0; i < insts.length; i++) {
      const inst = insts[i];
      const modes = inst.races === 'iter_only' ? ['iter'] : inst.races === 'both' ? ['all', 'iter'] : ['all'];
      for (const mode of modes) {
        const tname = mode === 'iter' ? inst.table + 'H' : inst.table;
        const linesByYear = {};
        for (const year of inst.years) {
          const L = await groupLabels(year, inst.survey, tname);
          if (L.status !== 'ok') continue;   // the vintage does not publish the table: the generator skips it too
          const labels = {};
          for (const [n, l] of Object.entries(L.labels)) labels[`${tname}_${pad(n)}E`] = 'Estimate!!' + String(l).replace(/\|/g, '!!');
          const r = await b.resolve(i, tname, labels);
          if (r.error || !r.num || !r.num.length) continue;   // layout not found: the generator skips this vintage ("variables not found")
          linesByYear[year] = inst.kind === 'count' ? { vars: r.num.map(lineOf) } : { num: r.num.map(lineOf), den: (r.den || []).map(lineOf) };
        }
        const ys = Object.keys(linesByYear).map(Number).sort((x, y) => x - y);
        if (!ys.length) continue;
        const spec = { id: inst.id, family, domain, table: inst.table, mode, kind: inst.kind, unit: inst.kind === 'count' ? 'count' : 'percent', survey: inst.survey, linesByYear, _generator: generator };
        if (inst.kind === 'rate') spec.scale = inst.scale ?? 100;
        if (inst.min_den) spec.minDen = inst.min_den;
        if (inst.levels) spec.levels = inst.levels;
        out.push(spec);
      }
    }
  } finally { b.close(); }
  return out;
}
