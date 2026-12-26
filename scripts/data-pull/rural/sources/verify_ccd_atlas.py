#!/usr/bin/env python
"""Independent verification (Python, different code path from the Node/Python loaders) for the CCD locale staging and the ERS Atlas staging.
 CCD: (1) recompute EVERY county x locale-group x race x year aggregate from the raw cached API pages with a separate implementation and compare;
      (2) fresh, uncached per-school API pulls for 80 seeded random schools (locale code + race enrollment) compared with the staged lookup/aggregation inputs.
 Atlas: seeded random >=300 staged cells re-read from the workbook RuralAtlasData24.xlsx inside the ERS download (different file format than the CSVs)."""
import glob, json, os, random, sys, zipfile, io, urllib.request, urllib.parse, time
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
CACHE = os.environ.get('RURAL_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data')
RAW = CACHE + '/raw'
res = []
def rec(name, n, bad, **kw):
    res.append(dict(name=name, compared=n, disagreements=len(bad), agreement_pct=round(100 * (n - len(bad)) / n, 3) if n else None, examples=bad[:6], **kw))
    print('DIFF' if bad else 'ok  ', n, name, bad[:3] if bad else '')
random.seed(20261223)
def pages(prefix):
    out = []
    i = 0
    while os.path.exists(f'{RAW}/ccd_{prefix}_p{i}.json'):
        out += json.load(open(f'{RAW}/ccd_{prefix}_p{i}.json', encoding='utf-8'))['results']; i += 1
    return out
staged = json.load(open(f'{ROOT}/public/data/geo_indicators_rural_ccd_locale_county_2010_2024.json', encoding='utf-8'))
sm = {(r['year'], r['geography_id'], r['indicator_id'], r['race_group']): r for r in staged}
RACE = {1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial', 20: 'other', 99: 'all'}
def grp(c):
    return 'city' if 11 <= c <= 13 else 'suburb' if 21 <= c <= 23 else 'town' if 31 <= c <= 33 else 'rural' if 41 <= c <= 43 else None
bad = []; n = 0; mine = {}
for y in range(2010, 2025):
    d = {s['ncessch']: s for s in pages(f'dir_{y}')}
    for e in pages(f'enr_{y}'):
        if e['race'] not in RACE or e['sex'] != 99: continue
        s = d.get(e['ncessch'])
        if not s or not s.get('county_code'): continue
        g = grp(s['urban_centric_locale'])
        if g is None: continue
        for gg in (g,):
            k = (y, s['county_code'], f'rural_ccd_enrollment_{gg}', RACE[e['race']])
            a = mine.setdefault(k, [0, 0, 0]); a[1] += 1
            if e['enrollment'] is None or e['enrollment'] < 0: a[2] += 1
            else: a[0] += e['enrollment']
for k, (tot, cnt, miss) in mine.items():
    n += 1
    r = sm.get(k)
    exp_val = None if miss == cnt else tot
    if r is None or r['value'] != exp_val or r['n_schools'] != cnt or r['n_schools_missing'] != miss: bad.append(dict(k=k, mine=exp_val, staged=None if r is None else r['value']))
extra = [k for k in sm if k not in mine]
rec('CCD county x locale-group x race x year aggregates: full independent recomputation from raw pages', n, bad + [dict(extra=k) for k in extra])
# fresh per-school spot check
YRS = (2010, 2013, 2017, 2024)
dirs = {y: {s['ncessch']: s for s in pages(f'dir_{y}')} for y in YRS}
sample = [(y, nc) for y in YRS for nc in random.sample(sorted(dirs[y]), 20)]; bad = []; m = 0
def get(u):
    for a in range(6):
        time.sleep(0.3)
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'NebraskaEquityAtlas-research'}), timeout=180) as r: return json.load(r)
        except Exception:
            time.sleep(3 * (a + 1))
    raise RuntimeError('fetch failed ' + u)
for y, nc in sample:
    j = get(f'https://educationdata.urban.org/api/v1/schools/ccd/directory/{y}/?ncessch={nc}')['results']
    if not j: bad.append(dict(nc=nc, issue='no fresh record')); continue
    m += 1
    if j[0]['urban_centric_locale'] != dirs[y][nc]['urban_centric_locale'] or j[0]['county_code'] != dirs[y][nc]['county_code']: bad.append(dict(y=y, nc=nc, fresh=j[0]['urban_centric_locale']))
    e = get(f'https://educationdata.urban.org/api/v1/schools/ccd/enrollment/{y}/grade-99/race/?ncessch={nc}')['results']
    fresh = {RACE[x['race']]: x['enrollment'] for x in e if x['race'] in RACE and x['sex'] == 99}
    g = grp(j[0]['urban_centric_locale'])
    if g:
        # school's own race counts must be consistent with what went into the county sums: total >= sum of reported race parts is NOT assumed; compare 'all' to pulled page
        pg = [x for x in pages(f'enr_{y}') if x['ncessch'] == nc and x['race'] == 99 and x['sex'] == 99]
        if pg and pg[0]['enrollment'] != fresh.get('all'): bad.append(dict(y=y, nc=nc, cached_all=pg[0]['enrollment'], fresh_all=fresh.get('all')))
rec('CCD fresh per-school API pulls (80 seeded schools: 20 each from 2010, 2013, 2017, 2024; locale + county + total enrollment) vs staged inputs', m, bad)
# Atlas workbook
z = zipfile.ZipFile(f'{RAW}/src/atlas_csv.zip')
x = pd.ExcelFile(io.BytesIO(z.read('RuralAtlasData24.xlsx')))
st = json.load(open(f'{ROOT}/public/data/geo_indicators_rural_ers_atlas_county_2010_2021.json', encoding='utf-8'))
need = {}
for r in st: need.setdefault(r['ers_variable'], []).append(r)
vals = {}
for sh in x.sheet_names:
    df = x.parse(sh, dtype=str)
    if 'FIPStxt' in df.columns or 'FIPS' in df.columns:
        key = 'FIPStxt' if 'FIPStxt' in df.columns else 'FIPS'
        df = df[df[key].astype(str).str.startswith('31')]
        for var in need:
            if var in df.columns: vals[var] = dict(zip(df[key].astype(str).str.zfill(5), df[var]))
        # long format sheets
    elif 'Attribute' in df.columns:
        df = df[df['FIPS'].astype(str).str.startswith('31')]
        for var in need:
            sub = df[df.Attribute == var]
            if len(sub): vals.setdefault(var, {}).update(dict(zip(sub['FIPS'].astype(str).str.zfill(5), sub['Value'])))
print('workbook sheets', x.sheet_names, 'variables found', len(vals), 'of', len(need))
cells = [(r, vals.get(r['ers_variable'], {}).get(r['geography_id'])) for r in st]
cells = [c for c in cells if c[1] is not None]
smp = random.sample(cells, min(400, len(cells))); bad = []
for r, v in smp:
    try: fv = float(str(v).replace(',', ''))
    except ValueError: fv = None
    if (fv is None) != (r['value'] is None) or (fv is not None and abs(fv - r['value']) > 1e-6): bad.append(dict(var=r['ers_variable'], county=r['geography_id'], staged=r['value'], workbook=v))
rec('ERS Atlas staged cells (400 seeded random) vs the Excel workbook in the same release', len(smp), bad, variables_in_workbook=len(vals), variables_staged=len(need))
json.dump(dict(results=res), open(f'{ROOT}/scripts/data-pull/rural/reports/sources-verify-python.json', 'w'), indent=1)
sys.exit(1 if any(r['disagreements'] for r in res) else 0)
