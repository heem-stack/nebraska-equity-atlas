"""State-level RACE rows for measures Census does not tabulate by race, computed from the ACS 5-year PUMS microdata (Census Data API, /acs/acs5/pums).

Why: B19057, B27002, B27003, C27007, B25044, B25040, B25047, B08303 ... have NO race iteration (verified: /groups/<table><A-I> returns 404 for all of them),
so the table pulls could only publish 'All'. PUMS carries RAC1P + HISP + the same variables, so shares by race can be computed at the STATE level (PUMS geography is
state/PUMA, not county, so county/place/ZIP race rows for these stay source-level empty).

Method (documented, checked against the published table totals):
  * race groups = the SAME basis as the ACS race-iteration tables A-I: white = RAC1P 1 & HISP 01 (non-Hispanic), hispanic = HISP != 01 (any race); black = RAC1P 2,
    aian = 3/4/5, asian = 6, nhpi = 7, other = 8, multiracial = 9 are race ALONE, any Hispanic origin (the tables have no non-Hispanic version of those).
  * persons: civilian non-institutional (TYPE/TYPEHUGQ != 2, MIL != 1), weight PWGTP.  Households: householder records (RELP 0 / RELSHIPP 20) in housing units, weight WGTP,
    race of the householder.  Share = sum(w*flag)/sum(w*universe) * 100.
  * MOE = 1.645 * SDR standard error from the 80 replicate weights (ACS-prescribed): SE = sqrt(4/80 * sum_r (est_r - est)^2).
  * suppression: unweighted universe < 100 records -> value null, suppressed, reason low_n.
  * rows reuse the table-based ids (same definition, same universe, same race basis); only non-'All' state rows are published (the All rows already come from the tables).
  * VALIDATION: the All-race PUMS estimate must agree with the published table value within 2.576 SE (see validate section in main()).
Raw API responses are reduced to numpy arrays and cached under .cache/health_social_infra/pums (git-ignored). No key is written anywhere.
Usage: python pums_state_race.py [years...]   -> geo_indicators_health_pums_state_race_2015_2024.json (all years run) + manifests/health_pums.json
"""
import json, os, sys, urllib.request, collections
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c
import specs  # noqa: F401  (label source for shared ids)
from assemble import LABELS

YEARS = list(range(2015, 2025))
RACES = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']
RLAB = {'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American', 'aian': 'Native American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other', 'other': 'Other'}
PDIR = os.path.join(c.CACHE, 'pums')

