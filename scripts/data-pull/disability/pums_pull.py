"""Disability TYPE by RACE from ACS 5-year PUMS microdata (Census Data API /acs/acs5/pums), state and the three single-county PUMA areas.

Why: the ACS publishes disability by race ONLY for the any-disability status (B18101A-I). Hearing, vision, cognitive, ambulatory, self-care and
independent-living difficulty (B18102-B18107) have NO race iteration (verified in /groups.json 2012-2024). PUMS carries RAC1P, HISP and the six
functional-difficulty flags, so the race split can be computed from the microdata at the state level and for Douglas, Lancaster and Sarpy counties,
whose PUMAs nest exactly inside the county (verified against the Census tract-to-PUMA relationship file: Douglas 00901-00904, Lancaster 00801-00802,
Sarpy 00702 in both the 2010 and the 2020 PUMA definitions). Other Nebraska PUMAs combine many counties and are NOT staged (no PUMA level on the site).

Method (same race basis as the ACS race-iteration tables A-I, as in the sibling health_social_infra/pums_state_race.py):
  white = RAC1P 1 and HISP 01 (non-Hispanic); hispanic = HISP != 01 (any race); black = RAC1P 2, aian = 3/4/5, asian = 6, nhpi = 7, other = 8,
  multiracial = 9 are race ALONE, any Hispanic origin. Universe: civilian noninstitutionalized persons (TYPE/TYPEHUGQ != 2 and MIL != 1) in the same
  universe as the table (all ages for hearing/vision, 5+ for cognitive/ambulatory/self-care, 18+ for independent living: PUMS DOUT is asked at 15+, the
  tables tabulate 18+, so the 18+ cut is applied explicitly). Weight PWGTP. Share = 100 * sum(w * flag) / sum(w * universe).
  MOE = 1.645 * SDR standard error from the 80 replicate weights: SE = sqrt(4/80 * sum_r (est_r - est)^2).
  Suppression: unweighted universe < 100 records -> value null (low_n); zero sampled cases -> null (zero_cases_in_sample: a replicate-weight SE of an
  all-zero numerator is 0, which would read as certainty); rows carry sample_n (unweighted universe) and sample_num (unweighted cases); sample_num < 10
  sets low_reliability.
  Only non-'all' race rows are staged (the all-race rows come from the tables); the all-race PUMS estimate is used by verify_pums.py to validate the masks
  against the published table within 2.576 SE.
Vintages: 2024 (2020-2024) and 2019 (2015-2019): the two non-overlapping 5-year windows.
Raw responses reduced to numpy arrays and cached under scripts/data-pull/.cache/disability/pums (git-ignored). No key is written anywhere.
Usage: python pums_pull.py [2024 2019]
"""
import collections, csv, io, json, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402
import acs_specs  # noqa: E402
c = d.c

PDIR = os.path.join(d.CACHE, 'pums')
YEARS = [2024, 2019]
COUNTIES = {'31055': ['00901', '00902', '00903', '00904'], '31109': ['00801', '00802'], '31153': ['00702']}
GROUPS = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']
RLAB = {g: d.RACE_LABEL[g] for g in GROUPS}
# (table, key, PUMS variable, minimum age, label stem)
TYPES = [('B18102', 'hearing', 'DEAR', 0), ('B18103', 'vision', 'DEYE', 0), ('B18104', 'cognitive', 'DREM', 5),
         ('B18105', 'ambulatory', 'DPHY', 5), ('B18106', 'selfcare', 'DDRS', 5), ('B18107', 'indepliving', 'DOUT', 18)]
AGES = {'all': (0, 200), 'under18': (0, 17), 'a18_64': (18, 64), 'a65p': (65, 200)}
CORE = ['SERIALNO', 'SPORDER', 'PUMA', 'RAC1P', 'HISP', 'PWGTP', 'MIL', 'AGEP', 'DIS', 'DEAR', 'DEYE', 'DREM', 'DPHY', 'DDRS', 'DOUT', 'ESR', 'POVPIP', 'HICOV']


