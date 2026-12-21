"""Decennial group-quarters (incarceration proxy) by race: 2010 SF1 (PCT20A-I) and 2020 DHC (PCT18A-I), state + 93 counties.

Measures per race group: total GQ, institutionalized, adult correctional facilities, juvenile facilities, race population (denominator).
Race-iteration letters are resolved from each table's own group description (the letter->race map DIFFERS between ACS and decennial
tables for Hispanic / White-NH), never hard-coded.

Caveats recorded in the output manifest: people in prisons/jails are counted where the facility is (not home county);
2020 counts carry differential-privacy noise (small cells, esp. race-by-county).
Output (cache): scripts/data-pull/.cache/justice/decennial_gq.json
"""
import sys
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

ck = key('CENSUS_API_KEY')
LET = 'ABCDEFGHI'
MODE = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] in ('zcta', 'tract', 'place') else None
ZMODE = MODE == 'zcta'      # `python 04_census_decennial_gq.py zcta` -> all 587 NE ZCTAs -> decennial_gq_zcta.json
ZG = 'zip code tabulation area'
if ZMODE:
    _xw = json.loads((OUT / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
    ZLIST = ','.join(sorted({r['geography_id'] for r in _xw if r['geography_type'] == 'zcta'}))

def race_of(desc):
    d = desc.upper()
    if 'NOT HISPANIC' in d and 'WHITE' in d: return 'white_nh'
    if 'HISPANIC' in d: return 'hispanic'
    for k, v in [('WHITE ALONE', 'white'), ('BLACK', 'black'), ('AMERICAN INDIAN', 'aian'), ('ASIAN', 'asian'),
                 ('NATIVE HAWAIIAN', 'nhpi'), ('SOME OTHER', 'other'), ('TWO OR MORE', 'multiracial')]:
        if k in d: return v
    return None

def fetch(path, vars_, geo):
    out = {}
    for i in range(0, len(vars_), 40):
        chunk = vars_[i:i + 40]
        q = {'get': 'NAME,' + ','.join(chunk), 'for': (f'{ZG}:{ZLIST}' if geo == 'zcta' else ('tract:*' if geo == 'tract' else geo))}
        if geo.startswith('county') or geo in ('tract', 'place:*'): q['in'] = 'state:31'
        rows = get(f'https://api.census.gov/data/{path}', params=q, secret_param=('key', ck), timeout=120)
        h = rows[0]
        for r in rows[1:]:
            fips = (r[h.index(ZG)] if geo == 'zcta' else ('31' + r[h.index('county')] + r[h.index('tract')] if geo == 'tract' else ('31' + r[h.index('place')] if geo == 'place:*' else ('31' if geo.startswith('state') else '31' + r[h.index('county')]))))
            out.setdefault(fips, {'NAME': r[0]}).update({c: r[h.index(c)] for c in chunk})
    return out

def run(vint, path, gp, pop_group, pop_map, vp, all_g, all_v):
    # group descriptions -> race letter map
    groups = {g['name']: g['description'] for g in get(f'https://api.census.gov/data/{path}/groups.json', timeout=90)['groups']}
    lmap = {}
    for L in LET:
        r = race_of(groups[f'{gp}{L}']); lmap[L] = r
    lmap[''] = 'all'                                   # all-persons table (2010 PCT20 / 2020 PCT19) = benchmark for every race comparison
    print(vint, 'letter->race', lmap)
    res = {}
    for geo in (('zcta',) if ZMODE else (('tract',) if MODE == 'tract' else (('place:*',) if MODE == 'place' else ('state:31', 'county:*')))):
        data = {}
        for L, race in lmap.items():
            g = f'{vp}{L}' if L else all_v
            vars_all = get(f'https://api.census.gov/data/{path}/groups/{(gp + L) if L else all_g}.json', timeout=90)['variables']
            lab = {k: v['label'].strip() for k, v in vars_all.items() if k.startswith(g) and not k.endswith(('A', 'EA', 'MA', 'ERR')) and (k.endswith('N') or k[len(g):].isdigit())}
            if vint == 2020:
                tot = [k for k, l in lab.items() if l == '!!Total:']
                corr = [k for k, l in lab.items() if 'Correctional facilities for adults' in l and l.count('!!') == 5]    # major type only (PCT19 also lists sub-types below it)
                juv = [k for k, l in lab.items() if 'Juvenile facilities' in l and l.count('!!') == 5]
                inst = [k for k, l in lab.items() if l.endswith('Institutionalized population (101-106, 201-203, 301, 401-405):') and l.count('!!') == 4]
            else:
                tot = [k for k, l in lab.items() if l == 'Total']
                corr = [k for k, l in lab.items() if l.startswith('Total!!Institutionalized population') and 'Correctional facilities for adults' in l and l.count('!!') == 2]
                juv = [k for k, l in lab.items() if l.startswith('Total!!Institutionalized population') and 'Juvenile facilities' in l and l.count('!!') == 2]
                inst = [k for k, l in lab.items() if l.startswith('Total!!Institutionalized population') and l.count('!!') == 1]
            if vint == 2020 and (len(tot) != 1 or len(corr) != 6 or len(inst) != 6):
                raise SystemExit(f'unexpected var layout {g}: tot={tot} corr={corr} inst={inst}')
            if vint == 2010 and (len(tot) != 1 or len(corr) != 1 or len(inst) != 1):
                raise SystemExit(f'unexpected var layout {g}: tot={tot} corr={corr} inst={inst} juv={juv}')
            allv = sorted(set(tot + corr + juv + inst))
            d = fetch(path, allv, geo)
            for fips, row in d.items():
                s = lambda ks: sum(int(row[k]) for k in ks)
                data.setdefault(fips, {})[race] = {'gq_total': s(tot), 'gq_institutionalized': s(inst), 'gq_adult_correctional': s(corr), 'gq_juvenile': s(juv)}
        # denominators
        pv = list(pop_map.values())
        pop = fetch(pop_group['path'], pv, geo)
        for fips, row in pop.items():
            for race, var in pop_map.items():
                data.setdefault(fips, {}).setdefault(race, {})['pop'] = int(row[var])
            data[fips]['_name'] = row['NAME']
        res.update({('zcta' if geo == 'zcta' else 'tract' if geo == 'tract' else 'place' if geo == 'place:*' else 'state' if geo.startswith('state') else 'county') + ':' + k: v for k, v in data.items()})
    return res

out = {}
out['2010'] = run(2010, '2010/dec/sf1', 'PCT20', {'path': '2010/dec/sf1'},
                  {'white': 'P003002', 'black': 'P003003', 'aian': 'P003004', 'asian': 'P003005', 'nhpi': 'P003006', 'other': 'P003007', 'multiracial': 'P003008',
                   'hispanic': 'P005010', 'white_nh': 'P005003', 'all': 'P001001'}, 'PCT020', 'PCT20', 'PCT020')
out['2020'] = run(2020, '2020/dec/dhc', 'PCT18', {'path': '2020/dec/dhc'},
                  {'white': 'P8_003N', 'black': 'P8_004N', 'aian': 'P8_005N', 'asian': 'P8_006N', 'nhpi': 'P8_007N', 'other': 'P8_008N', 'multiracial': 'P8_009N',
                   'hispanic': 'P9_002N', 'white_nh': 'P9_005N', 'all': 'P1_001N'}, 'PCT18', 'PCT19', 'PCT19')
(CACHE / (f'decennial_gq_{MODE}.json' if MODE else 'decennial_gq.json')).write_text(json.dumps({'pulled_at': now_iso(), 'data': out}), encoding='utf8')
for v in out:
    s = out[v].get('state:31') or out[v].get('zcta:68104') or next(iter(out[v].values()))
    print(v, {k: s[k] for k in ('black', 'white')})
