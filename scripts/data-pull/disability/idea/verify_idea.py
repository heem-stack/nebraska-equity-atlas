"""Independent verification of the staged IDEA Section 618 Nebraska rows.

DIFFERENT CODE PATH from build_idea.py / extract_idea.py: it does NOT import them. It re-reads the raw cached CSVs with pandas
(positional columns for the 2012+ Part B file layout, substring/column-name tests elsewhere), re-reads the Census PEP files
with pandas group-bys, and cross-checks Part B/C counts against the *static-table workbooks* (a second published form of
the same collection; parsed by static_ne_cache.py).

Outputs: scripts/data-pull/disability/idea/verify_result.json (summary, every disagreement, reconciliation results).
Run: python -I scripts/data-pull/disability/idea/verify_idea.py
"""
import collections, json, math, os, random, re, sys
import pandas as pd

REPO = r'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas'
VER = r'C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/idea'
OUTJSON = os.path.join(REPO, 'scripts/data-pull/disability/idea/verify_result.json')
SEED = 20261224
RACES = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']
CATS = ['autism', 'deaf_blindness', 'developmental_delay', 'emotional_disturbance', 'hearing_impairment', 'intellectual_disability',
        'multiple_disabilities', 'orthopedic_impairment', 'other_health_impairment', 'specific_learning_disability',
        'speech_language_impairment', 'traumatic_brain_injury', 'visual_impairment']
STAGED = ['partb_count', 'partb_env', 'partc', 'partb_exit', 'partb_discipline', 'partc_exit']


# ---------------------------------------------------------------- raw readers (pandas) ---------------------------------
def raw(fn):
    df = pd.read_csv(os.path.join(VER, fn), header=None, dtype=str, keep_default_na=False, names=range(80),
                     encoding='utf-8-sig', encoding_errors='replace', on_bad_lines='skip')
    return df


_cache = {}


def table(fn):
    """-> (header list, list of Nebraska row lists)."""
    if fn in _cache:
        return _cache[fn]
    df = raw(fn)
    hi = next(i for i in range(15) if df.iat[i, 0].strip().lower() in ('year', 'school year'))
    hdr = [re.sub(r'\s+', ' ', str(x).strip()) for x in df.iloc[hi].tolist()]
    while hdr and hdr[-1] == '':
        hdr.pop()
    body = df.iloc[hi + 1:]
    key = body[1].map(lambda s: re.sub(r'[^a-z]', '', s.lower()))
    ne = body[key == 'nebraska'].values.tolist()
    _cache[fn] = (hdr, ne)
    return _cache[fn]


def cell(s):
    """-> (number|None, flag)."""
    t = str(s).strip().replace(',', '')
    if t in ('', '-'):
        return None, '-'
    if t.lower() == 'x':
        return None, 'x'
    if t == '*':
        return None, '*'
    try:
        v = float(t)
    except ValueError:
        return None, '?'
    return (int(v) if v == int(v) else v), None


def race_tok(h):
    low = h.lower()
    if 'two or more' in low or 'multiple races' in low or low.endswith(' mu') or '- mu' in low:
        return 'multiracial'
    if ('asian' in low and 'pacific' in low and 'hawaiian' not in low):
        return 'asianpi'
    if 'hawaiian' in low or 'pacific island' in low or low.endswith(' pi') or '- pi' in low:
        return 'nhpi'
    if 'indian' in low or 'alaska' in low or low.endswith(' am') or '- am' in low:
        return 'aian'
    if 'asian' in low or low.endswith(' as') or '- as' in low:
        return 'asian'
    if 'black' in low or low.endswith(' bl') or '- bl' in low:
        return 'black'
    if 'white' in low or low.endswith(' wh') or '- wh' in low:
        return 'white'
    if 'hispanic' in low or 'latino' in low or 'lalino' in low or low.endswith(' hi') or '- hi' in low:
        return 'hispanic'
    return None


