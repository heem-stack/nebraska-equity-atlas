"""Extract Nebraska cells from the cached IDEA Section 618 state-level CSVs into tidy dicts.

All functions return plain dicts keyed by (fall_year, ...) where fall_year is the year printed in the file (the
child-count / school-year START year). cell value = (int|None, flag).  flag None = numeric; '-' = not available,
'x' = suppressed small cell, '*' = suppressed data quality, 'blank' = empty.
"""
import re
from idea_common import *  # noqa: F401,F403

BAND_EC, BAND_SA = 'ec', 'sa'


def _norm(h):
    n = re.sub(r'\s+', ' ', h.lower())
    n = re.sub(r'\s-\s', ' ', n)
    return n


def _band(n):
    """band of a race/total header: ec (ages 3-5 / early childhood) or sa (ages 6-21 / school age); None otherwise."""
    if re.search(r'3 to 21|3-21|ages3_21|3 through 21', n):
        return None
    if 'early' in n and 'childhood' in n:
        return BAND_EC
    if 'school age' in n:
        return BAND_SA
    if re.search(r'(^|[^\d])3 ?(to|-) ?5($|[^\d])', n):
        return BAND_EC
    if re.search(r'(^|[^\d])6 ?(to|-) ?21($|[^\d])|6 to21|6 to 21', n):
        return BAND_SA
    return None


def b_race_columns(h, rows=None):
    """-> {band: {race: col_index}} using the 7-category columns when a file carries both 5- and 7-category blocks
    AND Nebraska reported data in them (2008-09 files carry empty 7-category blocks for some states)."""
    cand = {BAND_EC: {}, BAND_SA: {}}
    for i, c in enumerate(h):
        n = _norm(c)
        b = _band(n)
        r = race_of(c)
        if not b or not r or 'total' in n or 'totals' in n:
            continue
        if re.search(r'\b(male|female|lep|el yes|el no)\b', n):
            continue
        cat5 = bool(re.search(r'5 r/e', n))
        cand[b].setdefault(r, []).append((cat5, i))
    out = {BAND_EC: {}, BAND_SA: {}}
    has7 = True
    if rows is not None and any(is5 for b in cand for lst in cand[b].values() for is5, _ in lst):
        # 7-category block usable only if Nebraska has a numeric value in it
        idx7 = [i for b in cand for lst in cand[b].values() for is5, i in lst if not is5]
        has7 = any(pv(r[i])[0] is not None for r in nebraska(rows) for i in idx7 if i < len(r))
    for b in cand:
        for r, lst in cand[b].items():
            sevens = [i for is5, i in lst if not is5] if has7 else []
            fives = [i for is5, i in lst if is5]
            pick = (sevens or fives) if (has7 or fives) else [i for _, i in lst]
            if not has7 and not fives:
                continue          # 7-category-only race in a file whose 7-category block is empty for Nebraska
            out[b][r] = pick[0]
    # if 7-category columns exist for a band, 5-category-only races (asianpi) must be dropped
    for b in out:
        if any(r in out[b] for r in ('multiracial', 'nhpi')):
            out[b].pop('asianpi', None)
    return out


def b_total_columns(h):
    """candidate column indexes (preferred first) of the all-race ages 3-5 and ages 6-21 (or 5-21) totals."""
    ec_pref = ['age 3 to 5 early childhood', 'age 3 to 5']
    sa_pref = ['age 5 school age 21', 'ages 6 21', 'age 6 to 21', 'age 6 21']
    idx = {}
    for i, c in enumerate(h):
        k = re.sub(r'[()\-]', ' ', _norm(c))
        k = re.sub(r'\s+', ' ', k).strip()
        idx.setdefault(k, i)
    return [idx[k] for k in ec_pref if k in idx], [idx[k] for k in sa_pref if k in idx]


def first_val(r, cols):
    """first non-'-' parsed cell among candidate columns (a '-' means this column is not used in that year)."""
    best = (None, '-')
    for i in cols:
        if i < len(r):
            v = pv(r[i])
            if v[0] is not None or v[1] not in ('-', 'blank'):
                return v
            best = v
    return best


