"""ACS 5-year civic indicators BY RACE (race-iterated tables), Nebraska state / 93 counties / places, vintages 2015-2024.

Tables (race iterations A-I; letter->race resolved from group descriptions, never hard-coded):
  B05003x  Sex by Age by Nativity and Citizenship  -> non-citizen share, foreign-born share, citizen voting-age (CVAP) share of 18+
  C21001x  Sex by Age by Veteran Status (civ 18+)  -> veteran share
  B16005x  Nativity by Language by English ability -> limited-English-proficiency (speaks English < 'very well') share of 5+
Not race-iterated (all-population, race 'all'):
  C16002   Household Language by Household Limited English Speaking Status -> linguistically-isolated household share (the
           ACS 'limited English speaking household' measure; ALL households only - no race cut exists for this table)
Output (cache): scripts/data-pull/.cache/justice/acs_civic.json  (long rows with value/moe/denominator; the build script shapes them)
Each share carries its ACS margin of error (proportion formula, 90% CI).  Run: python 05_census_acs_civic.py
"""
import sys, math, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

ck = key('CENSUS_API_KEY')
VINTAGES = list(range(2010, 2025))       # 2010-2014 added in phase 2 (B05003B-I, C21001B-I, B16005B-I exist from the 2010 vintage; household LEP is B16002 until 2015)
PLACE_VINTAGES = list(range(2010, 2025))      # places for every vintage (phase 2)
LET = 'ABCDEFGHI'

def race_of(desc):
    d = desc.upper()
    if 'NOT HISPANIC' in d and 'WHITE' in d: return 'white'      # canonical "White" = White alone, NOT Hispanic
    if 'HISPANIC' in d: return 'hispanic'
    for k, v in [('WHITE ALONE', None), ('BLACK', 'black'), ('AMERICAN INDIAN', 'aian'), ('ASIAN', 'asian'),
                 ('NATIVE HAWAIIAN', 'nhpi'), ('SOME OTHER', 'other'), ('TWO OR MORE', 'multiracial')]:
        if k in d: return v
    return None   # plain White-alone (incl. Hispanic) is intentionally skipped: would double-count White NH

def groupmap(vint, table):
    gs = {g['name']: g['description'] for g in get(f'https://api.census.gov/data/{vint}/acs/acs5/groups.json', timeout=90)['groups']}
    m = {}
    for L in LET:
        n = f'{table}{L}'
        if n in gs:
            r = race_of(gs[n])
            if r: m[L] = r
    m[''] = 'all'          # the un-suffixed table = all persons (benchmark for every race comparison)
    return m

def labels(vint, grp):
    v = get(f'https://api.census.gov/data/{vint}/acs/acs5/groups/{grp}.json', timeout=90)['variables']
    return {k: re.sub(r'^Estimate\|', '', x['label'].strip().replace('!!', '|')) for k, x in v.items() if k.startswith(grp + '_') and k.endswith('E') and not k.endswith('EA')}

def select(table, labs):
    """Return dict of name -> list of E-variable suffixes (e.g. '005E') derived from label text."""
    suf = lambda k: k.split('_')[1]
    # normalise label spelling drift across vintages: trailing colons, 'Foreign born' vs 'Foreign-born'
    L = {suf(k): l.replace(':', '').replace('Foreign-born', 'Foreign born') for k, l in labs.items()}
    tot = [s for s, l in L.items() if l in ('Total', '|Total')]
    if table == 'B05003':
        return {'total': tot,
                'noncit': [s for s, l in L.items() if l.endswith('Not a U.S. citizen')],
                'foreign': [s for s, l in L.items() if l.endswith('Foreign born')],
                'adult_total': [s for s, l in L.items() if l.endswith('18 years and over')],
                'adult_native': [s for s, l in L.items() if l.endswith('18 years and over|Native')],
                'adult_naturalized': [s for s, l in L.items() if '18 years and over' in l and l.endswith('Naturalized U.S. citizen')]}
    if table == 'C21001':
        # LEAF rows only: Total|<sex>|<age>|Veteran (the all-persons table B21001 also carries Total|Veteran and Total|<sex>|Veteran subtotals that would triple-count)
        return {'total': tot, 'veteran': [s for s, l in L.items() if re.search(r'^\|?Total\|[^|]+\|[^|]+\|Veteran$', l)]}
    if table == 'B16005':
        lep = [s for s, l in L.items() if re.search(r'less than', l)]
        if not lep:   # all-persons table B16005 is more detailed: LEP = leaf rows 'Speak English "well" / "not well" / "not at all"' (i.e. less than "very well")
            lep = [s for s, l in L.items() if re.search(r'Speak English "(well|not well|not at all)"$', l)]
        return {'total': tot, 'lep': lep}
    raise ValueError(table)