def pull_year(y):
    path = os.path.join(PDIR, f'{y}.npz')
    if os.path.exists(path):
        z = np.load(path, allow_pickle=False)
        if 'ESR' in z.files:
            return {k: z[k] for k in z.files}
    os.makedirs(PDIR, exist_ok=True)
    k = c.key('CENSUS_API_KEY'); base = f'{c.BASE}/{y}/acs/acs5/pums'
    pv = d.get_json(f'{base}/variables.json')['variables']
    typ = 'TYPEHUGQ' if 'TYPEHUGQ' in pv else 'TYPE'
    # the PUMA variable is PUMA in most vintages; vintages 2018-2022 carry PUMA10 and PUMA20 (use the 2010 definition: identical codes in Nebraska)
    pvar = next(v for v in ('PUMA', 'PUMA10', 'PUMA00', 'PUMA20') if v in pv)
    has_dis = 'DIS' in pv   # the DIS recode is missing from the 2010-2011 PUMS: derived below from the six difficulty items (ACS definition: any item = yes)
    core = [pvar if v == 'PUMA' else v for v in CORE if has_dis or v != 'DIS'] + [typ]

    def fetch(vs):
        data = c.http_json(f'{base}?get={",".join(vs)}&for=state:31&key={k}')
        return data[0], data[1:]
    h, rows = fetch(core)
    n = len(rows); idx = {v: h.index(v) for v in core}
    cols = {'key': np.array([r[idx['SERIALNO']] + '|' + r[idx['SPORDER']] for r in rows]),
            'puma': np.array([r[idx[pvar]] for r in rows])}
    for v in core:
        if v in ('SERIALNO', pvar): continue
        cols[v] = np.array([float(r[idx[v]]) if r[idx[v]] not in ('', None) else np.nan for r in rows], dtype='float64')
    cols['TYPE'] = cols.pop(typ)
    if not has_dis:
        anyyes = np.zeros(len(cols['key']), bool)
        for v in ('DEAR', 'DEYE', 'DREM', 'DPHY', 'DDRS', 'DOUT'):
            anyyes |= cols[v] == 1
        cols['DIS'] = np.where(anyyes, 1.0, 2.0)
    order = {key: i for i, key in enumerate(cols['key'])}
    rep = np.zeros((n, 80), dtype='float32')
    for lo, hi in ((1, 40), (41, 80)):
        hh, rr = fetch(['SERIALNO', 'SPORDER'] + [f'PWGTP{i}' for i in range(lo, hi + 1)])
        si, so = hh.index('SERIALNO'), hh.index('SPORDER')
        for r in rr:
            rep[order[r[si] + '|' + r[so]], lo - 1:hi] = [float(x) for x in r[2:2 + (hi - lo + 1)]]
    cols['PWGTPR'] = rep
    np.savez_compressed(path, **cols)
    return cols


def groups(dd):
    rac, hisp = dd['RAC1P'], dd['HISP']
    nh = hisp == 1
    return {'white': nh & (rac == 1), 'black': rac == 2, 'aian': np.isin(rac, (3, 4, 5)), 'asian': rac == 6, 'nhpi': rac == 7,
            'other': rac == 8, 'multiracial': rac == 9, 'hispanic': ~nh, 'all': np.ones(len(rac), bool)}


def estimate(w, R, sel_u, sel_f):
    n = int(sel_u.sum())
    if n == 0:
        return None
    den = float(w[sel_u].sum())
    num = float(w[sel_f].sum())
    if den <= 0:
        return None
    est = num / den * 100
    rn = R[sel_f].sum(axis=0).astype('float64'); rd = R[sel_u].sum(axis=0).astype('float64')
    er = np.where(rd > 0, rn / np.where(rd > 0, rd, 1) * 100, est)
    se = float(np.sqrt(4 / 80 * ((er - est) ** 2).sum()))
    return est, 1.645 * se, n, int(sel_f.sum()), int(round(num)), int(round(den))