def extract_b_counts(fy):
    """Part B child count by category x race x band for fall year fy (all environments combined).
    -> {(cat, race): {'ec': (v,f), 'sa': (v,f)}} plus dict meta."""
    out = {}
    meta = {'unmapped': set()}
    if fy <= 2011:
        h, rows = read_table(f'bchildcount{fy}.csv')
        ci = next(i for i, c in enumerate(h) if c.lower() == 'disability')
        rc = b_race_columns(h, rows)
        ect, sat = b_total_columns(h)
        for r in nebraska(rows):
            cat = cat_slug(r[ci])
            if not cat:
                raise ValueError(f'unknown category {r[ci]!r} in {fy}')
            for b, tcol in ((BAND_EC, ect), (BAND_SA, sat)):
                if tcol:
                    out.setdefault((cat, 'all'), {})[b] = first_val(r, tcol)
                for race, i in rc[b].items():
                    if race == 'asianpi':
                        meta['unmapped'].add('asianpi')
                        continue
                    out.setdefault((cat, race), {})[b] = pv(r[i])
        return out, meta
    fn = {2012: 'bchildcountandedenvironments2012.csv', 2013: 'bchildcountandedenvironments2013.csv',
          2014: 'bchildcountandedenvironments2014.csv', 2015: 'bchildcountandedenvironments2015.csv',
          2016: 'bchildcountandedenvironments2016.csv', 2017: 'bchildcountandedenvironments2017-18.csv',
          2018: 'bchildcountandedenvironments2018-19.csv', 2019: 'bchildcountandedenvironments2019-20.csv',
          2020: 'bchildcountandedenvironment2020-21.csv', 2021: 'bchildcountandedenvironment2021-22.csv',
          2022: 'bchildcountandedenvironment2022-23.csv', 2023: 'bchildcountandedenvironment2023-24.csv',
          2024: 'bchildcountandedenvironment2024-25.csv'}[fy]
    h, rows = read_table(fn)
    rc = b_race_columns(h, rows)
    ect, sat = b_total_columns(h)
    for r in nebraska(rows):
        env = r[2].strip()
        if not env.lower().startswith('total'):
            continue
        band = BAND_EC if re.search(r'early childhood|age 3-5', env.lower()) else BAND_SA
        cat = cat_slug(r[3])
        tcol = ect if band == BAND_EC else sat
        out.setdefault((cat, 'all'), {})[band] = first_val(r, tcol)
        for race, i in rc[band].items():
            out.setdefault((cat, race), {})[band] = pv(r[i])
    return out, meta


# ----- Part B environments (2012+) ------------------------------------------------------------------------------
EC_ENVS = {
    'ec_regular_10plus_services_in_program': r'services in regular early childhood program \(attend at least 10',
    'ec_regular_10plus_services_elsewhere': r'services in other location than regular early childhood program \(attend at least 10',
    'ec_regular_lt10_services_in_program': r'services in regular early childhood program \(attend less than 10',
    'ec_regular_lt10_services_elsewhere': r'services in other location than regular early childhood program \(attend less than 10',
    'ec_separate_class': r'^separate class$',
    'ec_separate_school': r'^separate school, (early childhood|age 3-5)$',
    'ec_residential_facility': r'^residential facility, (early childhood|age 3-5)$',
    'ec_home': r'^home$',
    'ec_service_provider_location': r'^service provider location$',
}
SA_ENVS = {
    'sa_regular_class_80plus': r'^inside regular class 80% or more',
    'sa_regular_class_40_79': r'^inside regular class 40% through 79%',
    'sa_regular_class_lt40': r'^inside regular class less than 40%',
    'sa_separate_school': r'^separate school, (school age|age 6-21)$',
    'sa_residential_facility': r'^residential facility, (school age|age 6-21)$',
    'sa_homebound_hospital': r'^homebound/hospital$',
    'sa_correctional_facilities': r'^correctional facilities$',
    'sa_parentally_placed_private': r'^parentally placed in private schools$',
}


def env_key(env):
    e = re.sub(r'\s+', ' ', env.strip().lower())
    if e.startswith('total'):
        return 'ec_total' if re.search(r'early childhood|age 3-5', e) else 'sa_total'
    for k, pat in {**EC_ENVS, **SA_ENVS}.items():
        if re.search(pat, e):
            return k
    return None


