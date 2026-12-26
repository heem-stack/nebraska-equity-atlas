"""Stage 2 for QWI (no network when the cache is full): turn cached quarterly API responses into annual staged rows.
Annual rule (same as the existing qwi_* ids): an annual value exists only when all four quarters are published (value present and status flag in 1, 6, 9,
10, 12); mean for stocks (employment, earnings) and sum for flows (hires, separations, job gains/losses, payroll); turnover = 100 x mean quarterly rate.
Counts that are means are rounded to whole workers (COUNT_NOT_INTEGER rule; same as the existing series). A quarter with status flag 5 (suppressed: does not
meet publication standards), -1 or -2 (not available) or a null value makes the annual cell a suppressed row with its reason; a cell for which the API
returned no record at all in any quarter is not enumerated (not published). Flag 9, 7, 12 (value released with significant distortion / fuzzing) is kept and
marked quality_flag 'fuzzed'; flag 6 and 10 ('calculated from other released measures') are kept as 'derived'.
Usage: python qwi_build.py [--years 2010-2025] [--only rh,sa,ind,latest]"""
import argparse, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
import geo as G
import meta as M
import qwi_pull as Q

BAD = {'5', '-1', '-2', '11'}
FUZZ = {'9', '7', '12'}
DERIVED = {'6', '10'}
SECT_NAMES = {'11': 'Agriculture, forestry, fishing', '21': 'Mining and extraction', '22': 'Utilities', '23': 'Construction', '31-33': 'Manufacturing',
              '42': 'Wholesale trade', '44-45': 'Retail trade', '48-49': 'Transportation and warehousing', '51': 'Information', '52': 'Finance and insurance',
              '53': 'Real estate', '54': 'Professional, scientific, technical services', '55': 'Management of companies', '56': 'Administrative and waste services',
              '61': 'Educational services', '62': 'Health care and social assistance', '71': 'Arts, entertainment, recreation', '72': 'Accommodation and food services',
              '81': 'Other services', '92': 'Public administration'}   # same names as the existing qwi_*_by_industry rows


def whole(x):
    return float(math.floor(x + 0.5))


def records(ds, extra, vars_, y, q, level):
    """-> {gid: {var: (value|None, flag|None)}} for one quarter, or {} when the API had no data."""
    geo = dict(Q.GEOS)[level]
    d = Q.call(ds, extra, vars_, y, q, geo)
    out = {}
    for r in C.rows_of(d):
        gid = '31' if level == 'state' else '31' + r['county']
        out[gid] = {v: (C.num(r.get(v)), r.get('s' + v)) for v in vars_}
    return out


def annual(qs, var, how):
    """qs = {quarter: {var:(val,flag)}|None}. -> (value|None, status, reason, flagstr, quality) ; status 'none' = nothing published."""
    got = [qs.get(q) for q in (1, 2, 3, 4)]
    if not any(g is not None and var in g for g in got):
        return None, 'none', None, '', None
    vals, flags = [], []
    for g in got:
        v, f = (g[var] if g is not None and var in g else (None, None))
        vals.append(v); flags.append(f if f is not None else '-')
    fstr = ''.join(f if len(f) == 1 else f'[{f}]' for f in flags)
    bad = [f for f in flags if f in BAD or f == '-']
    if any(v is None for v in vals) or bad:
        reason = 'source_suppressed' if any(f == '5' for f in flags) else ('source_not_available' if any(f in ('-1', '-2', '11') for f in flags) else 'incomplete_year')
        return None, 'supp', reason, fstr, None
    qual = 'fuzzed' if any(f in FUZZ for f in flags) else ('derived' if any(f in DERIVED for f in flags) else 'ok')
    if how == 'mean':
        v = sum(vals) / 4
    elif how == 'sum':
        v = sum(vals)
    elif how == 'rate100':
        v = 100 * sum(vals) / 4
    return v, 'ok', None, fstr, qual


def mkrow(ind, level, gid, cn, race, y, v, st, reason, fstr, qual, unit, rounding, extra=None, table='QWI'):
    r = {'indicator_id': ind, 'domain': 'workforce', 'geography_id': gid, 'geography_name': 'Nebraska' if level == 'state' else cn.get(gid, gid),
         'geo_type': level, 'geography_level': level, 'race_group': race, 'raceth_label': C.LABEL[race], 'year': y, 'period': str(y), 'unit': unit,
         'source': f'QWI-{y}', 'vintage': 'QWI R2026Q4', 'table': table, 'indicator': M.label(ind), 'source_flags': fstr}
    if v is None:
        r.update(value=None, suppressed=True, suppression_reason=reason)
    else:
        r.update(value=whole(v) if rounding == 'whole' else round(v, 2) if rounding == 'two' else v, suppressed=False, quality_flag=qual)
    if extra:
        r.update(extra)
    return r


