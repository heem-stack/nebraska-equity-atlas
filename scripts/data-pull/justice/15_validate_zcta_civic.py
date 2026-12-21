"""Independent spot-checks for the ZCTA civic files: each indicator's 'all'-race value is re-derived from a DIFFERENT Census table / subject table
(fresh, uncached API calls) for 5 non-suppressed ZCTAs in each of 2 vintages; plus a race-specific code-path re-fetch (Black B05003B).
Writes manifests/justice_zcta_validation.json."""
import sys, random, math
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
ck = key('CENSUS_API_KEY'); random.seed(7)
def fetch(v, kind, vars_, zc):
    path = 'acs/acs5/subject' if kind == 'S' else 'acs/acs5'
    q = {'get': 'NAME,' + ','.join(vars_), 'for': 'zip code tabulation area:' + ','.join(zc)}
    if v <= 2019: q['in'] = 'state:31'
    try: rows = get(f'https://api.census.gov/data/{v}/{path}', params=q, secret_param=('key', ck), cache=False, timeout=120)
    except RuntimeError:                                  # subject-table endpoint: no state parent for ZCTAs; ZCTAs that span states are 'ambiguous' -> wildcard + local filter
        q['for'] = 'zip code tabulation area:*'; q.pop('in', None)
        rows = get(f'https://api.census.gov/data/{v}/{path}', params=q, secret_param=('key', ck), cache=False, timeout=180)
        zs = set(zc); h = rows[0]; rows = [h] + [r for r in rows[1:] if r[h.index('zip code tabulation area')] in zs]
    h = rows[0]
    return {r[h.index('zip code tabulation area')]: {c: (float(r[h.index(c)]) if r[h.index(c)] is not None else float('nan')) for c in vars_} for r in rows[1:]}
import requests
def requests_labels(v):
    j = requests.get(f'https://api.census.gov/data/{v}/acs/acs5/groups/B05003B.json', timeout=60).json()['variables']
    return {k: x['label'].replace('!!', '|') for k, x in j.items() if k.endswith('E') and not k.endswith('EA') and k.startswith('B05003B_')}
out = {'checks': [], 'fail': 0}
def rec(**k):
    k['ok'] = bool(k['ok']); out['checks'].append(k); out['fail'] += (not k['ok'])
    print(('ok  ' if k['ok'] else 'FAIL'), {a: b for a, b in k.items() if a != 'ok'}, flush=True)
for v in (2019, 2024):
    rows = json.loads((OUT / f'geo_indicators_civic_acs5_zcta_race_{v}.json').read_text(encoding='utf8'))
    by = {}
    for r in rows:
        if r['race_group'] == 'all' and not r['suppressed']: by.setdefault(r['indicator_id'], {})[r['geography_id']] = r
    for iid, vars_, fn, tol in [
        ('nea_civ_noncitizen_share_pct', ['B05001_006E', 'B05001_001E'], lambda d: d['B05001_006E'] / d['B05001_001E'] * 100, 0.02),
        ('nea_civ_foreign_born_share_pct', ['B05002_013E', 'B05002_001E'], lambda d: d['B05002_013E'] / d['B05002_001E'] * 100, 0.02),
        ('nea_civ_citizen_voting_age_share_pct', ['B29001_001E'], None, 0),
    ]:
        cand = [z for z, r in by.get(iid, {}).items() if r['denominator'] and r['denominator'] > 500]
        pick = random.sample(cand, min(5, len(cand)))
        d = fetch(v, 'B', vars_, pick)
        for z in pick:
            r = by[iid][z]
            if any(math.isnan(x) for x in d[z].values()): continue    # API returned null for this ZCTA/table (independent source unavailable)
            if fn: indep = fn(d[z]); ok = abs(indep - r['value']) <= max(tol * 100 * 0 + 0.01, 0.01) or abs(indep - r['value']) < 0.011
            else: indep = d[z]['B29001_001E']; ok = abs(indep - r['numerator']) <= 1 or abs(indep - r['numerator']) <= (r['moe'] or 0) * r['denominator'] / 100   # CVAP count = citizen 18+ total
            rec(vintage=v, indicator=iid, zcta=z, file=r['value'] if fn else r['numerator'], independent=round(indep, 2), ok=ok, via='B05001' if 'nonc' in iid else 'B05002' if 'foreign' in iid else 'B29001 count')
    for iid, var, kind in [('nea_civ_veteran_share_pct', 'S2101_C04_001E', 'S'), ('nea_civ_lep_share_pct', 'S1601_C05_001E', 'S'), ('nea_civ_limited_english_household_share_pct', 'S1602_C04_001E', 'S')]:
        if iid == 'nea_civ_lep_share_pct' and v <= 2019: var = 'S1601_C05_001E'
        cand = [z for z, r in by.get(iid, {}).items() if r['denominator'] and r['denominator'] > 500]
        pick = random.sample(cand, min(5, len(cand)))
        d = fetch(v, kind, [var] + (['S1601_C01_001E'] if iid == 'nea_civ_lep_share_pct' else []), pick)
        for z in pick:
            r = by[iid][z]
            if math.isnan(d[z][var]): continue
            ind = d[z][var]
            if iid == 'nea_civ_lep_share_pct': ind = ind / d[z]['S1601_C01_001E'] * 100      # S1601_C05_001E is a COUNT (speak English less than very well); divide by C01 total pop 5+
            ok = abs(ind - r['value']) <= 0.06      # subject tables publish 1 decimal
            rec(vintage=v, indicator=iid, zcta=z, file=r['value'], independent=round(ind, 2), ok=ok, via=var)
    # race-specific code-path check: Black noncitizen share from a fresh B05003B call
    cand = [r for r in rows if r['race_group'] == 'black' and r['indicator_id'] == 'nea_civ_noncitizen_share_pct' and not r['suppressed']]
    for r in random.sample(cand, min(5, len(cand))):
        lb = {k: l.replace(':', '') for k, l in requests_labels(v).items()}
        nc = [k for k, l in lb.items() if l.endswith('Not a U.S. citizen')]
        vs = ['B05003B_001E'] + nc
        d = fetch(v, 'B', vs, [r['geography_id']])[r['geography_id']]
        indep = sum(d[k] for k in nc) / d['B05003B_001E'] * 100
        rec(vintage=v, indicator='nea_civ_noncitizen_share_pct(black)', zcta=r['geography_id'], file=r['value'], independent=round(indep, 2), ok=abs(indep - r['value']) < 0.011, via='B05003B fresh call (2024 layout vars)')
(MANIFEST_DIR / 'justice_zcta_validation.json').write_text(json.dumps(out, indent=1), encoding='utf8')
print('total', len(out['checks']), 'fail', out['fail'])