def extract_b_env(fy):
    """Part B educational environments (fy >= 2012) -> {(env_key, cat, race): (v,f)}, band implied by key prefix."""
    assert fy >= 2012
    fn = {2012: 'bchildcountandedenvironments2012.csv', 2013: 'bchildcountandedenvironments2013.csv',
          2014: 'bchildcountandedenvironments2014.csv', 2015: 'bchildcountandedenvironments2015.csv',
          2016: 'bchildcountandedenvironments2016.csv', 2017: 'bchildcountandedenvironments2017-18.csv',
          2018: 'bchildcountandedenvironments2018-19.csv', 2019: 'bchildcountandedenvironments2019-20.csv',
          2020: 'bchildcountandedenvironment2020-21.csv', 2021: 'bchildcountandedenvironment2021-22.csv',
          2022: 'bchildcountandedenvironment2022-23.csv', 2023: 'bchildcountandedenvironment2023-24.csv',
          2024: 'bchildcountandedenvironment2024-25.csv'}[fy]
    h, rows = read_table(fn)
    rc = b_race_columns(h, rows)
    ect, sat = b_total_columns(h)
    out, unknown = {}, set()
    for r in nebraska(rows):
        k = env_key(r[2])
        if k is None:
            unknown.add(r[2].strip())
            continue
        band = BAND_EC if k.startswith('ec_') else BAND_SA
        cat = cat_slug(r[3])
        out[(k, cat, 'all')] = first_val(r, ect if band == BAND_EC else sat)
        for race, i in rc[band].items():
            out[(k, cat, race)] = pv(r[i])
    return out, unknown


# ----- Part C ---------------------------------------------------------------------------------------------------
def c_race_columns(h, rows=None):
    """race -> column index for the BIRTH-THROUGH-2 race block; the 7-category block is used only when Nebraska has
    a published value in it (2008-09 files carry an empty 7-category block for Nebraska: then the 5-category block)."""
    cand = {}
    for i, c in enumerate(h):
        n = _norm(c)
        if re.search(r'at risk|cumulative|3 and older|3 or older|age 3', n) or 'total' in n:
            continue
        if re.search(r'\b(male|female)\b', n):
            continue
        r = race_of(c)
        if not r:
            continue
        cand.setdefault(r, []).append(('5 r/e' in n, i))
    has7 = True
    if rows is not None and any(is5 for lst in cand.values() for is5, _ in lst):
        idx7 = [i for lst in cand.values() for is5, i in lst if not is5]
        has7 = any(pv(r[i])[0] is not None for r in nebraska(rows) for i in idx7 if i < len(r))
    out = {}
    for r, lst in cand.items():
        sevens = [i for is5, i in lst if not is5]
        fives = [i for is5, i in lst if is5]
        if has7:
            out[r] = (sevens or fives)[0]
        elif fives:
            out[r] = fives[0]
    if any(r in out for r in ('multiracial', 'nhpi')):
        out.pop('asianpi', None)
    return out


def c_total_column(h):
    for i, c in enumerate(h):
        n = re.sub(r'[\s()]+', ' ', _norm(c)).strip()
        if n in ('age birth to 3 years', 'age 0-3', 'age 0-2', 'ages birth through 2', 'birth thru 2 total',
                 'birth thru 2 - total age', 'birth thru 2 total age', 'birth thru 2 total'):
            return i
    return None


C_FILES = {}
for y in range(2005, 2012):
    C_FILES[y] = f'cchildcount{y}.csv'
for y, fn in {2012: 'cchildcountandsettings2012.csv', 2013: 'cchildcountandsettings2013.csv', 2014: 'cchildcountandsettings2014.csv',
              2015: 'cchildcountandsettings2015.csv', 2016: 'cchildcountandsettings2016-17.csv', 2017: 'cchildcountandsettings2017-18.csv',
              2018: 'cchildcountandsettings2018-19.csv', 2019: 'cchildcountsettings2019-20.csv', 2020: 'cchildcountsettings2020-21.csv',
              2021: 'cchildcountsettings2021-22.csv', 2022: 'cchildcountsettings2022-23.csv', 2023: 'cchildcountsettings2023-24.csv',
              2024: 'cchildcountsettings2024-25.csv'}.items():
    C_FILES[y] = fn


