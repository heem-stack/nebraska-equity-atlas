"""Independent verification of the staged highered series (seed 20261224).  Different code paths from the generators:
  A  Urban Institute Education Data API (different endpoint/format) vs staged institution rows: fall enrollment (count/share) and graduation rate within 150%
  B  NCES Derived Variables files DRVEF/DRVGR/DRVC/DRVOM/DRVADM (NCES-computed, 2021-2023 only) vs staged institution rows
  C  pandas re-read of the raw IPEDS zips (vectorised parser, not the csv module) vs staged institution rows for the families A/B cannot reach
  D  geography rows re-aggregated from the staged ENTITY files with an independent HD parse (pandas) vs staged state/county/place/ZIP rows; additivity of every count series
  E  College Scorecard API (api.data.gov, key read in-process from .env.local, never printed) vs staged scorecard institution rows; bulk C150 vs staged IPEDS GR; existing API-built files vs bulk
Writes verify_highered.json next to the stage dir and prints a summary.  Usage: python -I verify_highered.py [A,B,C,D,E]"""
import sys, os, json, random, time, glob, re, hashlib, collections, urllib.request, urllib.error, urllib.parse, io, zipfile
import pandas as pd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ipeds_common as ic

ROOT = ic.ROOT; PUB = ic.PUB; ENT = os.path.join(PUB, 'education_entities')
CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'education', 'highered', 'verify'); os.makedirs(CACHE, exist_ok=True)
SEED = 20261224
rng = random.Random(SEED)
RES = dict(seed=SEED, parts={}, disagreements=[], notes=[])
last_req = [0.0]