ZCTA_LIST = None           # set by 05b_census_acs_civic_zcta.py: explicit list of NE ZCTAs ('68001,68002,...')
ZGEO = 'zip code tabulation area'

def fetch(vint, grp, sufs, geo):
    vs = []
    for s in sufs:
        vs += [f'{grp}_{s}', f'{grp}_{s[:-1]}M']
    out = {}
    for i in range(0, len(vs), 44):
        ch = vs[i:i + 44]
        zc = geo.startswith('zcta'); tr = geo == 'tract'
        q = {'get': 'NAME,' + ','.join(ch), 'for': (f'{ZGEO}:{ZCTA_LIST}' if zc else ('tract:*' if tr else geo))}
        if tr: q['in'] = 'state:31'
        elif zc:
            if vint <= 2019: q['in'] = 'state:31'          # <=2019 vintages require the state parent; 2020+ reject it
        elif not geo.startswith('state'): q['in'] = 'state:31'
        rows = get(f'https://api.census.gov/data/{vint}/acs/acs5', params=q, secret_param=('key', ck), timeout=180)
        h = rows[0]
        for r in rows[1:]:
            gid = r[h.index(ZGEO)] if zc else ('31' + r[h.index('county')] + r[h.index('tract')] if tr else ('31' if geo.startswith('state') else '31' + r[h.index(geo.split(':')[0])]))
            out.setdefault(gid, {'NAME': r[0]}).update({c: r[h.index(c)] for c in ch})
    return out

def num(x):
    try:
        v = float(x)
    except Exception:
        return None
    return None if v < -1e8 else v          # -666666666 etc. = ACS null / annotation

def agg(row, grp, sufs):
    e = 0.0; m2 = 0.0; ok = False
    for s in sufs:
        ev = num(row.get(f'{grp}_{s}')); mv = num(row.get(f'{grp}_{s[:-1]}M'))
        if ev is None: continue
        ok = True; e += ev; m2 += (mv or 0) ** 2
    return (e, math.sqrt(m2)) if ok else (None, None)

def share(n, nm, d, dm):
    if not d or n is None: return None, None
    p = n / d
    inside = nm ** 2 - (p ** 2) * (dm ** 2)
    moe = (math.sqrt(inside) if inside >= 0 else math.sqrt(nm ** 2 + (p ** 2) * (dm ** 2))) / d
    return p * 100, moe * 100

