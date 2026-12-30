// source-verify / lib / recipes / disability.mjs
// ACS disability series of the demographics / health topics, declared in scripts/data-pull/disability/acs_specs.py (build()): B18102-B18107, B18135, B18140,
// C18108, C18120, C18121, C18130, C18131. All races combined (the ACS publishes no race breakdown of these tables), ACS 5-year, label-selected lines.
// The generator's own label regexes are translated, never copied. Rule from acs_pull.py: share = 100 * sum(num) / sum(den), withheld (low_n) when the denominator is
// under 100, medians (B18140) published as is; B18135 exists from vintage 2017 (the 2015-2016 age bands are a different series and are not pulled).
import { pyJson, pyLabelRx } from './util.mjs';

const GEN = 'scripts/data-pull/disability/acs_specs.py';

export function loadDisabilitySpecs() {
  const list = pyJson('scripts/data-pull/disability', `import acs_specs
print(json.dumps([{k: s.get(k) for k in ('id', 'table', 'num', 'den', 'median', 'unit')} for s in acs_specs.build()]))`);
  return list.map((s) => {
    const base = { id: s.id, family: 'dis', domain: '', table: s.table, mode: 'all', survey: 'acs5', _generator: GEN };
    if (s.table === 'B18135') base.years = [2017, 2100];
    if (s.median) return { ...base, kind: 'median', unit: s.unit, varRx: pyLabelRx(s.num[0]) };
    return { ...base, kind: 'rate', unit: 'percent', num: s.num.map(pyLabelRx), den: s.den.map(pyLabelRx), scale: 100 };
  });
}