def cat_tok(s):
    low = s.lower().strip()
    for k, v in (('all disab', 'all_disabilities'), ('autism', 'autism'), ('deaf', 'deaf_blindness'), ('developmental', 'developmental_delay'),
                 ('emotional', 'emotional_disturbance'), ('hearing', 'hearing_impairment'), ('retardation', 'intellectual_disability'),
                 ('intellectual', 'intellectual_disability'), ('multiple', 'multiple_disabilities'), ('orthopedic', 'orthopedic_impairment'),
                 ('other health', 'other_health_impairment'), ('specific learning', 'specific_learning_disability'),
                 ('speech', 'speech_language_impairment'), ('traumatic', 'traumatic_brain_injury'), ('visual', 'visual_impairment')):
        if k in low:
            return v
    return None


# ---------------------------------------------------------------- Part B counts ----------------------------------------
B_FILE = {2012: 'bchildcountandedenvironments2012.csv', 2013: 'bchildcountandedenvironments2013.csv', 2014: 'bchildcountandedenvironments2014.csv',
          2015: 'bchildcountandedenvironments2015.csv', 2016: 'bchildcountandedenvironments2016.csv', 2017: 'bchildcountandedenvironments2017-18.csv',
          2018: 'bchildcountandedenvironments2018-19.csv', 2019: 'bchildcountandedenvironments2019-20.csv',
          2020: 'bchildcountandedenvironment2020-21.csv', 2021: 'bchildcountandedenvironment2021-22.csv',
          2022: 'bchildcountandedenvironment2022-23.csv', 2023: 'bchildcountandedenvironment2023-24.csv', 2024: 'bchildcountandedenvironment2024-25.csv'}
# fixed 0-based column positions of the 7 race columns (order: AIAN, Asian, Black, Hispanic, NHPI, Two+, White) + all-race total, per layout
POS = {  # layout -> (ec races start, ec total, sa races start, sa total)
    '2012': (4, 15, 24, 19), '2013-18': (7, 18, 43, 38), '2019': (10, 22, 53, 47), '2020+': (7, 18, 46, 40)}
ORDER = ['aian', 'asian', 'black', 'hispanic', 'nhpi', 'multiracial', 'white']


def layout(fy):
    return '2012' if fy == 2012 else '2013-18' if fy <= 2018 else '2019' if fy == 2019 else '2020+'


def b_rows_2012(fy):
    """{(env_lower, cat, band): {race: (v,f)}} for the 2012+ SEA file using fixed positions; band by env name."""
    hdr, ne = table(B_FILE[fy])
    ecs, ect, sas, sat = POS[layout(fy)]
    # sanity: the positional race columns must carry the expected race words (guards the hand-typed positions)
    for off, name in enumerate(ORDER):
        for start in (ecs, sas):
            assert race_tok(hdr[start + off]) == name, (fy, start + off, hdr[start + off], name)
    out = {}
    for r in ne:
        env = re.sub(r'\s+', ' ', r[2].strip()).lower().replace(' of the day', ' of day')
        cat = cat_tok(r[3])
        # band of the env row: 'ec' if the environment is an early-childhood one, else school-age
        ec = ('early childhood' in env) or ('age 3-5' in env) or env.startswith('services in') or env in ('separate class', 'home', 'service provider location')
        band = 'ec' if ec else 'sa'
        st, tot = (ecs, ect) if band == 'ec' else (sas, sat)
        d = {'all': cell(r[tot])}
        if layout(fy) == '2019' and band == 'ec' and d['all'][0] is None and d['all'][1] == '-':
            d['all'] = cell(r[21])           # '(Early Childhood)' variant column when the plain one is blank
        for off, name in enumerate(ORDER):
            d[name] = cell(r[st + off])
        out[(env, cat, band)] = d
    return out


