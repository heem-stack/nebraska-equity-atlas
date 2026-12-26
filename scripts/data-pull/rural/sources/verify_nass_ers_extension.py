#!/usr/bin/env python
"""
verify_nass_ers_extension.py -- INDEPENDENT verification of the 2007/2012 NASS operator rows and the ERS race-specific 2010-2020 change rates.
Different code path from the loaders (nass_census_ag.py / ers_atlas.py):
  * NASS: streams the ORIGINAL .txt.gz bulk files (not the extracted Nebraska TSV), own parser; checks every staged 2007/2012 row against the raw
    value (and the withheld flag) and every raw OPERATORS-by-race / farm row against the staged file (both directions, 100% of rows);
  * ERS: recomputes each county's race-specific population change rate 2010-2020 from FRESH Census API pulls (2010 SF1 P005/P003 and 2020 DHC P5/P3
    counts) and compares with the published ERS rate (rounding tolerance 0.06 percentage points).
Writes scripts/data-pull/rural/reports/sources-extension-verify.json. Exit 1 on any disagreement.
"""
import csv, gzip, json, os, re, sys, time, urllib.request
csv.field_size_limit(10**9)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
SRC = os.environ.get('RURAL_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data') + '/raw/src'
results = []
def rec(name, n, bad, detail=''):
    results.append(dict(name=name, compared=n, disagreements=len(bad), agreement=round(100 * (n - len(bad)) / n, 3) if n else None, examples=bad[:6], detail=detail))

# ---- NASS 2007 / 2012
staged = json.load(open(os.path.join(DATA, 'geo_indicators_rural_nass_census_ag_2007_2022.json'), encoding='utf-8'))
S = {(r['nass_short_desc'], r['year'], r['geography_level'], r['geography_id']): r for r in staged if r['year'] in (2007, 2012)}
rx = re.compile(r'^(OPERATORS, (.+) - (NUMBER OF OPERATORS|NUMBER OF OPERATIONS|ACRES OPERATED)|FARM OPERATIONS - (NUMBER OF OPERATIONS|ACRES OPERATED))$')
RACES = {'WHITE', 'BLACK OR AFRICAN AMERICAN', 'AMERICAN INDIAN OR ALASKA NATIVE', 'ASIAN', 'NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER', 'MULTI-RACE', 'HISPANIC', '(ALL)'}
raw = {}
for y in (2007, 2012):
    with gzip.open(f'{SRC}/qs.census{y}.txt.gz', 'rt', encoding='utf-8', newline='') as f:
        rd = csv.reader(f, delimiter='\t'); h = next(rd); ix = {k: i for i, k in enumerate(h)}
        for r in rd:
            if r[ix['STATE_ALPHA']] != 'NE' or r[ix['DOMAIN_DESC']] != 'TOTAL' or r[ix['AGG_LEVEL_DESC']] not in ('COUNTY', 'STATE'): continue
            sd = r[ix['SHORT_DESC']]; m = rx.match(sd)
            if not m: continue
            if m.group(2) is not None and m.group(2) not in RACES: continue
            lvl = 'county' if r[ix['AGG_LEVEL_DESC']] == 'COUNTY' else 'state'
            gid = '31' + r[ix['COUNTY_CODE']] if lvl == 'county' else '31'
            raw[(sd, y, lvl, gid)] = (r[ix['VALUE']].strip(), r[ix['CV_%']].strip())
bad = []
for k, (v, cv) in raw.items():
    s = S.get(k)
    if s is None: bad.append(('missing in staged', k)); continue
    if v in ('(D)', '(Z)', '(NA)', '(X)', '(S)', ''):
        if s['value'] is not None or not s['suppressed']: bad.append(('suppression', k, v, s['value']))
    else:
        if s['value'] is None or abs(float(v.replace(',', '')) - s['value']) > 1e-9: bad.append(('value', k, v, s['value']))
rec('NASS 2007/2012: every raw operator-by-race and farm row is staged with the same value/withheld flag', len(raw), bad)
bad = [('staged without raw row', k) for k in S if k not in raw]
rec('NASS 2007/2012: every staged row exists in the raw bulk file', len(S), bad)

# ---- ERS race change rates vs Census counts
_last = [0.0]
def api(u):
    for a in range(5):
        w = _last[0] + 0.27 - time.time()
        if w > 0: time.sleep(w)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'NebraskaEquityAtlas-verify'}), timeout=60) as r: return json.loads(r.read().decode())
        except Exception: time.sleep(2 ** a)
    raise RuntimeError('census fetch failed')
key = None
for line in open(os.path.join(ROOT, '.env.local'), encoding='utf-8'):
    if line.startswith('CENSUS_API_KEY='): key = line.strip().split('=', 1)[1].strip('"\'')
k = f'&key={key}' if key else ''
v10 = {'white': 'P005003', 'black': 'P005004', 'aian': 'P005005', 'asian': 'P005006', 'hispanic': 'P005010', 'multiracial': 'P003008'}
v20 = {'white': 'P5_003N', 'black': 'P5_004N', 'aian': 'P5_005N', 'asian': 'P5_006N', 'hispanic': 'P5_010N', 'multiracial': 'P3_008N'}
j10 = api('https://api.census.gov/data/2010/dec/sf1?get=NAME,' + ','.join(v10.values()) + '&for=county:*&in=state:31' + k)
j20 = api('https://api.census.gov/data/2020/dec/dhc?get=NAME,' + ','.join(v20.values()) + '&for=county:*&in=state:31' + k)
c10 = {r[-1]: dict(zip(j10[0], r)) for r in j10[1:]}; c20 = {r[-1]: dict(zip(j20[0], r)) for r in j20[1:]}
ers = [r for r in json.load(open(os.path.join(DATA, 'geo_indicators_rural_ers_atlas_county_2010_2021.json'), encoding='utf-8')) if r['indicator_id'] == 'rural_ers_population_change_2010_2020' and r['race_group'] in v10]
bad = []; n = 0; maxd = 0
for r in ers:
    if r['value'] is None: continue
    c = r['geography_id'][2:]
    a = int(c10[c][v10[r['race_group']]]); b = int(c20[c][v20[r['race_group']]])
    if a == 0: bad.append((r['geography_id'], r['race_group'], 'zero 2010 base but ERS publishes a rate', r['value'])); continue
    exp = 100 * (b - a) / a; n += 1; d = abs(exp - r['value']); maxd = max(maxd, d)
    if d > 0.06: bad.append((r['geography_id'], r['race_group'], round(exp, 3), r['value']))
rec('ERS race-specific population change 2010-2020 vs the rate recomputed from Census SF1 2010 and DHC 2020 counts (tolerance 0.06 points)', n, bad, f'max abs difference {maxd:.4f} percentage points; non-Hispanic single race groups and Hispanic: P005/P5; multiple races any origin: P003008/P3_008N')

allok = all(x['disagreements'] == 0 for x in results)
json.dump(dict(verified_at=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), all_agree=allok, results=results), open(os.path.join(ROOT, 'scripts/data-pull/rural/reports/sources-extension-verify.json'), 'w'), indent=1)
for x in results: print('ok  ' if x['disagreements'] == 0 else 'DIFF', f"{x['agreement']}%", f"({x['compared']})", x['name'], (json.dumps(x['examples'])[:300] if x['examples'] else ''), x['detail'])
sys.exit(0 if allok else 1)