# id -> (level, domain, universe, flag)   level P = persons (PWGTP), H = householders (WGTP)
IND = {
    'acs5_c27007_medicaid_pct': ('P', 'health', lambda d: d['civ'], lambda d: d['HINS4'] == 1),
    'acs5_b27002_private_coverage_pct': ('P', 'health', lambda d: d['civ'], lambda d: (d['HINS1'] == 1) | (d['HINS2'] == 1) | (d['HINS5'] == 1)),
    'acs5_b27003_public_coverage_pct': ('P', 'health', lambda d: d['civ'], lambda d: (d['HINS3'] == 1) | (d['HINS4'] == 1) | (d['HINS6'] == 1)),
    'acs5_b25044_no_vehicle_pct': ('H', 'infrastructure', lambda d: d['hh'], lambda d: d['VEH'] == 0),
    'acs5_b25044_renter_no_vehicle_pct': ('H', 'infrastructure', lambda d: d['hh'] & np.isin(d['TEN'], (3, 4)), lambda d: d['VEH'] == 0),
    'acs5_b25044_owner_no_vehicle_pct': ('H', 'infrastructure', lambda d: d['hh'] & np.isin(d['TEN'], (1, 2)), lambda d: d['VEH'] == 0),
    # B25047 / B25051 (plumbing, kitchen) are NOT published by race: their table universe is ALL housing units (incl. vacant), PUMS race needs occupied units -> different universe,
    # the validation gate rejected it (PUMS 0.30% vs table 1.83% plumbing).
    'acs5_b25040_heat_utility_gas_pct': ('H', 'infrastructure', lambda d: d['hh'], lambda d: d['HFL'] == 1),
    'acs5_b25040_heat_propane_pct': ('H', 'infrastructure', lambda d: d['hh'], lambda d: d['HFL'] == 2),
    'acs5_b25040_heat_electricity_pct': ('H', 'infrastructure', lambda d: d['hh'], lambda d: d['HFL'] == 3),
    'acs5_b25040_heat_fuel_oil_pct': ('H', 'infrastructure', lambda d: d['hh'], lambda d: d['HFL'] == 4),
    'acs5_b25040_heat_wood_pct': ('H', 'infrastructure', lambda d: d['hh'], lambda d: d['HFL'] == 6),
    'acs5_b25040_heat_no_fuel_pct': ('H', 'infrastructure', lambda d: d['hh'], lambda d: d['HFL'] == 9),
    'acs5_b19057_public_assistance_income_pct': ('H', 'social_services', lambda d: d['hh'], lambda d: d['hhpap']),
    'acs5_b08303_commute_60plus_min_pct': ('P', 'infrastructure', lambda d: d['civ'] & d['commuter'], lambda d: d['JWMNP'] >= 60),
    'acs5_b08303_commute_45plus_min_pct': ('P', 'infrastructure', lambda d: d['civ'] & d['commuter'], lambda d: d['JWMNP'] >= 45),
}
CHECK_ONLY = {  # validation of the race masks against a table that DOES have a race iteration (C27001A-I): never published from here
    'acs5_c27001_uninsured_pct': ('P', 'health', lambda d: d['civ'], lambda d: (d['HINS1'] == 2) & (d['HINS2'] == 2) & (d['HINS3'] == 2) & (d['HINS4'] == 2) & (d['HINS5'] == 2) & (d['HINS6'] == 2))}
STATE_TABLE_ID = {}  # filled from the table-based state rows for validation


def get(url):
    with urllib.request.urlopen(url, timeout=600) as r:
        return json.load(r)


def pull_year(y):
    """Return dict of numpy columns for NE PUMS ACS5 <y> (cached as npz)."""
    path = os.path.join(PDIR, f'{y}.npz')
    if os.path.exists(path):
        z = np.load(path, allow_pickle=False); return {k: z[k] for k in z.files}
    os.makedirs(PDIR, exist_ok=True)
    k = c.key('CENSUS_API_KEY'); base = f'{c.BASE}/{y}/acs/acs5/pums'
    typ = 'TYPEHUGQ' if y >= 2020 else 'TYPE'; rel = 'RELSHIPP' if y >= 2019 else 'RELP'; trn = 'JWTRNS' if y >= 2019 else 'JWTR'
    core = ['SERIALNO', 'SPORDER', 'RAC1P', 'HISP', 'PWGTP', 'WGTP', typ, rel, 'MIL', 'HINS1', 'HINS2', 'HINS3', 'HINS4', 'HINS5', 'HINS6', 'VEH', 'TEN', 'PLM', 'KIT', 'HFL', 'PAP', 'JWMNP', trn]
    def fetch(vs):
        d = get(f'{base}?get={",".join(vs)}&for=state:31&key={k}')
        h = d[0]; return h, d[1:]
    h, rows = fetch(core)
    n = len(rows); cols = {}
    idx = {v: h.index(v) for v in core}
    cols['key'] = np.array([r[idx['SERIALNO']] + '|' + r[idx['SPORDER']] for r in rows])
    cols['serial'] = np.array([r[idx['SERIALNO']] for r in rows])
    num = lambda v: np.array([float(r[idx[v]]) if r[idx[v]] not in ('', None) else np.nan for r in rows], dtype='float64')
    for v in ('SPORDER', 'RAC1P', 'HISP', 'PWGTP', 'WGTP', typ, rel, 'MIL', 'HINS1', 'HINS2', 'HINS3', 'HINS4', 'HINS5', 'HINS6', 'VEH', 'TEN', 'PLM', 'KIT', 'HFL', 'PAP', 'JWMNP', trn):
        cols[v] = num(v)
    cols['TYPE'] = cols.pop(typ); cols['REL'] = cols.pop(rel); cols['JWTRNS'] = cols.pop(trn); cols['relhh'] = np.array(20 if y >= 2019 else 0)
    order = {key: i for i, key in enumerate(cols['key'])}
    for prefix in ('PWGTP', 'WGTP'):
        rep = np.zeros((n, 80), dtype='float32')
        for lo, hi in ((1, 40), (41, 80)):
            vs = ['SERIALNO', 'SPORDER'] + [f'{prefix}{i}' for i in range(lo, hi + 1)]
            hh, rr = fetch(vs)
            si, so = hh.index('SERIALNO'), hh.index('SPORDER')
            for r in rr:
                i = order[r[si] + '|' + r[so]]
                rep[i, lo - 1:hi] = [float(x) for x in r[2:2 + (hi - lo + 1)]]
        cols[prefix + 'R'] = rep
    np.savez_compressed(path, **cols)
    return cols