def b_counts(fy):
    """-> {(cat, race): (value3_21|None, 'ec:..;sa:..')} computed by summing the two published bands."""
    res = {}
    if fy >= 2012:
        rows = b_rows_2012(fy)
        for (env, cat, band), d in rows.items():
            if not env.startswith('total'):
                continue
            for race, c in d.items():
                res.setdefault((cat, race), {})[band] = c
    else:
        hdr, ne = table('bchildcount%d.csv' % fy)
        ci = next(i for i, h in enumerate(hdr) if h.lower() == 'disability')
        cand = {'ec': {}, 'sa': {}}          # band -> race -> {tag: column}
        for i, h in enumerate(hdr):
            low = h.lower()
            band = 'ec' if ('3 to 5' in low or '3-5' in low) else 'sa' if ('6 to 21' in low or '6-21' in low) else None
            if not band or 'total' in low or '3 to 21' in low:
                continue
            if low in ('age 3 to 5', 'age 6 to 21'):
                cand[band]['all'] = {'x': i}
                continue
            rt = race_tok(h)
            if rt:
                tag = '7' if '(7' in low else '5' if '(5' in low else 'x'
                cand[band].setdefault(rt, {})[tag] = i
        # the 7-category block counts only if Nebraska reports numbers in it (the 2008-09 files carry an empty block)
        use7 = any(cell(r[d['7']])[0] is not None for r in ne for b in cand for d in cand[b].values() if '7' in d)
        for r in ne:
            cat = cat_tok(r[ci])
            for b in ('ec', 'sa'):
                for race, d in cand[b].items():
                    if race == 'asianpi':
                        continue
                    order = ['7', 'x'] if use7 else ['5', 'x']
                    col = next((d[tg] for tg in order if tg in d), None)
                    if col is None:
                        continue
                    res.setdefault((cat, race), {})[b] = cell(r[col])
    out = {}
    for k, bands in res.items():
        e, s = bands.get('ec', (None, '-')), bands.get('sa', (None, '-'))
        out[k] = (e[0] + s[0] if e[0] is not None and s[0] is not None else None, 'ec:%s;sa:%s' % (e[1] or 'n', s[1] or 'n'))
    return out


# ---------------------------------------------------------------- PEP (pandas group-bys) -------------------------------
def pep():
    files = [(os.path.join(REPO, 'scripts/data-pull/.cache/disability/raw/pep_v2020_alldata6.csv'), range(2010, 2020)),
             (os.path.join(REPO, 'scripts/data-pull/.cache/disability/raw/pep_v2024_alldata6.csv'), range(2020, 2025))]
    out = {}
    for path, years in files:
        df = pd.read_csv(path, dtype=str, encoding='utf-8-sig', encoding_errors='replace')
        df = df[(df['STATE'].str.zfill(2) == '31') & (df['SEX'] == '0') & (df['AGE'] != '999')].copy()
        df['AGE'] = df['AGE'].astype(int)
        for y in years:
            df['p'] = df['POPESTIMATE%d' % y].astype(int)
            def tot(sub, lo, hi):
                return int(sub[(sub.AGE >= lo) & (sub.AGE <= hi)]['p'].sum())
            for lo, hi, tag in ((3, 21, '3-21'), (0, 2, '0-2')):
                out[(y, 'all', tag)] = tot(df[df.ORIGIN == '0'], lo, hi)
                out[(y, 'hispanic', tag)] = tot(df[df.ORIGIN == '2'], lo, hi)
                for code, nm in (('1', 'white'), ('2', 'black'), ('3', 'aian'), ('4', 'asian'), ('5', 'nhpi'), ('6', 'multiracial')):
                    out[(y, nm, tag)] = tot(df[(df.ORIGIN == '1') & (df.RACE == code)], lo, hi)
    return out


# ---------------------------------------------------------------- oracle -----------------------------------------------
def pct(n, d):
    return 100.0 * n / d if (n is not None and d) else None