def extract_c_counts(fy):
    """Part C child count (birth through 2) by race. -> {race: (v,f)} incl 'all'; asianpi retained as diagnostic."""
    h, rows = read_table(C_FILES[fy])
    ne = nebraska(rows)
    rc = c_race_columns(h, rows) if fy < 2012 else None
    out = {}
    if fy < 2012:
        r = ne[0]
        tcol = c_total_column(h)
        if tcol is not None:
            out['all'] = pv(r[tcol])
        for race, i in rc.items():
            out[race] = pv(r[i])
        return out
    # 2012+: the 'Total' setting row holds the child count; header 'Birth thru 2 - HI'... (+ 'Birth thru 2 - Total')
    cols = {}
    for i, c in enumerate(h):
        n = _norm(c)
        if re.search(r'^birth thru 2 ', n) and 'male' not in n and 'total' not in n:
            r = race_of(c)
            if r:
                cols[r] = i
    tot = [i for i, c in enumerate(h) if re.match(r'birth thru 2 total( age)?$|birth thru 2 - total( age)?$', _norm(c).replace(' - ', ' - '))]
    tot_age = next((i for i, c in enumerate(h) if _norm(c) in ('birth thru 2 total age', 'birth thru 2 total')), None)
    for r in ne:
        if r[2].strip().lower() == 'total':
            for race, i in cols.items():
                out[race] = pv(r[i])
            if tot_age is not None:
                out['all'] = pv(r[tot_age])
            else:
                out['all'] = pv(r[tot[0]]) if tot else (None, 'missing')
    return out


def extract_c_settings(fy):
    """Part C settings by race (birth through 2), fy >= 2009. -> {(setting, race): (v,f)}, setting in home/community/other/total."""
    if fy <= 2011:
        h, rows = read_table(f'csettings{fy}.csv')
    else:
        h, rows = read_table(C_FILES[fy])
    cols = {}
    for i, c in enumerate(h):
        n = _norm(c)
        if re.search(r'3 and older|3 or older|age 3|3 to 4|4 to 5|3 through 5|5 and older|5 or older', n):
            continue
        if re.search(r'\b(male|female)\b|cumulative|at risk', n):
            continue
        r = race_of(c)
        if not r:
            continue
        if fy <= 2011 and not re.search(r'birth through 2|birth to 2', n):
            continue
        if fy >= 2012 and not re.search(r'^birth thru 2 ', n):
            continue
        is5 = '5 r/e' in n
        cols.setdefault(r, []).append((is5, i))
    has7 = True
    if any(is5 for lst in cols.values() for is5, _ in lst):
        idx7 = [i for lst in cols.values() for is5, i in lst if not is5]
        has7 = any(pv(r[i])[0] is not None for r in nebraska(rows) for i in idx7 if i < len(r))
    rcols = {}
    for r, lst in cols.items():
        sevens = [i for is5, i in lst if not is5]
        fives = [i for is5, i in lst if is5]
        if has7:
            rcols[r] = (sevens or fives)[0]
        elif fives:
            rcols[r] = fives[0]
    if any(r in rcols for r in ('multiracial', 'nhpi')):
        rcols.pop('asianpi', None)
    alltot = next((i for i, c in enumerate(h) if re.sub(r'[\s()\-]+', ' ', _norm(c)).strip() in
                   ('ages birth through 2', 'birth thru 2 total age', 'birth thru 2 total')), None)
    out = {}
    for r in nebraska(rows):
        s = r[2].strip().lower()
        key = ('home' if s == 'home' else 'community' if s.startswith('community') else 'other' if s.startswith('other')
               else 'total' if s == 'total' else 'at_risk' if s.startswith('at-risk') or s.startswith('at risk') else None)
        if key is None:
            continue
        if alltot is not None:
            out[(key, 'all')] = pv(r[alltot])
        for race, i in rcols.items():
            out[(key, race)] = pv(r[i])
    return out


