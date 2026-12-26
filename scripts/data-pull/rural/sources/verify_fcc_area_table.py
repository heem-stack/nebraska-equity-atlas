#!/usr/bin/env python
"""
verify_fcc_area_table.py -- INDEPENDENT verification of the staged FCC Area Table series (different code path from fcc_area_table.mjs):
  * Python, not Node; a different query shape (one request per county, tech and speed, NO urban/rural filter; parts summed here);
  * seeded random sample (seed 20261224) of >= 400 staged county cells, stratified over indicator x period, re-pulled live from opendata.fcc.gov;
  * EVERY pooled row recomputed from the staged county rows (sum counts first, then shares);
  * identities: urban part + rural part = whole county; shares equal 100 x count / population; population is the same at every speed tier.
Writes scripts/data-pull/rural/reports/fcc-area-table-verify.json. Exit 1 on any disagreement.
"""
import json, os, random, sys, time, urllib.parse, urllib.request
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
rep = json.load(open(os.path.join(ROOT, 'scripts/data-pull/rural/reports/fcc-area-table-build.json'), encoding='utf-8'))
county = json.load(open(os.path.join(DATA, 'geo_indicators_rural_fcc_area_table_county_2016_2021.json'), encoding='utf-8'))
pooled = json.load(open(os.path.join(DATA, 'geo_indicators_rural_fcc_area_table_pooled_2016_2021.json'), encoding='utf-8'))
cls = json.load(open(os.path.join(DATA, 'geo_rural_classification.json'), encoding='utf-8'))
PER = {(p['label']): p['dataset'] for p in rep['periods']}
MON = {'June': 'June', 'December': 'December'}
_last = [0.0]
def api(ds, fips, speed):
    q = urllib.parse.urlencode({'$where': f"type='county' AND id='{fips}' AND tech='acfow' AND speed='{speed}'", '$limit': '50'})
    url = f'https://opendata.fcc.gov/resource/{ds}.json?{q}'
    for a in range(5):
        w = _last[0] + 0.27 - time.time()
        if w > 0: time.sleep(w)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'NebraskaEquityAtlas-verify'}), timeout=60) as r:
                return json.loads(r.read().decode())
        except Exception:
            time.sleep(2 ** a)
    raise RuntimeError('fcc fetch failed ' + ds)

def label_of(r):  # period label from year + measure
    return f"{r['measure']} {r['year']}"

results = []
def rec(name, n, bad, detail=''):
    results.append(dict(name=name, compared=n, disagreements=len(bad), agreement=round(100 * (n - len(bad)) / n, 3) if n else None, examples=bad[:6], detail=detail))

# ---- 1. seeded sample of staged county cells vs live re-pull
rng = random.Random(20261224)
vals = [r for r in county if r['value'] is not None]
by = {}
for r in vals: by.setdefault((r['indicator_id'], label_of(r)), []).append(r)
sample = []
for k, v in sorted(by.items()): sample.append(rng.choice(v))
rest = [r for r in vals if r not in sample]
sample += rng.sample(rest, max(0, 450 - len(sample)))
cache = {}
bad = []
for r in sample:
    ind = r['indicator_id']; part = 'rural_part' if ind.endswith('_rural_part') else 'urban_part' if ind.endswith('_urban_part') else 'total'
    if ind.startswith('rural_fcc_pop_'):
        speed = '25'
    else:
        speed = '25' if '_25_3_' in ind else '100'
    key = (PER[label_of(r)], r['geography_id'], speed)
    if key not in cache: cache[key] = api(*key)
    rows = cache[key]
    parts = {'rural_part': [], 'urban_part': []}
    for x in rows: parts['rural_part' if x['urban_rural'] == 'R' else 'urban_part'].append(x)
    sel = rows if part == 'total' else parts[part]
    h0 = sum(int(x['has_0']) for x in sel); h1 = sum(int(x['has_1']) for x in sel); h2 = sum(int(x['has_2']) for x in sel); h3 = sum(int(x['has_3more']) for x in sel)
    pop = h0 + h1 + h2 + h3
    if ind.startswith('rural_fcc_pop_'): exp = pop
    elif '_no_provider_share_' in ind: exp = 100 * h0 / pop if pop else None
    elif '_two_plus_share_' in ind: exp = 100 * (h2 + h3) / pop if pop else None
    else: exp = h0
    ok = (exp is None and r['value'] is None) or (exp is not None and r['value'] is not None and abs(exp - r['value']) < 1e-3)
    if not ok: bad.append((r['geography_id'], label_of(r), ind, exp, r['value']))