def oracle():
    """-> {(indicator_id, race, year): (value|None, numerator|None, denominator|None)} recomputed from raw."""
    O = {}
    P = pep()
    cnt = {fy: b_counts(fy) for fy in range(2005, 2025)}
    # --- Part B counts, shares, rates
    for fy in range(2005, 2025):
        yr = fy + 1
        for (cat, race), (v, _) in cnt[fy].items():
            if cat is None or (race == 'asianpi'):
                continue
            O[('dd.idea_b.child_count.' + cat, race, yr)] = (v, None, None)
            if cat != 'all_disabilities':
                den = cnt[fy].get(('all_disabilities', race), (None,))[0]
                O[('dd.idea_b.category_share.' + cat, race, yr)] = (pct(v, den), v, den)
        if fy >= 2010:
            for race in ['all'] + RACES:
                n = cnt[fy].get(('all_disabilities', race), (None,))[0]
                d = P.get((fy, race, '3-21'))
                O[('dd.idea_b.served_rate.all_disabilities', race, yr)] = (pct(n, d), n, d)
    # --- Part B environments (2012+)
    SA = {'regular_class_80plus': 'inside regular class 80% or more of day', 'regular_class_40_79': 'inside regular class 40% through 79% of day',
          'regular_class_lt40': 'inside regular class less than 40% of day', 'homebound_hospital': 'homebound/hospital',
          'correctional_facilities': 'correctional facilities', 'parentally_placed_private': 'parentally placed in private schools'}
    for fy in range(2012, 2025):
        rows = b_rows_2012(fy)
        yr = fy + 1
        sa_total = {k[1]: v for k, v in rows.items() if k[0].startswith('total') and k[2] == 'sa'}
        ec_total = {k[1]: v for k, v in rows.items() if k[0].startswith('total') and k[2] == 'ec'}
        for key, envname in SA.items():
            for cat in (['all_disabilities'] + CATS if key == 'regular_class_80plus' else ['all_disabilities']):
                a = rows.get((envname, cat, 'sa')); t = sa_total.get(cat)
                if not a or not t:
                    continue
                for race in (['all'] + RACES if cat == 'all_disabilities' else ['all']):
                    n, den = a[race][0], t[race][0]
                    O[('dd.idea_b.env_school_age.%s.%s' % (key, cat), race, yr)] = (pct(n, den), n, den)
        for key, pats in {'separate_school': ('separate school, school age', 'separate school, age 6-21'),
                          'residential_facility': ('residential facility, school age', 'residential facility, age 6-21')}.items():
            a = next((rows[(p, 'all_disabilities', 'sa')] for p in pats if (p, 'all_disabilities', 'sa') in rows), None)
            t = sa_total.get('all_disabilities')
            if a and t:
                for race in ['all'] + RACES:
                    O[('dd.idea_b.env_school_age.%s.all_disabilities' % key, race, yr)] = (pct(a[race][0], t[race][0]), a[race][0], t[race][0])
        EC = {'regular_10plus_services_in_program': 'services in regular early childhood program (attend at least 10 hours)',
              'regular_10plus_services_elsewhere': 'services in other location than regular early childhood program (attend at least 10 hours)',
              'regular_lt10_services_in_program': 'services in regular early childhood program (attend less than 10 hours)',
              'regular_lt10_services_elsewhere': 'services in other location than regular early childhood program (attend less than 10 hours)',
              'separate_class': 'separate class', 'home': 'home', 'service_provider_location': 'service provider location'}
        for key, envname in EC.items():
            a = rows.get((envname, 'all_disabilities', 'ec')); t = ec_total.get('all_disabilities')
            if a and t:
                for race in ['all'] + RACES:
                    O[('dd.idea_b.env_early_childhood.%s.all_disabilities' % key, race, yr)] = (pct(a[race][0], t[race][0]), a[race][0], t[race][0])
        for key, pats in {'separate_school': ('separate school, early childhood', 'separate school, age 3-5'),
                          'residential_facility': ('residential facility, early childhood', 'residential facility, age 3-5')}.items():
            a = next((rows[(p, 'all_disabilities', 'ec')] for p in pats if (p, 'all_disabilities', 'ec') in rows), None)
            t = ec_total.get('all_disabilities')
            if a and t:
                for race in ['all'] + RACES:
                    O[('dd.idea_b.env_early_childhood.%s.all_disabilities' % key, race, yr)] = (pct(a[race][0], t[race][0]), a[race][0], t[race][0])
    return O, cnt, P