RH_FAM = [('Emp', 'qwi_avg_employment', 'mean', 'count', 'whole'), ('EarnS', 'qwi_avg_monthly_earnings', 'mean', 'usd', 'whole'),
          ('HirA', 'qwi_hires', 'sum', 'count', 'whole'), ('Sep', 'qwi_separations', 'sum', 'count', 'whole'),
          ('TurnOvrS', 'qwi_turnover_rate', 'rate100', 'percent', 'two'),
          ('EmpS', 'qwi_stable_employment', 'mean', 'count', 'whole'), ('EarnHirNS', 'qwi_new_hire_earnings', 'mean', 'usd', 'whole'),
          ('FrmJbGn', 'qwi_job_creation', 'sum', 'count', 'whole'),
          ('FrmJbLs', 'qwi_job_destruction', 'sum', 'count', 'whole')]
EXISTING_RH = {'qwi_avg_employment', 'qwi_avg_monthly_earnings', 'qwi_hires', 'qwi_separations', 'qwi_turnover_rate'}


def build_rh(years, cn):
    rows = []
    for y in years:
        qd = {lv: {race: {q: records('rh', {'race': rc, 'ethnicity': ec, 'industry': '00'}, Q.RH_VARS, y, q, lv) for q in (1, 2, 3, 4)} for race, (rc, ec) in Q.RH_COMBOS.items()} for lv in ('state', 'county')}
        for lv in ('state', 'county'):
            for race in Q.RH_COMBOS:
                gids = set().union(*[set(qd[lv][race][q]) for q in (1, 2, 3, 4)])
                for gid in sorted(gids):
                    qs = {q: qd[lv][race][q].get(gid) for q in (1, 2, 3, 4)}
                    for var, ind, how, unit, rnd in RH_FAM:
                        v, st, reason, fstr, qual = annual(qs, var, how)
                        if st == 'none':
                            continue
                        rows.append(mkrow(ind, lv, gid, cn, race, y, v, st, reason, fstr, qual, unit, rnd, table='QWI-RH'))
        print('rh', y, len(rows), file=sys.stderr, flush=True)
    return rows


def build_sa(years, cn, dims=('sex', 'age_group', 'education')):
    rows = []
    fam = {'employment': ('Emp', 'mean', 'count', 'whole'), 'earnings': ('EarnS', 'mean', 'usd', 'whole'), 'hires': ('HirA', 'sum', 'count', 'whole'), 'separations': ('Sep', 'sum', 'count', 'whole')}
    names = {'sex': M.SEX, 'age': M.AGE, 'education': M.EDU}
    for y in years:
        for lv in ('state', 'county'):
            data = {}
            for dim, code, ex in Q.SA_GROUPS:
                if dim == 'age' and 'age_group' not in dims and code != 'A00' or dim == 'sex' and 'sex' not in dims and code != '0':
                    continue
                data[(dim, code)] = {q: records('sa', {**ex, 'industry': '00'}, Q.SA_VARS, y, q, lv) for q in (1, 2, 3, 4)}
            for dim, code, ex in Q.SE_GROUPS:
                data[(dim, code)] = {q: records('se', {**ex, 'industry': '00'}, Q.SA_VARS, y, q, lv) for q in (1, 2, 3, 4)}
            allq = data[('sex', '0')]
            data = {k: v for k, v in data.items() if k not in (('sex', '0'), ('age', 'A00'), ('edu', 'E0')) or True}
            for (dim, code), qd in data.items():
                if (dim, code) in (('sex', '0'), ('age', 'A00'), ('edu', 'E0')):
                    continue
                dname = {'sex': 'sex', 'age': 'age', 'edu': 'education'}[dim]
                gids = set().union(*[set(qd[q]) for q in (1, 2, 3, 4)])
                for gid in sorted(gids):
                    qs = {q: qd[q].get(gid) for q in (1, 2, 3, 4)}
                    for f, (var, how, unit, rnd) in fam.items():
                        v, st, reason, fstr, qual = annual(qs, var, how)
                        if st == 'none':
                            continue
                        extra = {'measure': names[dname][code]}
                        if f == 'employment' and v is not None:
                            base = data[('edu', 'E0')] if dname == 'education' else allq
                            av, ast, _, _, _ = annual({q: base[q].get(gid) for q in (1, 2, 3, 4)}, 'Emp', 'mean')
                            if av:
                                extra['numerator'] = whole(v); extra['denominator'] = whole(av)
                        rows.append(mkrow(M.qwi_group_id(f, dname), lv, gid, cn, 'all', y, v, st, reason, fstr, qual, unit, rnd, extra, table='QWI-SA'))
        print('sa', y, len(rows), file=sys.stderr, flush=True)
    return rows


