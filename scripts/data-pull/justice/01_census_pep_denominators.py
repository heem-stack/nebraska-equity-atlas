"""Population-by-race denominators (race ALONE, Hispanics included) for Nebraska state + 93 counties, 2010-2025.

Sources (Census API, keyed):
  2010-2019: /data/2019/pep/charagegroups   (RACE 1..6 alone, HISP=0 total, AGEGROUP=0 total, DATE_CODE 3..12 = July 1 2010..2019)
  2020-2025: /data/2025/pep/charv            (POPGROUP 002 White, 004 Black, 006 AIAN, 012 Asian, 050 NHPI, 102 Two+ races alone; YEAR, MONTH=7 -> July 1 estimate)

Race-ALONE-incl-Hispanic is deliberately used: FBI arrest data has NO ethnicity field (Hispanic arrestees are inside White/Black/etc.),
so the matching denominator is race alone regardless of Hispanic origin.

Output (cache, not served): scripts/data-pull/.cache/justice/pep_denominators.json
  {"state": {year: {race: pop}}, "county": {fips: {year: {race: pop}}}}
Idempotent: reruns hit the raw-response cache.
"""
import sys; sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

ck = key('CENSUS_API_KEY')
OUTP = CACHE / 'pep_denominators.json'
R19 = {'1': 'white', '2': 'black', '3': 'aian', '4': 'asian', '5': 'nhpi', '6': 'multiracial'}
PG = {'001': 'total', '002': 'white', '004': 'black', '006': 'aian', '012': 'asian', '050': 'nhpi', '102': 'multiracial'}

state = {}; county = {}
def put(geo_county, year, race, pop):
    tgt = state if geo_county is None else county.setdefault(geo_county, {})
    tgt.setdefault(str(year), {})[race] = int(pop)

# ---- 2010-2019 (vintage 2019)
for geo in ('state:31', 'county:*'):
    q = {'get': 'POP,RACE,DATE_CODE', 'HISP': '0', 'AGEGROUP': '0', 'for': geo}
    if geo.startswith('county'): q['in'] = 'state:31'
    rows = get('https://api.census.gov/data/2019/pep/charagegroups', params=q, secret_param=('key', ck), timeout=120)
    hdr = rows[0]; ix = {h: i for i, h in enumerate(hdr)}
    for r in rows[1:]:
        dc = int(r[ix['DATE_CODE']])
        if not 3 <= dc <= 12: continue
        race = R19.get(r[ix['RACE']])
        yr = 2007 + dc
        cf = None if geo.startswith('state') else '31' + r[ix['county']]
        if r[ix['RACE']] == '0': race = 'total'
        if race: put(cf, yr, race, r[ix['POP']])

# ---- 2020-2025 (vintage 2025)
for yr in range(2020, 2026):
    for geo in ('state:31', 'county:*'):
        q = {'get': 'POP,POPGROUP,MONTH', 'YEAR': str(yr), 'AGE': '0000', 'SEX': '0', 'HISP': '0', 'for': geo}
        if geo.startswith('county'): q['in'] = 'state:31'
        rows = get('https://api.census.gov/data/2025/pep/charv', params=q, secret_param=('key', ck), timeout=120)
        hdr = rows[0]; ix = {h: i for i, h in enumerate(hdr)}
        months = sorted({r[ix['MONTH']] for r in rows[1:]})
        for r in rows[1:]:
            # July-1 estimate is the standard annual reference; for 2020 two reference dates exist (Apr-1 base, Jul-1)
            if r[ix['MONTH']] != '7' and '7' in months: continue
            race = PG.get(r[ix['POPGROUP']])
            if not race: continue
            cf = None if geo.startswith('state') else '31' + r[ix['county']]
            put(cf, yr, race, r[ix['POP']])

OUTP.write_text(json.dumps({'state': state, 'county': county, 'pulled_at': now_iso(),
                            'sources': ['Census PEP charagegroups vintage 2019 (2010-2019)', 'Census PEP charv vintage 2025 (2020-2025)']}), encoding='utf8')
print('state years', sorted(state), '; counties', len(county))
print('NE 2022', state.get('2022')); print('NE 2015', state.get('2015'))