def job(args):
    vint, table, geo = args
    gm = groupmap(vint, table)
    labs = labels(vint, f'{table}B')
    sel = select(table, labs)
    rows = []
    for L, race in gm.items():
        grp = f'{table}{L}'
        sel_ = sel
        if L == '':                                   # all-persons table: C21001 has no un-suffixed form (it is B21001)
            grp = 'B21001' if table == 'C21001' else table
            sel_ = select(table, labels(vint, grp))
        allsuf = sorted({s for v in sel_.values() for s in v})
        data = fetch(vint, grp, allsuf, geo)
        for gid, row in data.items():
            comp = {k: agg(row, grp, v) for k, v in sel_.items()}
            td, tdm = comp['total']
            if not td:                                   # keep a marker: universe is zero/unreported -> builder emits a SUPPRESSED row with a reason
                rows.append({'indicator': '_nopop', 'vintage': vint, 'geo': gid, 'name': row['NAME'], 'race': race, 'den': td, 'table': grp}); continue
            def add(ind, nk, dk='total'):
                n, nm = comp[nk]; d, dm = comp[dk]
                if n is None or not d: return
                v, mo = share(n, nm, d, dm)
                rows.append({'indicator': ind, 'vintage': vint, 'geo': gid, 'name': row['NAME'], 'race': race, 'value': round(v, 3), 'moe': round(mo, 3),
                             'num': n, 'den': d, 'table': grp})
            if table == 'B05003':
                add('noncitizen_share', 'noncit'); add('foreign_born_share', 'foreign')
                # citizen voting-age share of 18+ = (adult native + adult naturalized) / adult total
                an, anm = comp['adult_native']; nz, nzm = comp['adult_naturalized']; at, atm = comp['adult_total']
                if an is not None and nz is not None and at:
                    n = an + nz; nm = math.sqrt(anm ** 2 + nzm ** 2); v, mo = share(n, nm, at, atm)
                    rows.append({'indicator': 'citizen_voting_age_share', 'vintage': vint, 'geo': gid, 'name': row['NAME'], 'race': race,
                                 'value': round(v, 3), 'moe': round(mo, 3), 'num': n, 'den': at, 'table': grp})
            elif table == 'C21001': add('veteran_share', 'veteran')
            elif table == 'B16005': add('lep_share', 'lep')
    return rows

def c16002(vint, geo):
    # Household Language by Household Limited English Speaking Status (all households)
    tb = 'B16002' if vint <= 2015 else 'C16002'      # same measure; the 5-year 2015 vintage publishes it as B16002
    labs = labels(vint, tb)
    L = {k.split('_')[1]: l for k, l in labs.items()}
    tot = [s for s, l in L.items() if l.replace(':', '') in ('|Total', 'Total')]
    lep = [s for s, l in L.items() if 'Limited English speaking household' in l and not l.endswith(':')]
    # 2010-2013 vintages label the same cell 'No one 14 and over speaks English only or speaks English "very well"' (= limited English speaking household)
    lepalt = [s for s, l in L.items() if re.search(r'(Limited English speaking household|No one 14 and over speaks English only or speaks English "very well")$', l)]
    lep = lepalt or lep
    data = fetch(vint, tb, tot + lep, geo); rows = []
    for gid, row in data.items():
        d, dm = agg(row, tb, tot); n, nm = agg(row, tb, lep)
        if not d or n is None:
            rows.append({'indicator': '_nopop', 'vintage': vint, 'geo': gid, 'name': row['NAME'], 'race': 'all', 'den': d, 'table': tb, 'only': 'limited_english_household_share'})
        if d and n is not None:
            v, mo = share(n, nm, d, dm)
            rows.append({'indicator': 'limited_english_household_share', 'vintage': vint, 'geo': gid, 'name': row['NAME'], 'race': 'all',
                         'value': round(v, 3), 'moe': round(mo, 3), 'num': n, 'den': d, 'table': tb})
    return rows

if __name__ == '__main__':
    jobs = []
    for v in VINTAGES:
        for t in ('B05003', 'C21001', 'B16005'):
            jobs += [(v, t, 'state:31'), (v, t, 'county:*')]
            if v in PLACE_VINTAGES: jobs.append((v, t, 'place:*'))
    allrows = []; errs = []
    with cf.ThreadPoolExecutor(max_workers=3) as ex:
        futs = {ex.submit(job, j): j for j in jobs}
        for f in cf.as_completed(futs):
            j = futs[f]
            try:
                r = f.result(); allrows += r; print('ok', j, len(r), flush=True)
            except Exception as e:
                errs.append((j, str(e)[:160])); print('ERR', j, str(e)[:160], flush=True)
    for v in VINTAGES:
        for g in ('state:31', 'county:*') + (('place:*',) if v in PLACE_VINTAGES else ()):
            try: allrows += c16002(v, g)
            except Exception as e: errs.append((('C16002', v, g), str(e)[:160])); print('ERR C16002', v, g, str(e)[:120])
    (CACHE / 'acs_civic.json').write_text(json.dumps({'pulled_at': now_iso(), 'rows': allrows, 'errors': errs}), encoding='utf8')
    print('rows', len(allrows), 'errors', len(errs))