def build_ind(years, cn):
    rows = []
    for y in years:
        for lv in ('state', 'county'):
            for race, (rc, ec) in Q.RH_COMBOS.items():
                for sec in Q.SECTORS:
                    qd = {q: records('rh', {'race': rc, 'ethnicity': ec, 'industry': sec}, ['Emp', 'EarnS'], y, q, lv) for q in (1, 2, 3, 4)}
                    gids = set().union(*[set(qd[q]) for q in (1, 2, 3, 4)])
                    for gid in sorted(gids):
                        qs = {q: qd[q].get(gid) for q in (1, 2, 3, 4)}
                        if lv == 'county' and all(x is None for q in qs.values() if q for (x, _) in q.values()):
                            continue    # all-null record: not published (same enumeration rule as the existing industry rows)
                        for var, ind, unit in (('Emp', 'qwi_avg_employment_by_industry', 'count'), ('EarnS', 'qwi_avg_monthly_earnings_by_industry', 'usd')):
                            v, st, reason, fstr, qual = annual(qs, var, 'mean')
                            if st == 'none':
                                continue
                            rows.append(mkrow(ind, lv, gid, cn, race, y, v, st, reason, fstr, qual, unit, 'whole', {'measure': SECT_NAMES[sec]}, table='QWI-RH-NAICS'))
        print('ind', y, len(rows), file=sys.stderr, flush=True)
    return rows


def build_own(years, cn):
    """All-ownership (QWI ownercode A00: private plus government) employment and earnings by race, state + county."""
    rows = []
    for y in years:
        for lv in ('state', 'county'):
            for race, (rc, ec) in Q.RH_COMBOS.items():
                qd = {q: records('rh', {'race': rc, 'ethnicity': ec, 'industry': '00', 'ownercode': 'A00'}, ['Emp', 'EarnS'], y, q, lv) for q in (1, 2, 3, 4)}
                gids = set().union(*[set(qd[q]) for q in (1, 2, 3, 4)])
                for gid in sorted(gids):
                    qs = {q: qd[q].get(gid) for q in (1, 2, 3, 4)}
                    for var, ind, unit in (('Emp', 'qwi_avg_employment_all_ownership', 'count'), ('EarnS', 'qwi_avg_monthly_earnings_all_ownership', 'usd')):
                        v, st, reason, fstr, qual = annual(qs, var, 'mean')
                        if st == 'none':
                            continue
                        r = mkrow(ind, lv, gid, cn, race, y, v, st, reason, fstr, qual, unit, 'whole', table='QWI-RH-A00')
                        rows.append(r)
        print('own', y, len(rows), file=sys.stderr, flush=True)
    return rows


def build_latest(cn):
    rows = []
    y, q = 2026, 1
    for lv in ('state', 'county'):
        for race, (rc, ec) in Q.RH_COMBOS.items():
            rec = records('rh', {'race': rc, 'ethnicity': ec, 'industry': '00'}, Q.RH_VARS, y, q, lv)
            for gid, vv in sorted(rec.items()):
                for var, ind, unit in (('Emp', 'qwi_latest_quarter_employment', 'count'),):   # EarnS is flag -1 for the newest quarter (needs the following quarter)
                    v, f = vv[var]
                    bad = v is None or f in BAD or f is None
                    reason = None if not bad else ('source_suppressed' if f == '5' else 'source_not_available')
                    qual = 'fuzzed' if f in FUZZ else ('derived' if f in DERIVED else 'ok')
                    r = mkrow(ind, lv, gid, cn, race, y, None if bad else v, 'supp' if bad else 'ok', reason, f or '-', qual, unit, 'whole', table='QWI-RH')
                    r['period'] = '2026-Q1'; r['source'] = 'QWI-2026Q1'
                    rows.append(r)
    return rows