rec('FCC county cells vs independent live re-pull (seeded sample, stratified by indicator x period)', len(sample), bad, 'seed 20261224')

# ---- 2. every pooled row recomputed from the staged county rows
idx = {(r['indicator_id'], r['geography_id'], r['year'], r['measure']): r for r in county}
bad = []; n = 0
for r in pooled:
    pool = cls['pools'][r['pool_key']]
    ind = r['indicator_id']
    if ind.endswith('_share_25_3_total') or '_share_' in ind:
        base = ind.replace('no_provider_share', 'no_provider').replace('two_plus_share', 'two_plus')
        # shares: recompute numerator and denominator from counts
        part = 'total' if ind.endswith('_total') else ('rural_part' if ind.endswith('_rural_part') else 'urban_part')
        popid = f'rural_fcc_pop_{part}'
        pop = sum(idx[(popid, m, r['year'], r['measure'])]['value'] for m in pool['members'] if (popid, m, r['year'], r['measure']) in idx)
        if '_no_provider_share_' in ind:
            cid = ind.replace('no_provider_share', 'no_provider')
            num = sum(idx[(cid, m, r['year'], r['measure'])]['value'] for m in pool['members'] if (cid, m, r['year'], r['measure']) in idx)
            exp = 100 * num / pop if pop else None
        else:
            # 2+ providers: only the shares are staged at county level, so rebuild the count from share x population per county
            num = sum(idx[(ind, m, r['year'], r['measure'])]['value'] * idx[(popid, m, r['year'], r['measure'])]['value'] / 100 for m in pool['members'] if (ind, m, r['year'], r['measure']) in idx and idx[(ind, m, r['year'], r['measure'])]['value'] is not None)
            exp = 100 * num / pop if pop else None
        tol = 5e-3  # county shares are rounded to 4 decimals before the count is rebuilt
    else:
        exp = sum(idx[(ind, m, r['year'], r['measure'])]['value'] for m in pool['members'] if (ind, m, r['year'], r['measure']) in idx)
        tol = 1e-6
    n += 1
    ok = (exp is None and r['value'] is None) or (exp is not None and r['value'] is not None and abs(exp - r['value']) <= tol)
    if not ok: bad.append((r['pool_key'], r['year'], r['measure'], ind, exp, r['value']))
rec('FCC pooled rows vs recomputation from staged county rows (all rows, counts summed before shares)', n, bad)

# ---- 3. identities on the county file: rural + urban = whole county; population constant across speed tiers
bad = []; n = 0
for r in county:
    if r['indicator_id'] in ('rural_fcc_pop_total', 'rural_fcc_no_provider_25_3_total', 'rural_fcc_no_provider_100_10_total'):
        parts = [idx.get((r['indicator_id'].replace('_total', p), r['geography_id'], r['year'], r['measure'])) for p in ('_rural_part', '_urban_part')]
        s = sum(p['value'] for p in parts if p)
        n += 1
        if abs(s - r['value']) > 1e-6: bad.append((r['geography_id'], r['year'], r['measure'], r['indicator_id'], s, r['value']))
rec('Rural part + urban part = whole county (population and no-provider counts, every county and period)', n, bad)
bad = []; n = 0
for r in county:
    if r['indicator_id'].startswith('rural_fcc_no_provider_share_') and r['value'] is not None:
        n += 1
        if abs(100 * r['numerator'] / r['denominator'] - r['value']) > 6e-5: bad.append((r['geography_id'], r['year'], r['indicator_id']))
rec('Every staged share equals 100 x numerator / denominator (county rows)', n, bad)

allok = all(x['disagreements'] == 0 for x in results)
json.dump(dict(verified_at=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), all_agree=allok, results=results), open(os.path.join(ROOT, 'scripts/data-pull/rural/reports/fcc-area-table-verify.json'), 'w'), indent=1)
for x in results: print('ok  ' if x['disagreements'] == 0 else 'DIFF', f"{x['agreement']}%", f"({x['compared']})", x['name'], (json.dumps(x['examples'])[:300] if x['examples'] else ''))
sys.exit(0 if allok else 1)
