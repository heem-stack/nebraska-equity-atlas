"""Independent verification of staged QWI rows. Staged values come from the Census API (api.census.gov/data/timeseries/qwi); this re-derives a seeded
random sample from the PUBLIC LEHD CSV release files (lehd.ces.census.gov/data/qwi/latest_release/ne, R2026Q4) with a separate parser and a separate annualisation
(csv + gzip, no shared code with qwi_build.py except the cached file locations) and compares exactly; suppressed cells are checked against the CSV status flags.
Also: revision check of the EXISTING site series (2015-2025 qwi_* files) against the current release.
Heavy (county CSVs are 70-150 MB): run under the machine heavy.lock. Usage: python verify_qwi.py [--n 900] [--seed 20261224]"""
import argparse, collections, csv, glob, gzip, json, math, os, random, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

DIR = C.shared_path('lehd-qwi-ne', 'R2026Q4', '')
VAR = {'qwi_avg_employment': ('Emp', 'mean'), 'qwi_avg_monthly_earnings': ('EarnS', 'mean'), 'qwi_hires': ('HirA', 'sum'), 'qwi_separations': ('Sep', 'sum'),
       'qwi_turnover_rate': ('TurnOvrS', 'rate'), 'qwi_stable_employment': ('EmpS', 'mean'), 'qwi_new_hire_earnings': ('EarnHirNS', 'mean'),
       'qwi_job_creation': ('FrmJbGn', 'sum'), 'qwi_job_destruction': ('FrmJbLs', 'sum'),
       'qwi_avg_employment_by_industry': ('Emp', 'mean'), 'qwi_avg_monthly_earnings_by_industry': ('EarnS', 'mean'),
       'qwi_avg_employment_all_ownership': ('Emp', 'mean'), 'qwi_avg_monthly_earnings_all_ownership': ('EarnS', 'mean'),
       'qwi_latest_quarter_employment': ('Emp', 'q')}
for fam, v, how in (('employment', 'Emp', 'mean'), ('earnings', 'EarnS', 'mean'), ('hires', 'HirA', 'sum'), ('separations', 'Sep', 'sum')):
    for d in ('sex', 'age_group', 'education'):
        pre = {'employment': 'qwi_avg_employment_by_', 'earnings': 'qwi_avg_monthly_earnings_by_', 'hires': 'qwi_hires_by_', 'separations': 'qwi_separations_by_'}[fam]
        VAR[pre + d] = (v, how)
RACE = {'all': ('A0', 'A0'), 'white': ('A1', 'A1'), 'black': ('A2', 'A1'), 'aian': ('A3', 'A1'), 'asian': ('A4', 'A1'), 'nhpi': ('A5', 'A1'), 'multiracial': ('A7', 'A1'), 'hispanic': ('A0', 'A2')}
SECT = {'Agriculture, forestry, fishing': '11', 'Mining and extraction': '21', 'Utilities': '22', 'Construction': '23', 'Manufacturing': '31-33', 'Wholesale trade': '42',
        'Retail trade': '44-45', 'Transportation and warehousing': '48-49', 'Information': '51', 'Finance and insurance': '52', 'Real estate': '53',
        'Professional, scientific, technical services': '54', 'Management of companies': '55', 'Administrative and waste services': '56', 'Educational services': '61',
        'Health care and social assistance': '62', 'Arts, entertainment, recreation': '71', 'Accommodation and food services': '72', 'Other services': '81', 'Public administration': '92'}
AGE = {'Ages 14 to 18': 'A01', 'Ages 19 to 21': 'A02', 'Ages 22 to 24': 'A03', 'Ages 25 to 34': 'A04', 'Ages 35 to 44': 'A05', 'Ages 45 to 54': 'A06', 'Ages 55 to 64': 'A07', 'Ages 65 to 99': 'A08'}
EDU = {'Less than high school': 'E1', 'High school or equivalent, no college': 'E2', 'Some college or associate degree': 'E3', "Bachelor's degree or advanced degree": 'E4',
       'Education not available (workers aged 24 or younger)': 'E5'}
SEX = {'Male': '1', 'Female': '2'}


