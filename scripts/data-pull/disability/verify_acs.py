"""INDEPENDENT verification of the staged ACS disability rows (and of the sibling B18101 race rows already in the atlas).

Different code path from acs_pull.py on purpose:
  * the builder resolves variables by LABEL regex and fetches an explicit variable list; this script uses HARD-CODED variable NUMBERS (written from the table layouts
    by hand below) and fetches `get=group(<TABLE>)` for ONE geography at a time,
  * its own cache (C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/verify-cache), its own MOE code.
Samples a seeded random set of staged cells (>= 300; every level; published AND suppressed cells), recomputes value / numerator / denominator / MOE from the API
and compares: value within 0.006 (staged rounds to 2 decimals), counts exact, MOE within 0.02.  Writes verify_acs_result.json.
Usage: python verify_acs.py [n_per_group]
"""
import glob, hashlib, json, math, os, random, sys, time, urllib.parse, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402

VC = os.path.join(d.VERIFY_CACHE, 'verify-cache')
os.makedirs(VC, exist_ok=True)
KEY = d.c.key('CENSUS_API_KEY')
_last = [0.0]

# ---------------- explicit variable numbers (hand-written from the table layouts) ----------------
AGES6 = ['u5', '5_17', '18_34', '35_64', '65_74', '75p']
A_TOT = {'B18102': {'u5': 3, '5_17': 6, '18_34': 9, '35_64': 12, '65_74': 15, '75p': 18}}
A_TOT['B18103'] = A_TOT['B18102']
B_TOT = {'5_17': 3, '18_34': 6, '35_64': 9, '65_74': 12, '75p': 15}
for t in ('B18104', 'B18105', 'B18106'):
    A_TOT[t] = B_TOT
A_TOT['B18107'] = {'18_34': 3, '35_64': 6, '65_74': 9, '75p': 12}
FEMALE_OFFSET = {'B18102': 19, 'B18103': 19, 'B18104': 16, 'B18105': 16, 'B18106': 16, 'B18107': 13}
GROUP_AGES = {'all': AGES6, 'under18': ['u5', '5_17'], 'a18_64': ['18_34', '35_64'], 'a65p': ['65_74', '75p']}
TYPE_TABLE = {'hearing': 'B18102', 'vision': 'B18103', 'cognitive': 'B18104', 'ambulatory': 'B18105', 'selfcare': 'B18106', 'indepliving': 'B18107'}
SUF = {'': 'all', '_under18': 'under18', '_18_64': 'a18_64', '_65plus': 'a65p'}