# ----- Part B exiting -------------------------------------------------------------------------------------------
B_EXIT_FILES = {2005: 'bexiting2005-06.csv', 2006: 'bexiting2006-07.csv', 2007: 'bexiting2007-08.csv', 2008: 'bexiting2008-09.csv',
                2009: 'bexiting2009-10.csv', 2010: 'bexiting2010-11.csv', 2011: 'bexiting2011-12.csv', 2012: 'bexiting2012-13.csv',
                2013: 'bexiting2013-14.csv', 2014: 'bexiting2014-15.csv', 2015: 'bexiting2015-16.csv', 2016: 'bexiting2016-17.csv',
                2017: 'bexiting2017-18.csv', 2018: 'bexiting2018-19-4.csv', 2019: 'bexiting2019-20-10.csv', 2020: 'bexiting2020-21-13.csv',
                2021: 'bexiting2021-22-2.csv', 2022: 'bexiting2022-23.csv', 2023: 'bexiting2023-24-1.csv'}
EXIT_CODES = [
    ('grad_regular', r'^graduated with regular high school diploma$'),
    ('grad_alt', r'^graduated with an alternate diploma$'),
    ('certificate', r'^received a certificate$'),
    ('max_age', r'^reached maximum age$'),
    ('died', r'^died$'),
    ('dropped_out', r'^dropped out$'),
    ('transferred_regular', r'^transferred to regular education$'),
    ('moved_continuing', r'^moved, known to be continuing$'),
    ('total_school', r'^total exiting school$'),
    ('total_sped', r'^total exiting special education$'),
]


def extract_b_exit(fy):
    """Part B exiting, all disabilities, by race: {(code, race): (v,f)} (race 'all' = 'Age 14 to 21' total column)."""
    h, rows = read_table(B_EXIT_FILES[fy])
    cand = {}
    allcol = None
    for i, c in enumerate(h):
        n = _norm(c)
        if re.fullmatch(r'age ?14 to 21( total)?', n):
            allcol = i
            continue
        if re.search(r'\b(male|female)\b|english|learner|\bage\b|total|lep', n):
            continue
        r = race_of(c)
        if r:
            cand.setdefault(r, []).append(('5 r/e' in n or (r in ('aian', 'black', 'white', 'hispanic', 'asianpi') and fy <= 2009), i))
    # file with both 5- and 7-category columns (2008-09, 2009-10): decide by data presence
    ne = nebraska(rows)
    out = {}
    pick = {}
    for r, lst in cand.items():
        pick[r] = [i for _, i in lst]
    for row in ne:
        if cat_slug(row[3]) != 'all_disabilities':
            continue
        code = next((k for k, pat in EXIT_CODES if re.search(pat, row[2].strip().lower())), None)
        if code is None:
            continue
        if allcol is not None:
            out[(code, 'all')] = pv(row[allcol])
        for r, idxs in pick.items():
            # first column of the race with a non-dash value in ANY all-disability row decides (2008-10 carry two blocks)
            out.setdefault((code, r), [])
            out[(code, r)].append([pv(row[i]) for i in idxs])
    # collapse: for each (code, race) choose the first column that has a non-'-' value for any code of that race
    res = {}
    for (code, r), blocks in list(out.items()):
        if r == 'all':
            res[(code, r)] = blocks
            continue
    useidx = {}
    for r, idxs in pick.items():
        useidx[r] = 0
        for k in range(len(idxs)):
            if any(pv(row[idxs[k]])[1] != '-' for row in ne if cat_slug(row[3]) == 'all_disabilities' and len(row) > idxs[k]):
                useidx[r] = k
                break
    fin = {}
    for row in ne:
        if cat_slug(row[3]) != 'all_disabilities':
            continue
        code = next((k for k, pat in EXIT_CODES if re.search(pat, row[2].strip().lower())), None)
        if code is None:
            continue
        if allcol is not None:
            fin[(code, 'all')] = pv(row[allcol])
        for r, idxs in pick.items():
            fin[(code, r)] = pv(row[idxs[useidx[r]]])
    return fin