def compute(dd, year=2024):
    """-> {(geo_id, group, ind_id): tuple}"""
    civ = (dd['TYPE'] != 2) & (dd['MIL'] != 1)
    age = dd['AGEP']
    gm = groups(dd)
    geos = {'31': np.ones(len(age), bool)}
    if year >= 2012:   # 2010-definition PUMAs (2012 vintage onward) nest exactly in Douglas, Lancaster, Sarpy; the 2000 PUMAs of vintages 2010-2011 do not (not verified): state only
        for cty, pumas in COUNTIES.items():
            geos[cty] = np.isin(dd['puma'], pumas)
    w, R = dd['PWGTP'], dd['PWGTPR']
    out = {}
    for tbl, key, var, amin in TYPES:
        flag = dd[var] == 1
        for ag, (lo, hi) in AGES.items():
            if key == 'indepliving' and ag == 'under18':
                continue
            a_lo = max(lo, amin)
            if a_lo > hi:
                continue
            uni = civ & (age >= a_lo) & (age <= hi) & np.isin(dd[var], (1, 2))
            iid = f'acs5_{tbl.lower()}_{key}{acs_specs.AGE_ID[ag]}_pct'
            for gid, gmask in geos.items():
                for g, m in gm.items():
                    out[(gid, g, iid)] = estimate(w, R, gmask & m & uni, gmask & m & uni & flag)
    # people with / without a disability: employment (age 16+), poverty (all ages), uninsured (three age bands): same definitions as C18120, C18130, B18135
    esr = dd['ESR']
    lf16 = civ & (age >= 16) & np.isin(esr, (1, 2, 3, 6))
    emp, une = np.isin(esr, (1, 2)), esr == 3
    pov_u = civ & ~np.isnan(dd['POVPIP'])
    pov_f = dd['POVPIP'] < 100
    for grp, dv in (('with', 1), ('without', 2)):
        dm = dd['DIS'] == dv
        defs = [(f'acs5_c18120_employment_ratio_{grp}_disability_pct', lf16 & dm, emp),
                (f'acs5_c18120_unemployment_rate_{grp}_disability_pct', lf16 & dm & (emp | une), une),
                (f'acs5_c18120_labor_force_participation_{grp}_disability_pct', lf16 & dm, emp | une),
                (f'acs5_c18130_poverty_{grp}_disability_pct', pov_u & dm, pov_f)]
        for band, (blo, bhi) in (('under19', (0, 18)), ('19_64', (19, 64)), ('65plus', (65, 200))):
            defs.append((f'acs5_b18135_uninsured_{grp}_disability_{band}_pct', civ & dm & np.isin(dd['HICOV'], (1, 2)) & (age >= blo) & (age <= bhi), dd['HICOV'] == 2))
        for iid, uni, flag in defs:
            for gid, gmask in geos.items():
                for g, m in gm.items():
                    out[(gid, g, iid)] = estimate(w, R, gmask & m & uni, gmask & m & uni & flag)
    return out


def main():
    years = [int(a) for a in sys.argv[1:]] or YEARS
    specs = {s['id']: s for s in acs_specs.build()}
    names = d.county_names()
    rows = []
    for y in years:
        rows_y0 = len(rows)
        try:
            dd = pull_year(y)
        except Exception as e:  # a vintage the API cannot serve: recorded, not fatal
            print(y, 'PULL FAILED', str(e)[:160], flush=True); continue
        est = compute(dd, y)
        for (gid, g, iid), v in sorted(est.items()):
            if g == 'all':
                continue
            s = specs[iid]
            row = dict(indicator_id=iid, indicator=s['label'], domain='health', geography_id=gid,
                       geography_level='state' if gid == '31' else 'county',
                       geography_name='Nebraska' if gid == '31' else (names.get(gid, {}).get('name') or gid),
                       race_group=g, raceth_label=RLAB[g], unit='percent', year=y, source=f'ACS5-PUMS-{y}', table=s['table'] + '(PUMS)')
            if v is None or v[2] < 100:
                row.update(value=None, suppressed=True, suppression_reason='low_n', sample_n=0 if v is None else v[2])
            elif v[3] == 0:
                row.update(value=None, suppressed=True, suppression_reason='zero_cases_in_sample', sample_n=v[2], sample_num=0, denominator=v[5])
            else:
                est_v, moe, n, k, num, den = v
                row.update(value=round(est_v, 2), moe=round(moe, 2), numerator=num, denominator=den, sample_n=n, sample_num=k, suppressed=False)
                rel = c.reliability(round(est_v, 2), round(moe, 2))
                row['reliability'] = rel
                if rel == 'low' or k < 10:
                    row['low_reliability'] = True
            rows.append(row)
        print(y, len(rows), flush=True)
        if y not in (2019, 2024):   # the two vintages staged first live in the combined file; every other vintage gets its own file
            yr_rows = [{k: v for k, v in r.items() if v is not None or k == 'value'} for r in rows[rows_y0:]]
            path, nb = d.write_staged(f'geo_indicators_disability_pums_state_county_race_{y}.json', yr_rows)
            print('wrote', y, len(yr_rows), nb, flush=True)
    if set(years) >= {2019, 2024}:
        rows = [{k: v for k, v in r.items() if v is not None or k == 'value'} for r in rows if r['year'] in (2019, 2024)]
        name = 'geo_indicators_disability_pums_state_county_race_2019_2024.json'
        path, nb = d.write_staged(name, rows)
        print(name, len(rows), nb)
    with open(os.path.join(d.CACHE, 'out', 'pums_pull_summary.json'), 'w', encoding='utf-8') as f:
        json.dump({'pulled_at': d.pulled_at(), 'rows': len(rows), 'years': years}, f)


if __name__ == '__main__':
    os.makedirs(os.path.join(d.CACHE, 'out'), exist_ok=True)
    main()