def cells(iid):
    """-> (table, numerator variable numbers, denominator variable numbers, kind)  kind 'share' | 'median'"""
    p = iid.replace('acs5_', '')
    tbl = p.split('_')[0].upper()
    if tbl in ('B18102', 'B18103', 'B18104', 'B18105', 'B18106', 'B18107'):
        key = p.split('_')[1]
        rest = '_' + '_'.join(p.split('_')[2:])
        rest = rest[:-4]  # drop _pct
        sexes = ['m', 'f']
        ages = 'all'
        if rest in ('_male', '_female'):
            sexes = ['m'] if rest == '_male' else ['f']
        else:
            ages = SUF[rest if rest != '_' else '']
        num, den = [], []
        for ag in GROUP_AGES[ages]:
            if ag not in A_TOT[tbl]:
                continue
            for s in sexes:
                t = A_TOT[tbl][ag] + (FEMALE_OFFSET[tbl] if s == 'f' else 0)
                den.append(t); num.append(t + 1)
        return tbl, num, den, 'share'
    if tbl == 'C18108':
        if p == 'c18108_one_disability_pct': return tbl, [3, 7, 11], [2, 6, 10], 'share'
        if p == 'c18108_two_plus_disabilities_pct': return tbl, [4, 8, 12], [2, 6, 10], 'share'
        k = 3 if p.startswith('c18108_one') else 4
        ag = {'under18': 0, '18_64': 4, '65plus': 8}[p.split('_disabilities_')[1][:-4]]
        return tbl, [k + ag], [2 + ag], 'share'
    if tbl == 'C18120':
        E_w, U_w, N_w, E_n, U_n, N_n = 4, 7, 10, 5, 8, 11
        w = '_with_' in p
        E, U, N = (E_w, U_w, N_w) if w else (E_n, U_n, N_n)
        if p.startswith('c18120_employment_ratio'): return tbl, [E], [E, U, N], 'share'
        if p.startswith('c18120_unemployment_rate'): return tbl, [U], [E, U], 'share'
        return tbl, [E, U], [E, U, N], 'share'
    if tbl == 'C18121':
        w = '_with_' in p
        ft, lt, dn = (3, 6, 9) if w else (4, 7, 10)
        if p.startswith('c18121_worked_full_time'): return tbl, [ft], [ft, lt, dn], 'share'
        return tbl, [dn], [ft, lt, dn], 'share'
    if tbl == 'C18130':
        w = '_with_' in p
        ag = p.split('disability')[1][:-4].strip('_')
        # with-disability poverty cell / total cell; U18: 4/3 (with), 7/6 (without); 18-64: 11/10, 14/13; 65+: 18/17, 21/20
        W = {'under18': (4, 3), 'a18_64': (11, 10), 'a65p': (18, 17)}
        N = {'under18': (7, 6), 'a18_64': (14, 13), 'a65p': (21, 20)}
        key = {'under18': 'under18', '18_64': 'a18_64', '65plus': 'a65p', '': 'all'}[ag]
        tab = W if w else N
        if key == 'all':
            return tbl, [v[0] for v in tab.values()], [v[1] for v in tab.values()], 'share'
        return tbl, [tab[key][0]], [tab[key][1]], 'share'
    if tbl == 'C18131':
        w = '_with_' in p
        cellsw = [3, 6, 9, 12, 15] if w else [4, 7, 10, 13, 16]
        if p.startswith('c18131_below_200pct'): return tbl, cellsw[:4], cellsw, 'share'
        return tbl, cellsw[:1], cellsw, 'share'
    if tbl == 'B18135':
        w = '_with_' in p
        ag = p.split('disability_')[1][:-4]
        base = {'under19': 3 if w else 8, '19_64': 14 if w else 19, '65plus': 25 if w else 30}[ag]
        # layout under each disability-status total: +1 with coverage, +2 private, +3 public, +4 no coverage
        kind = 'uninsured' if '_uninsured_' in p else 'public' if '_public_coverage_' in p else 'private'
        off = {'uninsured': 4, 'public': 3, 'private': 2}[kind]
        return tbl, [base + off], [base], 'share'
    if tbl == 'B18140':
        w = '_with_' in p
        sex = 'male' if p.endswith('_male') else 'female' if p.endswith('_female') else 'all'
        n = {'all': 2, 'male': 3, 'female': 4}[sex] + (0 if w else 3)
        return tbl, [n], None, 'median'
    raise KeyError(iid)


def pause():
    w = 0.25 - (time.time() - _last[0])
    if w > 0: time.sleep(w)
    _last[0] = time.time()


def fetch(year, table, geo, gid):
    """one geography, whole table via group()"""
    if geo == 'state': q = 'for=state:31'
    elif geo == 'county': q = f'for=county:{gid[2:]}&in=state:31'
    elif geo == 'place': q = f'for=place:{gid[2:]}&in=state:31'
    elif geo == 'tract': q = f'for=tract:{gid[5:]}&in=state:31&in=county:{gid[2:5]}'
    elif geo == 'zcta': q = ('for=zip%20code%20tabulation%20area:' + gid) + ('&in=state:31' if year < 2020 else '')
    url = f'https://api.census.gov/data/{year}/acs/acs5?get=group({table})&{q}'
    ident = hashlib.sha1(url.encode()).hexdigest()
    cp = os.path.join(VC, ident + '.json')
    if os.path.exists(cp):
        return json.load(open(cp, encoding='utf-8'))
    for attempt in range(5):
        pause()
        try:
            with urllib.request.urlopen(url + f'&key={KEY}', timeout=120) as r:
                data = json.loads(r.read().decode('utf-8'))
            hdr, row = data[0], data[1]
            rec = dict(zip(hdr, row))
            json.dump(rec, open(cp, 'w', encoding='utf-8'))
            return rec
        except urllib.error.HTTPError as e:
            if e.code in (400, 404, 204): return None
            time.sleep(2 ** attempt)
        except Exception:
            time.sleep(2 ** attempt)
    return None


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f <= -999999 else f


def moe_prop(x, mx, y, my):
    p = x / y
    rad = mx ** 2 - (p ** 2) * (my ** 2)
    if rad < 0: rad = mx ** 2 + (p ** 2) * (my ** 2)
    return math.sqrt(rad) / y * 100


