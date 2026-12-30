// source-verify / lib / recipes / workforce.mjs
// Workforce ACS series (wf_acs_*, commute, labor-force) declared in scripts/data-pull/workforce_jobs/acs/specs.py (build_specs()): every measure is a share
// = 100 * sum(numerator cells) / sum(denominator cells) of one ACS table; cells are located by LABEL PATH selectors (regexes per path segment, an exact count n of
// matching lines), a set is either race-iterated (table + letter B..I) or all-race (the plain table). pull.py withholds the cell when the denominator is under
// `min_den` (small_denominator). The ACS 1-year twin (`<id>_1yr`, /acs/acs1, state / county / place, B23001 not published) is declared by pull.py main().
import { pyJson } from './util.mjs';

const GEN = 'scripts/data-pull/workforce_jobs/acs/specs.py';
const item = ([regexes, n]) => ({ path: regexes, n });
const window = (years) => {
  if (!years) return undefined;
  const ys = [...years].sort((a, b) => a - b);
  if (ys[ys.length - 1] - ys[0] + 1 !== ys.length) throw new Error('workforce spec years are not contiguous: ' + years.join(','));
  return [ys[0], ys[ys.length - 1]];
};

export function loadWorkforceSpecs() {
  const list = pyJson('scripts/data-pull/workforce_jobs/acs', `import specs
out = []
for s in specs.build_specs():
    out.append({'id': s['id'], 'min_den': s['min_den'], 'sets': [{'table': st['table'], 'iter': st['iter'], 'races': st['races'], 'num': st['num'], 'den': st['den'], 'years': st.get('years')} for st in s['sets']]})
print(json.dumps(out))`);
  const out = [];
  for (const s of list) {
    for (const st of s.sets) {
      const base = {
        id: s.id, family: 'wf', domain: 'workforce', table: st.table, mode: st.iter ? 'iter' : 'all', kind: 'rate', unit: 'percent', survey: 'acs5',
        num: st.num.map(item), den: st.den.map(item), scale: 100, minDen: s.min_den, _generator: GEN,
      };
      const w = window(st.years);
      if (w) base.years = w;
      out.push(base);
      if (st.table !== 'B23001') out.push({ ...base, id: s.id + '_1yr', family: 'wf1', survey: 'acs1', levels: ['state', 'county', 'place'] });
    }
  }
  return out;
}
