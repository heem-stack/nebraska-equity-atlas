// source-verify / lib / recipes / econdev.mjs
// Econ-dev broadband / computer series (econdev_acs5_*, econdev_acs1_*) declared as numeric line tables in
// scripts/data-pull/econ_dev/place/06_build_acs_broadband_gaps.py: SPEC5 (ACS 5-year 2017-2024, all five levels, plain tables B28002 / B28005), SPEC1 (ACS 1-year, state / county /
// place, B28002 / B28003 / B28005) and SPEC1_B28009 (persons by race of householder, B28009A-I; the all-race row is the sum of the race-alone tables A..G).
// share = 100 * sum(num lines) / sum(den lines), withheld when the universe is under 100 (MIN_DEN). The tables are imported through python, so the lines are the generator's own.
import { pyJson } from './util.mjs';

const GEN = 'scripts/data-pull/econ_dev/place/06_build_acs_broadband_gaps.py';

export function loadEconDevSpecs() {
  const j = pyJson('scripts/data-pull/econ_dev/place', `import importlib
m = importlib.import_module('06_build_acs_broadband_gaps')
print(json.dumps({'s5': m.SPEC5, 's1': m.SPEC1, 'b': m.SPEC1_B28009, 'y5': m.YEARS5, 'y1': m.YEARS1, 'min_den': m.MIN_DEN}))`);
  const out = [];
  const base = (id, table, survey, years, num, den, mode) => ({ id, family: survey === 'acs1' ? 'econdev1' : 'econdev', domain: 'economics', table, mode, kind: 'rate', unit: 'percent', survey, years: [Math.min(...years), Math.max(...years)], num, den, scale: 100, minDen: j.min_den, _generator: GEN });
  for (const [id, , table, num, den] of j.s5) out.push(base(id, table, 'acs5', j.y5, num, den, 'all'));
  for (const [id, , table, num, den] of j.s1) out.push({ ...base(id, table, 'acs1', j.y1, num, den, 'all'), levels: ['state', 'county', 'place'] });
  for (const [id, , num, den] of j.b) out.push({ ...base(id, 'B28009', 'acs1', j.y1, num, den, 'iter'), levels: ['state', 'county', 'place'] });
  return out;
}
