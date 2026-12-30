// source-verify / lib / recipes / hi.mjs
// Health-insurance ACS series (nea_hi_acs_*, nea_hi_acs1_*) declared by scripts/data-pull/medicaid/pull_acs_hi.py (build_specs(): label-path predicates over the C27004-C27009,
// B27010, C27016, C27018, B27020, B27011, B27015 tables) and pull_acs_ext.py (ACS 1-year twins 2010-2025 except 2020, legacy age-18 cuts 2012-2016, C27001 race iterations).
// The generator's own predicates are run against each vintage's labels (py_worker.py) and the lines they select are recorded. share = 100 * sum(num) / sum(den), withheld
// below 100 people (min_den); count series are the sum of the numerator lines.
import { specsFromBridge } from './resolve.mjs';

const BRIDGE = `
import re
import pull_acs_hi as a
import pull_acs_ext as e

Y5 = list(range(2010, 2025))
Y1 = [y for y in range(2010, 2026) if y != 2020]
L1 = ['state', 'county', 'place']

def inst(s, survey, years, levels, races, sid=None):
    def resolve(table, lbls, s=s):
        numv = a.vars_where(lbls, table, s['num'])
        denv = a.vars_where(lbls, table, s['den']) if s.get('den') is not None else None
        if not numv or (s.get('den') is not None and not denv):
            raise KeyError('variables not found for this vintage')
        return numv, denv
    has_den = s.get('den') is not None
    return dict(id=sid or s['id'], table=s['table'], survey=survey, years=years, levels=levels, races=races, kind='rate' if has_den else 'count',
                min_den=(s.get('min_den') or None) if has_den else None, scale=100.0, resolve=resolve)

def build_instances():
    out = []
    for s in a.build_specs():
        out.append(inst(s, 'acs5', Y5, None, 'all'))
    for s in e.legacy_specs():
        out.append(inst(s, 'acs5', list(range(2012, 2017)), None, 'all'))
    for s in e.c27001_specs('nea_hi_acs_', True):
        if re.search(r'_(18_64|under18)_pct$', s['id']):
            out.append(inst(s, 'acs5', list(range(2012, 2017)), None, 'iter_only'))
    for s in a.build_specs() + e.legacy_specs():
        sid = s['id'].replace(a.PFX, 'nea_hi_acs1_', 1)
        if sid == 'nea_hi_acs1_uninsured_emp_employed_pct':
            continue
        out.append(inst(s, 'acs1', Y1, L1, 'all', sid))
    for s in e.c27001_specs('nea_hi_acs1_', True):
        out.append(inst(s, 'acs1', Y1, L1, 'iter_only'))
    return out
`;

export const loadHiSpecs = () => specsFromBridge({ dir: 'scripts/data-pull/medicaid', bridge: BRIDGE, family: 'hi', domain: 'health_insurance', generator: 'scripts/data-pull/medicaid/pull_acs_hi.py + pull_acs_ext.py' });