def write_levels(prefix, rows, files, subset, max_mb=18):
    """State rows and county rows go to SEPARATE files (the state shard has the least headroom; stat-datawriter can integrate or defer them independently)."""
    for lv in ('state', 'county'):
        write_split(prefix.replace('_state_county', '') + f'_{lv}', [r for r in rows if r['geo_type'] == lv], files, subset + f'_{lv}', max_mb)


def write_split(prefix, rows, files, subset, max_mb=18):
    """Write rows into one or more files under public/data (<= max_mb each, split by year ranges)."""
    if not rows:
        return
    rows.sort(key=lambda r: (r['year'], r['indicator_id'], r['geography_id'], r.get('measure', ''), r['race_group']))
    est = len(__import__('json').dumps(rows[:300], separators=(',', ':'))) / min(300, len(rows)) * len(rows) / 1e6
    ys = sorted({r['year'] for r in rows})
    n = max(1, math.ceil(est / max_mb))
    per = math.ceil(len(ys) / n)
    for i in range(0, len(ys), per):
        yy = ys[i:i + per]
        part = [r for r in rows if r['year'] in yy]
        span = f'{yy[0]}' if len(yy) == 1 else f'{yy[0]}_{yy[-1]}'
        fn = f'{prefix}_{span}.json'
        C.write_json(os.path.join(C.OUT, fn), part)
        files[fn] = {'rows': len(part), 'gz_kb': C.gz_kb(part), 'bytes': os.path.getsize(os.path.join(C.OUT, fn)), 'subset': subset, 'years': yy[0:1] + yy[-1:],
                     'indicators': sorted({r['indicator_id'] for r in part}), 'levels': sorted({r['geo_type'] for r in part})}
        print('wrote', fn, len(part), files[fn]['gz_kb'], 'KB gz', flush=True)


if __name__ == '__main__':
    import json
    ap = argparse.ArgumentParser(); ap.add_argument('--years', default='2010-2025'); ap.add_argument('--only', default='rh,sa,ind,own,latest'); a = ap.parse_args()
    y0, _, y1 = a.years.partition('-'); years = list(range(int(y0), int(y1) + 1))
    cn = C.county_names(); files = {}
    only = a.only.split(',')
    if 'rh' in only:
        rows = build_rh(years, cn)
        old = [r for r in rows if r['indicator_id'] in EXISTING_RH]
        new = [r for r in rows if r['indicator_id'] not in EXISTING_RH]
        json.dump([r for r in old if r['year'] >= 2015], open(os.path.join(C.SCRATCH, 'qwi_rh_existing_ids_2015_2025.json'), 'w'))   # kept only for the revision check vs the site files
        write_levels('geo_indicators_workforce_lehd_qwi_state_county', [r for r in old if r['year'] <= 2014], files, 'existing_ids_backfill_2010_2014')
        write_levels('geo_indicators_workforce_lehd_qwi_race_new_state_county', new, files, 'new_ids_by_race')
    if 'sa' in only:
        sdims = tuple(os.environ.get('LEHD_SA_DIMS', 'sex,age_group,education').split(','))
        rows = build_sa(years, cn, sdims)
        for dim in sdims:
            sub = [r for r in rows if r['indicator_id'].endswith('_by_' + dim)]
            write_levels(f'geo_indicators_workforce_lehd_qwi_{dim}_state_county', sub, files, f'groups_{dim}')
    if 'ind' in only:
        rows = build_ind([y for y in years if y <= 2014], cn)
        write_split('geo_indicators_workforce_lehd_qwi_industry_state', [r for r in rows if r['geo_type'] == 'state'], files, 'industry_backfill_state')
        write_split('geo_indicators_workforce_lehd_qwi_industry_county', [r for r in rows if r['geo_type'] == 'county'], files, 'industry_backfill_county', 12)
    if 'own' in only:
        write_levels('geo_indicators_workforce_lehd_qwi_allown_state_county', build_own(years, cn), files, 'all_ownership_by_race')
    if 'latest' in only:
        write_levels('geo_indicators_workforce_lehd_qwi_latest_quarter_state_county', build_latest(cn), files, 'latest_quarter')
    json.dump(files, open(os.path.join(C.SCRATCH, f'qwi_build_files_{"_".join(only)}.json'), 'w'), indent=1)
