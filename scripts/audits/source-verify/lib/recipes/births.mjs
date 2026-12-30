// source-verify / lib / recipes / births.mjs
// Fertility proxies from the ACS (nea_births_acs_*, nea_births_acs1_*) declared by scripts/data-pull/vital_births/pull_acs_births.py build_specs(): tables B13002 (+ race iterations),
// B13016, B13014, B13010, B13012, B13015, B13004, B13008; each spec has its label-path selectors (exactly one line per path, resolve()), a scale (100 for shares, 1000 for rates per
// 1,000 women), a minimum universe (min_n: 100 for rates, 30 for shares) and an optional vintage window (min_year / max_year). `--one-year` makes the ACS 1-year twin
// (prefix nea_births_acs1_, 2010-2025 except 2020, state / county / place). The generator's resolve() is run against each vintage's labels.
import { specsFromBridge } from './resolve.mjs';

const BRIDGE = `
import pull_acs_births as b

def build_instances():
    out = []
    for pfx, ds, years, levels in (('nea_births_acs_', 'acs5', list(range(2010, 2025)), None),
                                   ('nea_births_acs1_', 'acs1', [y for y in range(2010, 2026) if y != 2020], ['state', 'county', 'place'])):
        b.PFX = pfx
        b.DATASET = 'acs/' + ds
        for s in b.build_specs():
            yrs = [y for y in years if not (s.get('min_year') and y < s['min_year']) and not (s.get('max_year') and y > s['max_year'])]
            has_den = s['den'] is not None
            def resolve(table, lbls, s=s):
                return b.resolve(s, table, lbls)
            out.append(dict(id=s['id'], table=s['table'], survey=ds, years=yrs, levels=levels, races='both' if s['races'] == 'iter' else 'all',
                            kind='rate' if has_den else 'count', min_den=s['min_n'] if has_den else None, scale=s['scale'], resolve=resolve))
    return out
`;

export const loadBirthsSpecs = () => specsFromBridge({ dir: 'scripts/data-pull/vital_births', bridge: BRIDGE, family: 'births', domain: 'health', generator: 'scripts/data-pull/vital_births/pull_acs_births.py' });