# ---------------------------------------------------------------- main -------------------------------------------------
def load_staged():
    rows = []
    for s in STAGED:
        rows += json.load(open(os.path.join(REPO, 'public/data/geo_indicators_disability_idea_%s.json' % s), encoding='utf-8'))
    return rows


def same(a, b):
    if a is None or b is None:
        return a is None and b is None
    return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)


def main():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import verify_idea_more as VM
    staged = load_staged()
    O, cnt, P = oracle()
    O.update(VM.oracle_more(table, cell, race_tok, cat_tok, cnt, P))
    rng = random.Random(SEED)
    res = {'seed': SEED, 'staged_rows': len(staged), 'compared': 0, 'agree': 0, 'no_oracle': 0, 'disagreements': [], 'by_family': {}}
    sample_ids = set(rng.sample(range(len(staged)), min(600, len(staged))))
    sample = {'n': 0, 'agree': 0}
    nonnull = {'n': 0, 'agree': 0}
    for idx, r in enumerate(staged):
        key = (r['indicator_id'], r['race_group'], r['year'])
        fam = '.'.join(r['indicator_id'].split('.')[:3])
        fb = res['by_family'].setdefault(fam, {'compared': 0, 'agree': 0, 'no_oracle': 0})
        o = O.get(key)
        if o is None:
            res['no_oracle'] += 1
            fb['no_oracle'] += 1
            if len(res.setdefault('no_oracle_examples', [])) < 25:
                res['no_oracle_examples'].append({'id': key[0], 'race': key[1], 'year': key[2], 'staged_value': r['value'], 'suppressed': r['suppressed']})
            continue
        ov, on, od = o[:3]
        ok = same(r['value'], ov) and (r['suppressed'] == (ov is None))
        if r.get('numerator') is not None and on is not None:
            ok = ok and same(r['numerator'], on)
        if r.get('denominator') is not None and od is not None:
            ok = ok and same(r['denominator'], od)
        res['compared'] += 1
        fb['compared'] += 1
        if idx in sample_ids:
            sample['n'] += 1
            sample['agree'] += int(ok)
        if r['value'] is not None:
            nonnull['n'] += 1
            nonnull['agree'] += int(ok)
        if ok:
            res['agree'] += 1
            fb['agree'] += 1
        else:
            res['disagreements'].append({'id': key[0], 'race': key[1], 'year': key[2], 'staged': [r['value'], r.get('numerator'), r.get('denominator'), r['suppressed']],
                                         'recomputed': [ov, on, od]})
    res['agreement_rate_all_compared'] = res['agree'] / res['compared'] if res['compared'] else None
    res['sample'] = {'size': sample['n'], 'agree': sample['agree'], 'rate': sample['agree'] / sample['n'] if sample['n'] else None}
    res['non_suppressed_values'] = {'n': nonnull['n'], 'agree': nonnull['agree'], 'rate': nonnull['agree'] / nonnull['n'] if nonnull['n'] else None}
    res['reconciliation'] = VM.reconcile(table, cell, race_tok, cat_tok, cnt, b_rows_2012, B_FILE, RACES, CATS)
    res['static_cross_check'] = VM.static_check(staged, VER)
    json.dump(res, open(OUTJSON, 'w', encoding='utf-8'), indent=1, default=str)
    print('staged', res['staged_rows'], 'compared', res['compared'], 'agree', res['agree'], 'no_oracle', res['no_oracle'],
          'rate %.6f' % res['agreement_rate_all_compared'], '| sample', res['sample'], '| disagreements', len(res['disagreements']))
    print('reconciliation', {k: (v['checked'], v['failed']) for k, v in res['reconciliation'].items()})
    print('static', {k: v for k, v in res['static_cross_check'].items() if k in ('checked', 'agree', 'years')})


if __name__ == '__main__':
    main()