def recompute(row, rec):
    iid = row['indicator_id']
    tbl, num_i, den_i, kind = cells(iid)
    g = lambda i, sfx: num(rec.get(f'{tbl}_{i:03d}{sfx}'))
    if kind == 'median':
        return dict(value=g(num_i[0], 'E'), moe=g(num_i[0], 'M'))
    ne = [g(i, 'E') for i in num_i]; nm = [g(i, 'M') for i in num_i]
    de = [g(i, 'E') for i in den_i]; dm = [g(i, 'M') for i in den_i]
    if None in ne or None in de:
        return dict(value=None, den=None)
    x, y = sum(ne), sum(de)
    mx = math.sqrt(sum(m * m for m in nm if m is not None)); my = math.sqrt(sum(m * m for m in dm if m is not None))
    if y <= 0:
        return dict(value=None, den=y)
    return dict(value=100 * x / y, num=x, den=y, moe=moe_prop(x, mx, y, my))


NEW_ONLY = False


def sample_staged(n_per, rng):
    files = sorted(f for f in glob.glob(os.path.join(d.OUT, 'geo_indicators_disability_acs_*.json')) if 'b18101_race' not in f)
    by = {}
    for f in files:
        rows = json.load(open(f, encoding='utf-8'))
        for r in rows:
            if NEW_ONLY and r['year'] in (2019, 2024): continue
            sup = bool(r.get('suppressed'))
            key = (r['geography_level'], sup)
            by.setdefault(key, []).append(r)
    out = []
    for key, rows in by.items():
        k = min(len(rows), n_per if not key[1] else max(10, n_per // 4))
        out.extend(rng.sample(rows, k))
    return out


def sample_race_backfill(n, rng):
    out = []
    files = sorted(glob.glob(os.path.join(d.OUT, 'geo_indicators_disability_acs_b18101_race_*.json')))
    for f in files:
        rows = json.load(open(f, encoding='utf-8'))
        out.extend(rng.sample(rows, min(len(rows), max(10, n // max(1, len(files))))))
    return out[:n + 40]


def sample_b18101(n, rng):
    """sample the sibling race rows (all geographies and years) from public/data/geo_indicators_health_acs5_*"""
    out = []
    files = sorted(glob.glob(os.path.join(d.OUT, 'geo_indicators_health_acs5_*.json')))
    rng.shuffle(files)
    for f in files:
        if len(out) >= n: break
        rows = [r for r in json.load(open(f, encoding='utf-8')) if r['indicator_id'].startswith('acs5_b18101_disability') and r['race_group'] != 'x']
        if rows: out.extend(rng.sample(rows, min(len(rows), max(3, n // 40))))
    return out[:n]


RACE_LETTER = {'all': '', 'white': 'H', 'black': 'B', 'hispanic': 'I', 'asian': 'D', 'aian': 'C', 'nhpi': 'E', 'multiracial': 'G', 'other': 'F'}


def verify_b18101(rows):
    res = []
    for r in rows:
        tbl = 'B18101' + RACE_LETTER[r['race_group']]
        gid = r.get('place_fips') or r['geography_id']
        geo = r['geography_level']
        rec = fetch(int(r['year']), tbl, geo, gid)
        if rec is None:
            res.append(dict(indicator_id=r['indicator_id'], gid=r['geography_id'], year=r['year'], race=r['race_group'], status='no_api_record', staged=r.get('value'))); continue
        g = lambda i, s: num(rec.get(f'{tbl}_{i:03d}{s}'))
        if r['race_group'] == 'all':
            # B18101 (sex by age): male tot 3,6,9,12,15,18 (with = tot+1); female = +19; age sets as in the type tables
            m = {'u5': 3, '5_17': 6, '18_34': 9, '35_64': 12, '65_74': 15, '75p': 18}
            sets = GROUP_AGES['under18'] if 'under18' in r['indicator_id'] else GROUP_AGES['a18_64'] if '18_64' in r['indicator_id'] else GROUP_AGES['a65p'] if '65plus' in r['indicator_id'] else GROUP_AGES['all']
            di = [m[a] + o for a in sets for o in (0, 19)]; ni = [x + 1 for x in di]
        elif 'under18' in r['indicator_id']: ni, di = [3], [2]
        elif '18_64' in r['indicator_id']: ni, di = [6], [5]
        elif '65plus' in r['indicator_id']: ni, di = [9], [8]
        else: ni, di = [3, 6, 9], [2, 5, 8]
        ne = [g(i, 'E') for i in ni]; de = [g(i, 'E') for i in di]
        if None in ne or None in de or sum(de) <= 0:
            exp = None
        else:
            exp = round(100 * sum(ne) / sum(de), 2)
        sv = r.get('value')
        den_exp = None if None in de else int(round(sum(de)))
        ok = (sv is None and (exp is None or den_exp is None or den_exp < 100)) or (sv is not None and exp is not None and abs(sv - exp) <= 0.006 and (r.get('denominator') in (None, den_exp)))
        res.append(dict(indicator_id=r['indicator_id'], gid=r['geography_id'], geo=geo, year=r['year'], race=r['race_group'], staged=sv, recomputed=exp,
                        staged_den=r.get('denominator'), api_den=den_exp, status='agree' if ok else 'DISAGREE'))
    return res


def main():
    global NEW_ONLY
    n_per = int(sys.argv[1]) if len(sys.argv) > 1 else 40
    NEW_ONLY = len(sys.argv) > 2 and sys.argv[2] == 'new'
    rng = random.Random(20261223)
    staged = sample_staged(n_per, rng)
    res = []
    for r in staged:
        gid = r.get('place_fips') or r['geography_id']
        tbl = r['table']
        rec = fetch(int(r['year']), tbl, r['geography_level'], gid)
        if rec is None:
            res.append(dict(indicator_id=r['indicator_id'], gid=r['geography_id'], level=r['geography_level'], year=r['year'], status='no_api_record', suppressed=r.get('suppressed'))); continue
        e = recompute(r, rec)
        kind = cells(r['indicator_id'])[3]
        item = dict(indicator_id=r['indicator_id'], gid=r['geography_id'], level=r['geography_level'], year=r['year'], suppressed=bool(r.get('suppressed')),
                    staged=r.get('value'), recomputed=None if e.get('value') is None else round(e['value'], 2), staged_moe=r.get('moe'),
                    recomputed_moe=None if e.get('moe') is None else round(e['moe'], 2), staged_den=r.get('denominator'), api_den=e.get('den'))
        if r.get('suppressed'):
            reason = r.get('suppression_reason')
            ok = (reason == 'low_n' and e.get('den') is not None and e['den'] < 100 and e['den'] > 0) or (reason == 'zero_population' and e.get('den') == 0) or (reason == 'api_no_estimate' and (e.get('value') is None))
            item['reason'] = reason
        else:
            if kind == 'median':
                ok = e.get('value') is not None and abs(e['value'] - r['value']) <= 0.006 and (r.get('moe') is None or e.get('moe') is None or abs(e['moe'] - r['moe']) <= 0.02)
            else:
                ok = (e.get('value') is not None and abs(e['value'] - r['value']) <= 0.006 and int(round(e['num'])) == r['numerator'] and int(round(e['den'])) == r['denominator']
                      and (r.get('moe') is None or abs(e['moe'] - r['moe']) <= 0.02))
        item['status'] = 'agree' if ok else 'DISAGREE'
        res.append(item)
    race_rows = sample_race_backfill(360, rng) if NEW_ONLY else sample_b18101(320, rng)
    race_res = verify_b18101(race_rows)
    def summ(rs):
        n = len(rs); a = sum(1 for x in rs if x['status'] == 'agree'); miss = sum(1 for x in rs if x['status'] == 'no_api_record')
        return dict(n=n, agree=a, disagree=[x for x in rs if x['status'] == 'DISAGREE'][:60], n_disagree=sum(1 for x in rs if x['status'] == 'DISAGREE'), no_api_record=miss,
                    agreement_rate=round(a / max(1, n - miss), 5))
    out = dict(verified_at=d.pulled_at(), seed=20261223, staged_cells=summ(res), b18101_existing_race_rows=summ(race_res),
               by_level={lv: sum(1 for x in res if x['level'] == lv) for lv in {x['level'] for x in res}},
               method='hard-coded variable numbers + get=group(TABLE) one geography at a time; independent MOE formula; tolerance value 0.006, MOE 0.02, counts exact')
    json.dump(out, open(os.path.join(HERE, 'verify_acs_backfill_result.json' if NEW_ONLY else 'verify_acs_result.json'), 'w'), indent=1)
    print(json.dumps({k: (v if k not in ('staged_cells', 'b18101_existing_race_rows') else {kk: vv for kk, vv in v.items() if kk != 'disagree'}) for k, v in out.items()}, indent=1))
    for k in ('staged_cells', 'b18101_existing_race_rows'):
        for x in out[k]['disagree'][:12]: print(k, x)


if __name__ == '__main__':
    main()