def key_of(r):
    """staged row -> (dataset, ownership file tag, CSV match tuple (industry, race, eth, sex, age, edu))"""
    i = r['indicator_id']
    own = 'oslp' if 'all_ownership' in i else 'op'
    if r['table'].startswith('QWI-SA'):
        m = r['measure']
        sex, age, edu = '0', 'A00', 'E0'
        if i.endswith('_by_sex'): sex = SEX[m]
        elif i.endswith('_by_age_group'): age = AGE[m]
        else: edu = EDU[m]
        return ('se' if edu != 'E0' else 'sa'), own, ('00', 'A0', 'A0', sex, age, edu)
    race, eth = RACE[r['race_group']]
    ind = SECT[r['measure']] if i.endswith('_by_industry') else '00'
    return 'rh', own, (ind, race, eth, '0', 'A00', 'E0')


def scan(files, need):
    """need: {(ds, own, level): {(geo, matchtuple, year, quarter)}} -> {(ds, own, level, geo, match, year, q): row dict}"""
    got = {}
    for (ds, own, lv), keys in need.items():
        p = os.path.join(DIR, f'qwi_ne_{ds}_f_{"gs" if lv == "state" else "gc"}_ns_{own}_u.csv.gz')
        if not os.path.exists(p):
            print('MISSING', p, file=sys.stderr); continue
        yrs = {(k[2], k[3]) for k in keys}
        t = time.time()
        with gzip.open(p, 'rt', encoding='utf-8', newline='') as fh:
            h = next(fh).rstrip('\r\n').split(','); ix = {c: i for i, c in enumerate(h)}
            K = max(ix[c] for c in ('geography', 'industry', 'race', 'ethnicity', 'sex', 'agegrp', 'education', 'year', 'quarter', 'firmage', 'firmsize', 'seasonadj')) + 1
            g, i_, r_, e_, s_, a_, ed_, y_, q_, fa, fs, sa_ = (ix[c] for c in ('geography', 'industry', 'race', 'ethnicity', 'sex', 'agegrp', 'education', 'year', 'quarter', 'firmage', 'firmsize', 'seasonadj'))
            for line in fh:
                p_ = line.split(',', K)
                if p_[fa] != '0' or p_[fs] != '0' or p_[sa_] != 'U': continue
                k = (p_[g], (p_[i_], p_[r_], p_[e_], p_[s_], p_[a_], p_[ed_]), int(p_[y_]), int(p_[q_]))
                if k in keys:
                    full = line.rstrip('\r\n').split(',')
                    got[(ds, own, lv) + k] = dict(zip(h, full))
        print('scanned', os.path.basename(p), round(time.time() - t), 's', len(got), file=sys.stderr, flush=True)
    return got


def annual(cells, var, how):
    vals, fl = [], []
    for c in cells:
        if c is None: return None, 'none'
        v = c.get(var, ''); f = c.get('s' + var, '')
        vals.append(None if v == '' else float(v)); fl.append(f)
    if any(v is None for v in vals) or any(f in ('5', '-1', '-2', '11', '') for f in fl):
        return None, 'supp'
    if how == 'mean': return sum(vals) / 4, 'ok'
    if how == 'sum': return sum(vals), 'ok'
    if how == 'rate': return 100 * sum(vals) / 4, 'ok'


def expected(r, got):
    ds, own, mt = key_of(r)
    lv = r['geo_type']; geo = r['geography_id']
    var, how = VAR[r['indicator_id']]
    if how == 'q':
        c = got.get((ds, own, lv, geo, mt, 2026, 1))
        if c is None: return None, 'none'
        v, f = c.get(var, ''), c.get('s' + var, '')
        return (None, 'supp') if v == '' or f in ('5', '-1', '-2', '11') else (float(v), 'ok')
    cells = [got.get((ds, own, lv, geo, mt, r['year'], q)) for q in (1, 2, 3, 4)]
    v, st = annual(cells, var, how)
    if v is None: return v, st
    if how == 'rate': return round(v, 2), st
    return float(math.floor(v + 0.5)), st