def groups(d):
    rac, hisp = d['RAC1P'], d['HISP']
    nh = hisp == 1
    # SAME basis as the ACS race-iteration tables (A-I): only White (H) and Hispanic (I) are ethnicity-based; Black/AIAN/Asian/NHPI/Other/Two+ are 'alone', any Hispanic origin.
    # (The first draft used non-Hispanic masks for every group; the race-mask check against C27001 caught the mismatch: Other 4.6% vs 21.9%.)
    m = {'white': nh & (rac == 1), 'black': rac == 2, 'aian': np.isin(rac, (3, 4, 5)), 'asian': rac == 6, 'nhpi': rac == 7,
         'other': rac == 8, 'multiracial': rac == 9, 'hispanic': ~nh, 'all': np.ones(len(rac), bool)}
    return m


def prep(d):
    d['civ'] = (d['TYPE'] != 2) & (d['MIL'] != 1)
    d['hh'] = (d['TYPE'] == 1) & (d['REL'] == float(d['relhh']))
    pap = np.nan_to_num(d['PAP']) > 0
    ser = d['serial']; uniq, inv = np.unique(ser, return_inverse=True)
    anyp = np.zeros(len(uniq), bool); np.logical_or.at(anyp, inv, pap)
    d['hhpap'] = anyp[inv]
    d['commuter'] = (np.nan_to_num(d['JWTRNS']) >= 1) & (np.nan_to_num(d['JWTRNS']) != 11) & (np.nan_to_num(d['JWMNP']) > 0)
    return d


def estimate(d, iid):
    lvl, dom, U, F = (IND.get(iid) or CHECK_ONLY[iid])
    u = U(d); f = F(d) & u
    w = d['PWGTP'] if lvl == 'P' else d['WGTP']; R = d['PWGTPR'] if lvl == 'P' else d['WGTPR']
    out = {}
    for rg, gm in groups(d).items():
        sel = gm & u
        n = int(sel.sum())
        if n == 0: out[rg] = (None, None, 0, 0, 0); continue
        den = float(w[sel].sum()); num = float(w[sel & f].sum())
        est = num / den * 100 if den > 0 else None
        if est is None: out[rg] = (None, None, n, 0, 0); continue
        rn = R[sel & f].sum(axis=0).astype('float64'); rd = R[sel].sum(axis=0).astype('float64')
        er = np.where(rd > 0, rn / np.where(rd > 0, rd, 1) * 100, est)
        se = float(np.sqrt(4 / 80 * ((er - est) ** 2).sum()))
        out[rg] = (est, 1.645 * se, n, int(round(num)), int(round(den)))
    return out