# ----- Part B discipline ----------------------------------------------------------------------------------------
B_DISC_FILES = {2006: 'bdiscipline2006-07.csv', 2007: 'bdiscipline2007-08.csv', 2008: 'bdiscipline2008-09.csv', 2009: 'bdiscipline2009-10.csv',
                2010: 'bdiscipline2010-11.csv', 2011: 'bdiscipline2011-12.csv', 2012: 'bdiscipline2012-13.csv', 2013: 'bdiscipline2013-14.csv',
                2014: 'bdiscipline2014-15.csv', 2015: 'bdiscipline2015-16.csv', 2016: 'bdiscipline2016-17.csv', 2017: 'bdiscipline2017-18.csv',
                2018: 'bdiscipline2018-19.csv', 2019: 'bdiscipline2019-20.csv', 2020: 'bdiscipline2020-21.csv', 2021: 'bdiscipline2021-22.csv',
                2022: 'bdiscipline2022-23.csv', 2023: 'bdiscipline2023-24.csv'}
def disc_measure(h):
    """canonical measure of a discipline header: children suspended/expelled out of school (oss) or in school (iss) for more
    than 10 days (gt10) or 10 days or less (le10); None for every other column."""
    n = _norm(h)
    if 'suspen' not in n or 'totaling' in n or 'expulsion' in n and 'suspen' not in n:
        return None
    oss = bool(re.search(r'\boss\b|out-of-school|w/out', n))
    iss = bool(re.search(r'\biss\b|in-school|w/in', n))
    if oss == iss:
        return None
    gt = bool(re.search(r'more than 10|greater than 10', n))
    le = bool(re.search(r'10 days or less|10 or less', n))
    if gt == le:
        return None
    return ('oss' if oss else 'iss') + ('_gt10' if gt else '_le10')


def extract_b_discipline(fy):
    """Part B discipline: {(measure, race): (v,f)} for race rows + all-disabilities row. Measures = children (unduplicated)."""
    h, rows = read_table(B_DISC_FILES[fy])
    cols = {}
    for i, c in enumerate(h):
        k = disc_measure(c)
        if k:
            cols.setdefault(k, i)
    out = {}
    for r in nebraska(rows):
        lab = r[2].strip()
        race = race_of(lab)
        if lab.lower() == 'all disabilities' or lab.lower() == 'total':
            race = 'all'
        if not race:
            continue
        for k, i in cols.items():
            out[(k, race)] = pv(r[i])
    return out, cols, h


# ----- Part C exiting (2010-11 on: the reason taxonomy is stable from then) ---------------------------------------
C_EXIT_FILES = {2010: 'cexiting2010-11.csv', 2011: 'cexiting2011-12.csv', 2012: 'cexiting2012-13.csv', 2013: 'cexiting2013-14.csv',
                2014: 'cexiting2014-15.csv', 2015: 'cexiting2015-16.csv', 2016: 'cexiting2016-17.csv', 2017: 'cexiting2017-18.csv',
                2018: 'cexiting2018-19.csv', 2019: 'cexiting2019-20.csv', 2020: 'cexiting2020-21.csv', 2021: 'cexiting2021-22.csv',
                2022: 'cexiting2022-23.csv', 2023: 'cexiting2023-24-1.csv'}


def extract_c_exit(fy):
    h, rows = read_table(C_EXIT_FILES[fy])
    allcol = next(i for i, c in enumerate(h) if re.fullmatch(r'ages? birth through 2', c.lower()))
    rcols = {}
    for i, c in enumerate(h):
        n = c.lower()
        if i <= allcol or re.search(r'male|female|total|gender|r/e', n):
            continue
        r = race_of(c)
        if r and r not in rcols:
            rcols[r] = i
    out = {}
    for row in nebraska(rows):
        s = re.sub(r'\s+', ' ', row[2].strip().lower().replace(',', ''))   # 2014-15..2016-17 print "Part B eligible exiting Part C" (no comma)
        code = ('total' if s == 'total number exiting' else 'part_b_exiting' if s in ('part b eligible', 'part b eligible exiting part c')
                else 'part_b_continuing' if s in ('part b eligible continuing in part c', 'part b eligible continuning in part c', 'part b eligible continuing part c') else None)
        if not code:
            continue
        out[(code, 'all')] = pv(row[allcol])
        for r, i in rcols.items():
            out[(code, r)] = pv(row[i])
    return out