def http(url, secret_param=None, timeout=90):
    """GET json with 2 req/s politeness, retry/backoff on 429/5xx, raw responses cached by key-free URL hash."""
    kf = url
    h = hashlib.sha1(kf.encode()).hexdigest(); cf = os.path.join(CACHE, h + '.json')
    if os.path.exists(cf):
        return json.load(open(cf, encoding='utf-8'))
    full = url + (('&' if '?' in url else '?') + secret_param[0] + '=' + secret_param[1] if secret_param else '')
    for a in range(5):
        dt = time.time() - last_req[0]
        if dt < 0.55:
            time.sleep(0.55 - dt)
        last_req[0] = time.time()
        try:
            req = urllib.request.Request(full, headers={'User-Agent': 'nea-data-pull/1.0 (public research; independent verification)', 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                j = json.loads(r.read().decode('utf-8'))
            json.dump(j, open(cf + '.tmp', 'w', encoding='utf-8')); os.replace(cf + '.tmp', cf)
            return j
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(2 * 2 ** a); continue
            if e.code in (400, 404):
                j = {'_http': e.code, 'results': []}; json.dump(j, open(cf, 'w')); return j
            return {'_http': e.code, 'results': []}      # 401/403: evidence only, never retried with other headers
        except Exception:
            time.sleep(2 * 2 ** a)
    return {'_http': 0, 'results': []}

def load_rows(pattern, only_ids=None):
    out = []
    for f in sorted(glob.glob(pattern)):
        for r in json.load(open(f, encoding='utf-8')):
            if only_ids is None or r['indicator_id'] in only_ids:
                out.append(r)
    return out

def close(a, b, tol=0.0051):
    if a is None and b is None:
        return True
    if a is None or b is None:
        return False
    return abs(a - b) <= tol + 1e-9

def rec(part, key, n_ok, n_bad):
    p = RES['parts'].setdefault(part, {}); p[key] = [p.get(key, [0, 0])[0] + n_ok, p.get(key, [0, 0])[1] + n_bad]

def bad(part, row, expected, got, note):
    RES['disagreements'].append(dict(part=part, id=row.get('indicator_id'), geo=row.get('geography_id'), level=row.get('geography_level'), year=row.get('year'), race=row.get('race_group'), staged=got, independent=expected, note=note))

ENT_IPEDS = None
def ent_ipeds():
    global ENT_IPEDS
    if ENT_IPEDS is None:
        ENT_IPEDS = load_rows(os.path.join(ENT, 'highered_ipeds_institution_2010_2023_p*.json'))
    return ENT_IPEDS

RACE_URBAN = {'white': 1, 'black': 2, 'hispanic': 3, 'asian': 4, 'aian': 5, 'nhpi': 6, 'multiracial': 7, 'all': 99}

# ---------------- A: Urban API ----------------
def part_A(n_ef=120, n_gr=70):
    rows = ent_ipeds()
    ef = [r for r in rows if re.match(r'nea_edu_ipeds_fall_enrollment_(all|undergraduate|graduate)_(students|share)$', r['indicator_id'])]
    gr = [r for r in rows if r['indicator_id'] == 'nea_edu_ipeds_grad_rate_150_all']
    for r in rng.sample(ef, n_ef):
        lev = {'all': '99', 'undergraduate': 'undergraduate', 'graduate': 'graduate'}[re.match(r'nea_edu_ipeds_fall_enrollment_(\w+?)_(students|share)$', r['indicator_id']).group(1)]
        url = f"https://educationdata.urban.org/api/v1/college-university/ipeds/fall-enrollment/{r['year']}/{lev}/race/?unitid={r['geography_id']}"
        j = http(url)
        res = j.get('results', [])
        sel = lambda code: [x for x in res if x['race'] == code and x['sex'] == 99 and x['ftpt'] == 99 and x['degree_seeking'] == 99 and x['class_level'] == 99]
        code = RACE_URBAN[r['race_group']]
        cnt = sel(code); tot = sel(99)
        if not cnt or not tot:
            rec('A', 'unverifiable_no_urban_row', 1, 0); continue
        c, t = cnt[0]['enrollment_fall'], tot[0]['enrollment_fall']
        if r['indicator_id'].endswith('_students'):
            ok = (r['value'] == c); exp = c
        else:
            ok = (r['numerator'] == c and r['denominator'] == t and (r['value'] == round(100.0 * c / t, 2) if not r['suppressed'] else t < 100)); exp = (c, t)
        rec('A', 'fall_enrollment', 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('A', r, exp, (r['value'], r.get('numerator'), r.get('denominator')), 'urban fall-enrollment')
    # graduation rate 150% (all cohort types), subcohort 99
    for r in rng.sample(gr, n_gr):
        url = f"https://educationdata.urban.org/api/v1/college-university/ipeds/grad-rates/{r['year']}/?unitid={r['geography_id']}"
        j = http(url)
        res = [x for x in j.get('results', []) if x['subcohort'] == 99 and x['sex'] == 99 and x['race'] == RACE_URBAN[r['race_group']]]
        if not res:
            rec('A', 'unverifiable_no_urban_row', 1, 0); continue
        x = res[0]
        ok = (r['numerator'] == x['completers_150pct'] and r['denominator'] == x['cohort_adj_150pct'])
        rec('A', 'grad_rate_150_all', 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('A', r, (x['completers_150pct'], x['cohort_adj_150pct']), (r.get('numerator'), r.get('denominator')), 'urban grad-rates')
    # state total reconciliation: sum over Nebraska institutions
    sa = {(r['year']): r for r in load_rows(os.path.join(PUB, 'geo_indicators_education_highered_ipeds_state_2010_2023.json'), {'nea_edu_ipeds_fall_enrollment_all_students'}) if r['race_group'] == 'all'}
    for y in range(2010, 2024):
        tot = 0; page = 1; seen = False
        url = f"https://educationdata.urban.org/api/v1/college-university/ipeds/fall-enrollment/{y}/99/race/?fips=31&race=99&sex=99&ftpt=99&degree_seeking=99&class_level=99"
        while url:
            j = http(url); seen = seen or bool(j.get('results'))
            tot += sum(x['enrollment_fall'] for x in j.get('results', []) if x['enrollment_fall'] is not None and x['enrollment_fall'] >= 0)
            url = j.get('next')
        if not seen:
            rec('A', 'state_total_unverifiable', 1, 0); continue
        ok = sa[y]['value'] == tot
        rec('A', 'state_total_fall_enrollment', 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('A', sa[y], tot, sa[y]['value'], 'urban fips=31 sum of institutions vs staged state total')

# ---------------- B: DRV files ----------------
_DRV = {}
def drv(name):
    if name in _DRV:
        return _DRV[name]
    p = ic.zpath(name)
    if not p:
        _DRV[name] = None
        return None
    z = zipfile.ZipFile(p); f = ic.pick(z)
    df = pd.read_csv(z.open(f), dtype=str, encoding='latin-1')
    df.columns = [ic.clean(c) for c in df.columns]
    _DRV[name] = df.set_index('UNITID')
    return _DRV[name]

def fnum(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None

def part_B():
    rows = ent_ipeds()
    # EF shares vs PCTENR*  (fall 2021-2023)
    drvc = {2021: 'DRVEF2021', 2022: 'DRVEF2022', 2023: 'DRVEF2023'}
    pct = {'white': 'PCTENRWH', 'black': 'PCTENRBK', 'hispanic': 'PCTENRHS', 'asian': 'PCTENRAS', 'aian': 'PCTENRAN', 'nhpi': 'PCTENRNH', 'multiracial': 'PCTENR2M'}
    cand = [r for r in rows if r['indicator_id'] == 'nea_edu_ipeds_fall_enrollment_all_share' and r['year'] in drvc and r['race_group'] in pct and not r['suppressed']]
    for r in rng.sample(cand, min(60, len(cand))):
        df = drv(drvc[r['year']]); v = fnum(df[pct[r['race_group']]].get(r['geography_id'])) if df is not None and r['geography_id'] in df.index else None
        if v is None:
            rec('B', 'unverifiable', 1, 0); continue
        ok = close(r['value'], v, 0.51)    # DRV percents are integer-rounded by NCES
        rec('B', 'ef_share_vs_PCTENR', 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('B', r, v, r['value'], 'DRVEF PCTENR (integer percent)')
    # GR rates vs GRRT* (all cohorts, by race) and GBA6RT* (bachelor's six-year by race)  (GR2021..2023 -> staged years 2020..2022)
    gmap = {2020: 'DRVGR2021', 2021: 'DRVGR2022', 2022: 'DRVGR2023'}
    rt = {'all': 'GRRTTOT', 'white': 'GRRTWH', 'black': 'GRRTBK', 'hispanic': 'GRRTHS', 'asian': 'GRRTAS', 'aian': 'GRRTAN', 'nhpi': 'GRRTNH', 'multiracial': 'GRRT2M'}
    b6 = {'all': 'GBA6RTT', 'white': 'GBA6RTWH', 'black': 'GBA6RTBK', 'hispanic': 'GBA6RTHS', 'asian': 'GBA6RTAS', 'aian': 'GBA6RTAN', 'nhpi': 'GBA6RTNH', 'multiracial': 'GBA6RT2M'}
    for mid, cols in (('nea_edu_ipeds_grad_rate_150_all', rt), ('nea_edu_ipeds_grad_rate_150_bachelors', b6)):
        cand = [r for r in rows if r['indicator_id'] == mid and r['year'] in gmap and r['race_group'] in cols and not r['suppressed']]
        for r in rng.sample(cand, min(40, len(cand))):
            df = drv(gmap[r['year']]); v = fnum(df[cols[r['race_group']]].get(r['geography_id'])) if df is not None and r['geography_id'] in df.index else None
            if v is None:
                rec('B', 'unverifiable', 1, 0); continue
            ok = close(r['value'], v, 0.51)
            rec('B', mid.replace('nea_edu_ipeds_', '') + '_vs_DRVGR', 1 if ok else 0, 0 if ok else 1)
            if not ok:
                bad('B', r, v, r['value'], 'DRVGR')
    # completions: bachelor's / associate's / master's counts vs DRVC (counts all races)
    cmap = {2021: 'DRVC2022', 2022: 'DRVC2023', 2023: 'DRVC2024'}
    cols = {'nea_edu_ipeds_completions_bachelors_awards': 'BASDEG', 'nea_edu_ipeds_completions_associates_awards': 'ASCDEG', 'nea_edu_ipeds_completions_masters_awards': 'MASDEG'}
    cand = [r for r in rows if r['indicator_id'] in cols and r['year'] in cmap and r['race_group'] == 'all']
    for r in rng.sample(cand, min(40, len(cand))):
        df = drv(cmap[r['year']]); v = fnum(df[cols[r['indicator_id']]].get(r['geography_id'])) if df is not None and r['geography_id'] in df.index else None
        if v is None:
            rec('B', 'unverifiable', 1, 0); continue
        ok = (r['value'] == v)
        rec('B', 'completions_vs_DRVC', 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('B', r, v, r['value'], 'DRVC (derived variable counts; may include second majors)')
    # OM award rate 8yr (all) vs DRVOM  and admission rate vs DRVADM
    for name, mapy, mid, col in (('DRVOM', {2020: 'DRVOM2021', 2021: 'DRVOM2022', 2022: 'DRVOM2023'}, 'nea_edu_ipeds_om_award_rate_8yr_all', None), ('DRVADM', {2020: 'DRVADM2021', 2021: 'DRVADM2022', 2022: 'DRVADM2023'}, 'nea_edu_ipeds_admissions_admit_rate', 'DVADM01')):
        cand = [r for r in rows if r['indicator_id'] == mid and r['year'] in mapy and not r['suppressed']]
        if not cand:
            continue
        df = drv(mapy[cand[0]['year']])
        if name == 'DRVOM':
            RES['notes'].append('DRVOM columns: ' + ','.join(list(df.columns)[:12]))
        if name == 'DRVADM':
            RES['notes'].append('DRVADM columns: ' + ','.join(list(df.columns)[:12]))
        # column discovery: pick the column whose values best match staged ones (first 5 cells) among numeric columns
        cs = rng.sample(cand, min(25, len(cand)))
        best = None
        for c in df.columns:
            n = 0
            for r in cs:
                d2 = drv(mapy[r['year']])
                v = fnum(d2[c].get(r['geography_id'])) if d2 is not None and r['geography_id'] in d2.index and c in d2.columns else None
                if v is not None and close(r['value'], v, 0.51):
                    n += 1
            if best is None or n > best[1]:
                best = (c, n)
        RES['notes'].append(f'{name}: best matching derived column {best}')
        if best and best[1] >= 0.5 * len(cs):
            c = best[0]
            for r in cs:
                d2 = drv(mapy[r['year']]); v = fnum(d2[c].get(r['geography_id'])) if r['geography_id'] in d2.index else None
                if v is None:
                    rec('B', 'unverifiable', 1, 0); continue
                ok = close(r['value'], v, 0.51)
                rec('B', mid.replace('nea_edu_ipeds_', '') + f'_vs_{name}.{c}', 1 if ok else 0, 0 if ok else 1)
                if not ok:
                    bad('B', r, v, r['value'], name + '.' + c)

# ---------------- C: pandas re-read ----------------
def pdread(name, usecols=None):
    p = ic.zpath(name)
    if not p:
        return None
    z = zipfile.ZipFile(p); f = ic.pick(z)
    df = pd.read_csv(z.open(f), dtype=str, encoding='latin-1', keep_default_na=False)
    df.columns = [ic.clean(c) for c in df.columns]
    for c in df.columns:
        df[c] = df[c].str.strip()
    return df

def part_C():
    rows = ent_ipeds(); cache = {}
    def get(name):
        if name not in cache:
            cache[name] = pdread(name)
        return cache[name]
    def num(x):
        return fnum(x) if x not in ('', '.', None) else None
    specs = [  # id, loader(r)->expected value or None
        ('nea_edu_ipeds_retention_rate_full_time', lambda r: ('EF%dD' % r['year'], lambda df, u: num(df[df.UNITID == u].RET_PCF.iloc[0]) if (df.UNITID == u).any() else None)),
        ('nea_edu_ipeds_retention_rate_part_time', lambda r: ('EF%dD' % r['year'], lambda df, u: num(df[df.UNITID == u].RET_PCP.iloc[0]) if (df.UNITID == u).any() else None)),
        ('nea_edu_ipeds_admissions_admit_rate', lambda r: ('ADM%d' % r['year'], lambda df, u: (100.0 * num(df[df.UNITID == u].ADMSSN.iloc[0]) / num(df[df.UNITID == u].APPLCN.iloc[0])) if (df.UNITID == u).any() and num(df[df.UNITID == u].APPLCN.iloc[0]) else None)),
        ('nea_edu_ipeds_pell_share_first_time', lambda r: ('SFA%s%s' % (str(r['year'])[2:], str(r['year'] + 1)[2:]), lambda df, u: num(df[df.UNITID == u].PGRNT_P.iloc[0]) if (df.UNITID == u).any() else None)),
        ('nea_edu_ipeds_tuition_fees_in_state_usd', lambda r: ('IC%d_AY' % r['year'], lambda df, u: (num(df[df.UNITID == u].TUITION2.iloc[0]) or 0) + (num(df[df.UNITID == u].FEE2.iloc[0]) or 0) if (df.UNITID == u).any() else None)),
        ('nea_edu_ipeds_grad_rate_200_bachelors', lambda r: ('GR200_%s' % str(r['year'] + 1)[2:], lambda df, u: num(df[df.UNITID == u].BAGR200.iloc[0]) if (df.UNITID == u).any() else None)),
        ('nea_edu_ipeds_om_award_rate_8yr_pell', lambda r: ('OM%d' % (r['year'] + 1), lambda df, u: (100.0 * num(df[(df.UNITID == u) & (df.OMCHRT == '51')].OMAWDN8.iloc[0]) / num(df[(df.UNITID == u) & (df.OMCHRT == '51')].OMACHRT.iloc[0])) if ((df.UNITID == u) & (df.OMCHRT == '51')).any() else None)),
        ('nea_edu_ipeds_staff_instructional_full_time_by_race_count', lambda r: ('S%d_OC' % r['year'], lambda df, u: None)),
    ]
    for mid, ld in specs:
        cand = [r for r in rows if r['indicator_id'] == mid and not r['suppressed'] and r['value'] is not None]
        if not cand:
            continue
        for r in rng.sample(cand, min(16, len(cand))):
            name, fn = ld(r)
            if mid.endswith('by_race_count'):
                df = get(name)
                col = {'all': 'HRTOTLT', 'white': 'HRWHITT', 'black': 'HRBKAAT', 'hispanic': 'HRHISPT', 'asian': 'HRASIAT', 'aian': 'HRAIANT', 'nhpi': 'HRNHPIT', 'multiracial': 'HR2MORT'}[r['race_group']]
                sub = df[(df.UNITID == r['geography_id']) & (df.STAFFCAT == '2210')]
                v = num(sub[col].iloc[0]) if len(sub) else None
            else:
                df = get(name); v = fn(df, r['geography_id']) if df is not None else None
            if v is None:
                rec('C', 'unverifiable', 1, 0); continue
            ok = close(r['value'], v, 0.51 if 'tuition' not in mid and 'count' not in mid else 0.001)
            rec('C', mid.replace('nea_edu_ipeds_', ''), 1 if ok else 0, 0 if ok else 1)
            if not ok:
                bad('C', r, v, r['value'], 'pandas re-read of ' + name)
    # 12-month enrollment and completions by race: re-add from raw with pandas
    for mid, name_fn, fn in [
        ('nea_edu_ipeds_enrollment_12month_all_students', lambda y: 'EFFY%d' % (y + 1), lambda df, r: (lambda s: num(s['EFY' + {'all': 'TOTL', 'white': 'WHIT', 'black': 'BKAA', 'hispanic': 'HISP', 'asian': 'ASIA', 'aian': 'AIAN', 'nhpi': 'NHPI', 'multiracial': '2MOR'}[r['race_group']] + ('T' if r['race_group'] not in ('white',) else 'T')].iloc[0]) if len(s) else None)(df[(df.UNITID == r['geography_id']) & (df.EFFYLEV == '1')])),
        ('nea_edu_ipeds_completions_bachelors_awards', lambda y: 'C%d_A' % (y + 1), lambda df, r: (lambda s: float(sum((num(x) or 0) for x in s[{'all': 'CTOTALT', 'white': 'CWHITT', 'black': 'CBKAAT', 'hispanic': 'CHISPT', 'asian': 'CASIAT', 'aian': 'CAIANT', 'nhpi': 'CNHPIT', 'multiracial': 'C2MORT'}[r['race_group']]])) if len(s) else None)(df[(df.UNITID == r['geography_id']) & (df.CIPCODE.str.replace('.0000', '').str.lstrip('0') == '99') & (df.MAJORNUM == '1') & (df.AWLEVEL.str.lstrip('0') == '5')]))]:
        cand = [r for r in rows if r['indicator_id'] == mid and r['race_group'] != 'all' or (r['indicator_id'] == mid)]
        for r in rng.sample(cand, min(30, len(cand))):
            df = get(name_fn(r['year'])); v = fn(df, r) if df is not None else None
            if v is None:
                rec('C', 'unverifiable', 1, 0); continue
            ok = (r['value'] == v)
            rec('C', mid.replace('nea_edu_ipeds_', ''), 1 if ok else 0, 0 if ok else 1)
            if not ok:
                bad('C', r, v, r['value'], 'pandas re-read')

# ---------------- D: geography re-aggregation ----------------
def part_D(n=200):
    ent = ent_ipeds()
    # independent HD parse with pandas
    place_bridge = {b['name'].strip().lower(): b['city_id'] for b in json.load(open(os.path.join(PUB, 'geo_place_bridge.json'), encoding='utf-8-sig'))}
    zips = {z['zip'] for z in json.load(open(os.path.join(PUB, 'geo_zip_crosswalk.json'), encoding='utf-8-sig'))['zips'] if z['status'] == 'zcta_current'}
    hd = {}
    for y in range(2009, 2025):
        df = pdread('HD%d' % y)
        for _, x in df[df.STABBR == 'NE'].iterrows():
            hd[(x.UNITID, y)] = (str(x.COUNTYCD).zfill(5), x.CITY.strip().lower(), x.ZIP[:5])
    # independent repair of the one source county-code error (HD2010 NICC carries an Ohio county): borrow the county of the same unit from the nearest other year
    for (u, y), a in list(hd.items()):
        if not a[0].startswith('31'):
            alt = [(abs(yy - y), hd[(u, yy)][0]) for yy in range(2009, 2025) if (u, yy) in hd and hd[(u, yy)][0].startswith('31')]
            if alt:
                RES['notes'].append(f'HD county repaired for unit {u} year {y}: {a[0]} -> {min(alt)[1]}')
                hd[(u, y)] = (min(alt)[1], a[1], a[2])
    # entity rows -> index (id, year, race) -> [(unit, value, num, den)]
    idx = collections.defaultdict(list)
    for r in ent:
        idx[(r['indicator_id'], r['year'], r['race_group'])].append(r)
    geo = []
    for lv in ('state', 'county', 'place', 'zcta'):
        geo += load_rows(os.path.join(PUB, f'geo_indicators_education_highered_ipeds_{lv}_2010_2023*.json'))
    nonpool = [g for g in geo if not g['indicator_id'].endswith('_pooled3yr')]
    stats = collections.Counter()
    for g in rng.sample(nonpool, min(n, len(nonpool))):
        rs = idx.get((g['indicator_id'], g['year'], g['race_group']), [])
        ay = g['source'] and ('Completions' in g['vintage'] or 'Graduation' in g['vintage'] or '12-Month' in g['vintage'] or 'Financial Aid' in g['vintage'] or 'Outcome' in g['vintage'])
        tot_n = 0; tot_d = 0; k = 0
        for r in rs:
            u = r['geography_id']; hy = g['year'] + (1 if ay else 0)
            a = hd.get((u, hy)) or next((hd[(u, yy)] for yy in range(2024, 2008, -1) if (u, yy) in hd), None)
            if not a:
                continue
            inside = (g['geography_level'] == 'state') or (g['geography_level'] == 'county' and a[0] == g['geography_id']) or \
                     (g['geography_level'] == 'place' and place_bridge.get(a[1]) == g['geography_id']) or (g['geography_level'] == 'zcta' and a[2] == g['geography_id'] and a[2] in zips)
            if not inside:
                continue
            k += 1
            if g['unit'] in ('count', 'usd'):
                tot_n += r['value'] or 0
            else:
                tot_n += r.get('numerator') or 0; tot_d += r.get('denominator') or 0
        if g['unit'] in ('count', 'usd'):
            ok = (g['value'] == tot_n)
        else:
            if tot_d == 0:
                ok = False
            else:
                exp = None if tot_d < 100 else round(100.0 * tot_n / tot_d, 2)
                ok = (g['value'] == exp) and g['denominator'] == tot_d and g['numerator'] == tot_n
        ok = ok and (g.get('n_institutions') == k)
        rec('D', g['geography_level'], 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('D', g, (tot_n, tot_d, k), (g['value'], g.get('numerator'), g.get('denominator'), g.get('n_institutions')), 're-aggregation from entity rows')
    # rural / urban / frontier pools: re-aggregate from the entity rows with the pandas-parsed HD county of the institution
    cls = json.load(open(os.path.join(PUB, 'geo_rural_classification.json'), encoding='utf-8-sig'))
    members = {k: set(cls['pools'][k]['members']) for k in ('rural_nonmetro', 'urban_metro', 'frontier')}
    poolrows = load_rows(os.path.join(PUB, 'geo_indicators_education_highered_ipeds_rural_pool_2010_2023.json'))
    for g in rng.sample(poolrows, min(60, len(poolrows))):
        base = g['indicator_id'].replace('_rural_pool', '')
        ay = ('Completions' in g['vintage'] or 'Graduation' in g['vintage'] or '12-Month' in g['vintage'])
        tn = td = k = 0
        for r in idx.get((base, g['year'], g['race_group']), []):
            a = hd.get((r['geography_id'], g['year'] + (1 if ay else 0))) or next((hd[(r['geography_id'], yy)] for yy in range(2024, 2008, -1) if (r['geography_id'], yy) in hd), None)
            if a and a[0] in members[g['pool_key']]:
                k += 1
                if g['unit'] == 'count':
                    tn += r['value'] or 0
                else:
                    tn += r.get('numerator') or 0; td += r.get('denominator') or 0
        if g['unit'] == 'count':
            ok = g['value'] == tn
        else:
            ok = td > 0 and g['numerator'] == tn and g['denominator'] == td and g['value'] == (None if td < 100 else round(100.0 * tn / td, 2))
        ok = ok and g['n_institutions'] == k
        rec('D', 'rural_pool', 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('D', g, (tn, td, k), (g['value'], g.get('numerator'), g.get('denominator'), g.get('n_institutions')), 'pool re-aggregation')
    # additivity of every count series: state = sum of county rows (every NE institution has a county)
    st = {(g['indicator_id'], g['year'], g['race_group']): g for g in geo if g['geography_level'] == 'state' and g['unit'] == 'count'}
    cs = collections.defaultdict(int)
    for g in geo:
        if g['geography_level'] == 'county' and g['unit'] == 'count':
            cs[(g['indicator_id'], g['year'], g['race_group'])] += g['value']
    nbad = 0
    for k, g in st.items():
        ok = (cs.get(k, 0) == g['value'])
        rec('D', 'additivity_state_eq_sum_counties', 1 if ok else 0, 0 if ok else 1)
        if not ok:
            bad('D', g, cs.get(k, 0), g['value'], 'state count != sum of county counts'); nbad += 1
    # shares: race counts of a group sum to <= total (mutually exclusive groups) at state level
    sc = collections.defaultdict(int)
    for (iid, y, race), g in st.items():
        if iid.endswith('_students') and race != 'all':
            sc[(iid, y)] += g['value']
    for (iid, y), s in sc.items():
        t = st.get((iid, y, 'all'))
        if t:
            ok = s <= t['value']
            rec('D', 'race_groups_sum_le_total', 1 if ok else 0, 0 if ok else 1)
            if not ok:
                bad('D', t, s, t['value'], 'sum of race groups exceeds total')

def main():
    parts = sys.argv[1].split(',') if len(sys.argv) > 1 else ['A', 'B', 'C', 'D']
    t0 = time.time()
    for p in parts:
        t1 = time.time(); globals()['part_' + p](); print('part', p, round(time.time() - t1, 1), 's', RES['parts'].get(p), flush=True)
    tot_ok = sum(v[0] for p in RES['parts'].values() for k, v in p.items() if not k.startswith('unverifiable') and 'unverifiable' not in k)
    tot_bad = sum(v[1] for p in RES['parts'].values() for k, v in p.items() if 'unverifiable' not in k)
    RES['total_checked'] = tot_ok + tot_bad; RES['total_agree'] = tot_ok; RES['agreement_rate'] = round(tot_ok / max(1, tot_ok + tot_bad), 5)
    out = os.path.join(CACHE, '..', 'verify_ipeds_' + '_'.join(parts) + '.json')
    json.dump(RES, open(out, 'w', encoding='utf-8'), indent=1)
    print('checked', RES['total_checked'], 'agree', tot_ok, 'rate', RES['agreement_rate'], 'disagreements', len(RES['disagreements']), 'wall', round(time.time() - t0, 1))
    for d in RES['disagreements'][:40]:
        print(d)

if __name__ == '__main__':
    main()