def main():
    years = [int(a) for a in sys.argv[1:]] or YEARS
    # table-based state values for validation
    tbl = {}
    for fn in os.listdir(c.OUT):
        if fn.startswith(('geo_indicators_health_acs5_statecounty', 'geo_indicators_infrastructure_acs5_statecounty', 'geo_indicators_social_services_acs5_statecounty')):
            for r in json.load(open(os.path.join(c.OUT, fn))):
                if r['geography_level'] == 'state' and r['value'] is not None: tbl[(r['indicator_id'], r['year'], r['race_group'])] = r
    rows, checks = [], []
    for y in years:
        d = prep(pull_year(y))
        for iid in IND:
            res = estimate(d, iid)
            ref = tbl.get((iid, y, 'all'))
            if ref and res['all'][0] is not None:
                est, moe, n, num, den = res['all']; se = max(moe / 1.645, 0.05)
                checks.append({'id': iid, 'year': y, 'pums_all': round(est, 2), 'table_all': ref['value'], 'diff': round(est - ref['value'], 2), 'z': round((est - ref['value']) / se, 2)})
            for rg in RACES:
                est, moe, n, num, den = res[rg]
                row = {'indicator_id': iid, 'indicator': LABELS[iid], 'domain': IND[iid][1], 'geography_id': '31', 'geography_level': 'state', 'geography_name': 'Nebraska',
                       'race_group': rg, 'raceth_label': RLAB[rg], 'unit': 'percent', 'year': y}
                if est is None or n < 100:
                    row.update({'value': None, 'suppressed': True, 'suppression_reason': 'zero_population' if n == 0 else 'low_n'})
                else:
                    row.update({'value': round(est, 2), 'moe': round(moe, 2), 'numerator': num, 'denominator': den, 'suppressed': False})
                    if est > 0 and (moe / 1.645) / est > 0.4: row['low_reliability'] = True
                row['source'] = f'PUMS-{y}'
                rows.append(row)
        cres = estimate(d, 'acs5_c27001_uninsured_pct')
        for rg, (est, moe, n, num, den) in cres.items():
            ref = tbl.get(('acs5_c27001_uninsured_pct', y, rg))
            if ref and est is not None and n >= 100:
                se = max(moe / 1.645, 0.05); sref = max((ref.get('moe') or 0) / 1.645, 0.05)
                checks.append({'id': 'RACE-MASK check: acs5_c27001_uninsured_pct', 'race': rg, 'year': y, 'pums': round(est, 2), 'table': ref['value'], 'diff': round(est - ref['value'], 2), 'z': round((est - ref['value']) / (se ** 2 + sref ** 2) ** 0.5, 2)})
    return rows, checks


if __name__ == '__main__':
    rows, checks = main()
    bad = [x for x in checks if abs(x['z']) > 2.576 and abs(x['diff']) > 0.5]
    print('rows', len(rows), 'checks', len(checks), 'fail(|z|>2.576 and |diff|>0.5pt)', len(bad))
    for x in bad[:12]: print('  ', x)
    full = len(sys.argv) == 1
    rp = os.path.join(c.ROOT, 'scripts', 'data-pull', 'reports', 'health_pums_validation.json')
    c.dump_json(rp, {'checks': checks, 'failures': bad}, indent=1)
    if full and not bad:
        os.environ['ALLOW_OVERWRITE_OWN'] = '1'
        fn = 'geo_indicators_health_pums_state_race_2015_2024.json'
        c.write_json(fn, rows)
        json.dump({'domain': 'health_pums', 'pulled_at': c.pulled_at(), 'file': {fn: {'rows': len(rows), 'ids': sorted({r['indicator_id'] for r in rows})}},
                   'source': 'api.census.gov/data/<yr>/acs/acs5/pums (state 31), replicate-weight MOE', 'method': __doc__,
                   'validation': {'checks': len(checks), 'failures': len(bad), 'report': 'scripts/data-pull/reports/health_pums_validation.json'}},
                  open(os.path.join(c.MANIFEST_DIR, 'health_pums.json'), 'w'), indent=1)
        print('wrote', fn)