def need_for(rows):
    need = collections.defaultdict(set)
    for r in rows:
        ds, own, mt = key_of(r); lv = r['geo_type']; geo = r['geography_id']
        qs = (1,) if VAR[r['indicator_id']][1] == 'q' else (1, 2, 3, 4)
        for q in qs:
            need[(ds, own, lv)].add((geo, mt, r['year'], q))
    return need


def main(n, seed, levels=('state', 'county')):
    rnd = random.Random(seed)
    files = sorted(glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_qwi_*.json')))
    pool = []
    for f in files:
        rows = [r for r in json.load(open(f, encoding='utf-8')) if r['geo_type'] in levels]
        pool.append((os.path.basename(f), rows))
    tot = sum(len(r) for _, r in pool)
    sample = []
    for fn, rows in pool:
        vr = [r for r in rows if r['value'] is not None]; sr = [r for r in rows if r['value'] is None]
        sample += [(fn, r) for r in rnd.sample(vr, min(len(vr), max(6, round(n * len(vr) / tot))))]
        sample += [(fn, r) for r in rnd.sample(sr, min(len(sr), max(2, round(n * 0.2 * len(sr) / tot))))]
    ex_rows = [r for r in json.load(open(os.path.join(C.OUT, 'geo_indicators_workforce_qwi_state_county_2015_2025.json'), encoding='utf-8')) if r['value'] is not None and r['geo_type'] in levels]
    ex_s = rnd.sample(ex_rows, min(700, len(ex_rows)))
    ex_ind = [r for f in sorted(glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_qwi_industry_state_*.json'))) for r in json.load(open(f, encoding='utf-8')) if r['value'] is not None and r['geo_type'] in levels]
    ex_s += rnd.sample(ex_ind, min(200, len(ex_ind)))
    got = scan(files, need_for([r for _, r in sample] + ex_s))
    bad, ok_n, supp_ok, supp_n = [], 0, 0, 0
    for fn, r in sample:
        v, st = expected(r, got)
        if r['value'] is None:
            supp_n += 1
            if v is None: supp_ok += 1
            else: bad.append((fn, r['indicator_id'], r['geography_id'], r['race_group'], r['year'], r.get('measure'), None, v))
        else:
            if v is not None and abs(v - r['value']) <= 0.011: ok_n += 1
            else: bad.append((fn, r['indicator_id'], r['geography_id'], r['race_group'], r['year'], r.get('measure'), r['value'], v))
    res = {'value_cells_checked': ok_n + sum(1 for b in bad if b[6] is not None), 'value_cells_agree': ok_n, 'suppressed_cells_checked': supp_n, 'suppressed_agree': supp_ok,
           'disagreements': bad[:60], 'n_disagree': len(bad), 'seed': seed, 'files': len(files)}
    # revision check: the EXISTING site series 2015-2025 (state+county all-industry by race; state by industry) vs the current CSV release
    rb = [(r['indicator_id'], r['geography_id'], r['race_group'], r['year'], r.get('measure'), r['value'], expected(r, got)[0]) for r in ex_s]
    dif = [x for x in rb if x[6] is None or abs(x[6] - x[5]) > 0.011]
    res['existing_site_series_revision_check'] = {'cells': len(rb), 'differ': len(dif), 'agree_pct': round(100 * (len(rb) - len(dif)) / len(rb), 2),
        'abs_diff_counts': dict(collections.Counter(round(abs((x[6] if x[6] is not None else 0) - x[5]), 3) for x in dif)), 'by_year': dict(collections.Counter(x[3] for x in dif)), 'by_indicator': dict(collections.Counter(x[0] for x in dif)), 'examples': dif[:12]}
    res['levels'] = list(levels)
    out = os.path.join(C.SCRATCH, 'verify_qwi_' + '_'.join(levels) + '.json')
    json.dump(res, open(out, 'w'), indent=1)
    print(json.dumps({k: v for k, v in res.items() if k != 'disagreements'}, indent=1)[:3500]); print(res['disagreements'][:10])


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--n', type=int, default=900); ap.add_argument('--seed', type=int, default=20261224); ap.add_argument('--levels', default='state,county'); a = ap.parse_args()
    main(a.n, a.seed, tuple(a.levels.split(',')))
