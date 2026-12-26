#!/usr/bin/env python
"""
06_verify_pooled.py -- INDEPENDENT verification of the pooled rural/urban series (different code path from 05-build-pooled-series.mjs):
  * language: Python (urllib), not Node;
  * variables: hard-coded Census variable ids, not label regexes; explicit `get=` lists, not group();
  * aggregation: own implementation of the Census sum / zero-estimate rule and proportion MOE (no lib/reliability.ts);
  * re-pulls (fresh, uncached) every county/tract record needed for a seeded random sample of >= 400 staged ACS rows plus ALL decennial rows;
  * compares each value, MOE, numerator and denominator;
  * also checks (a) rural + urban = Nebraska exactly for every count indicator, (b) the pooled 'nebraska' totals against the Census
    state-level published estimates (aggregate published by the Census), and (c) the Census urban/rural population (DHC P2) against the
    classification, (d) no percentages were averaged (every rate equals numerator / denominator).
Writes scripts/data-pull/rural/reports/pooled-verify.json. Exit code 1 on any disagreement beyond tolerance.
The Census key is read in-process from .env.local, never printed or written (URLs are redacted in errors).
"""
import json, math, os, random, re, sys, time, urllib.request, urllib.error

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
REPORT = os.path.join(ROOT, 'scripts', 'data-pull', 'rural', 'reports', 'pooled-verify.json')
SEED = 20261223

# machine-wide heavy lock (fix-reports/machine-efficiency-protocol.md rule 1): this verifier re-pulls hundreds of tables and loads ~40 MB of rows
import atexit, shutil
LOCK = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock'
def _take_lock():
    while True:
        try:
            os.mkdir(LOCK); break
        except FileExistsError:
            time.sleep(30)
    open(os.path.join(LOCK, 'owner.txt'), 'w').write(f'topic-rural-data | 06_verify_pooled.py | pid {os.getpid()} | {time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}\n')
    atexit.register(lambda: shutil.rmtree(LOCK, ignore_errors=True))
if os.environ.get('RURAL_NO_LOCK') != '1': _take_lock()

def load_key():
    if os.environ.get('CENSUS_API_KEY'): return os.environ['CENSUS_API_KEY']
    for line in open(os.path.join(ROOT, '.env.local'), encoding='utf-8'):
        m = re.match(r'^CENSUS_API_KEY=(.*)$', line.strip())
        if m: return m.group(1).strip('"\'')
    return None
KEY = load_key()
_last = [0.0]
def api(path, params):
    q = '&'.join(f'{k}={v}' for k, v in params.items())
    url = f'https://api.census.gov/data/{path}?{q}' + (f'&key={KEY}' if KEY else '')
    for attempt in range(6):
        wait = _last[0] + 0.27 - time.time()
        if wait > 0: time.sleep(wait)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'NebraskaEquityAtlas-verify'}), timeout=60) as r:
                return json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504): time.sleep(2 ** attempt); continue
            raise RuntimeError(f'HTTP {e.code} for {path} {list(params)[:2]}') from None
        except Exception:
            time.sleep(2 ** attempt)
    raise RuntimeError(f'failed {path}')

LETTER = {'black': 'B', 'aian': 'C', 'asian': 'D', 'nhpi': 'E', 'other': 'F', 'multiracial': 'G', 'white': 'H', 'hispanic': 'I'}
SUMMED = 'ABCDEFG'
# (table, base_available) and variable ids per selector (positions are identical across 2014/2019/2024 for these race tables)
VARS = {
    'B01001': {'base': True, 'total': ['001']},
    'B17001': {'base': True, 'total': ['001'], 'below': ['002']},
    'C27001': {'base': False, 'total': ['001'], 'uninsured': ['004', '007', '010']},
    'C23002': {'base': False, 'total': ['001'], 'employed': ['007', '012', '020', '025'], 'unemployed': ['008', '013', '021', '026']},
    'B25003': {'base': True, 'total': ['001'], 'owner': ['002']},
    'C15002': {'base': False, 'total': ['001'], 'bach': ['006', '011'], 'lths': ['003', '008']},
    'B28009': {'base': False, 'total': ['001'], 'broadband': ['004'], 'noint': ['005', '006']},
}
IND = {  # indicator id (without prefix) -> (table, numerator selectors, denominator selectors or None)
    'population': ('B01001', ['total'], None),
    'poverty_count': ('B17001', ['below'], None), 'poverty_rate': ('B17001', ['below'], ['total']),
    'uninsured_count': ('C27001', ['uninsured'], None), 'uninsured_rate': ('C27001', ['uninsured'], ['total']),
    'employed_count': ('C23002', ['employed'], None), 'unemployed_count': ('C23002', ['unemployed'], None),
    'unemployment_rate': ('C23002', ['unemployed'], ['employed', 'unemployed']),
    'employment_population_ratio': ('C23002', ['employed'], ['total']),
    'households': ('B25003', ['total'], None), 'homeowner_households': ('B25003', ['owner'], None), 'homeownership_rate': ('B25003', ['owner'], ['total']),
    'bachelors_plus_count': ('C15002', ['bach'], None), 'bachelors_plus_rate': ('C15002', ['bach'], ['total']),
    'less_than_hs_rate': ('C15002', ['lths'], ['total']),
    'no_internet_count': ('B28009', ['noint'], None), 'no_internet_rate': ('B28009', ['noint'], ['total']), 'broadband_rate': ('B28009', ['broadband'], ['total']),
}

_cache = {}
def pull(year, table_letter, level, varids):
    """fresh pull (process-local memo only): returns {geoid: {var: (e, m)}}"""
    key = (year, table_letter, level, tuple(varids))
    if key in _cache: return _cache[key]
    t = table_letter
    names = ','.join(f'{t}_{v}{s}' for v in varids for s in 'EM')
    params = {'get': 'NAME,' + names}
    if level == 'county': params.update({'for': 'county:*', 'in': 'state:31'})
    else: params.update({'for': 'tract:*', 'in': 'state:31&in=county:*'})
    j = api(f'{year}/acs/acs5', params)
    h = j[0]; ix = {k: i for i, k in enumerate(h)}
    out = {}
    for r in j[1:]:
        gid = r[ix['state']] + r[ix['county']] + (r[ix['tract']] if level == 'tract' else '')
        d = {}
        for v in varids:
            e = r[ix[f'{t}_{v}E']]; m = r[ix[f'{t}_{v}M']]
            e = None if e is None or float(e) <= -222222222 else float(e)
            m = None if m is None else float(m)
            d[v] = (e, m)
        out[gid] = d
    _cache[key] = out
    return out

def agg(parts):
    """Census rule: sum; MOE = sqrt(sum of squared MOEs of nonzero estimates + square of the single largest MOE among zero estimates)"""
    tot = 0.0; ss = 0.0; mz = 0.0
    for e, m in parts:
        if e is None or m is None: return None
        if m < 0: m = 0.0
        tot += e
        if e == 0: mz = max(mz, m)
        else: ss += m * m
    return tot, math.sqrt(ss + mz * mz)

def prop_moe(x, mx, y, my):
    p = x / y; rad = mx * mx - p * p * my * my
    return (math.sqrt(rad) if rad >= 0 else math.sqrt(mx * mx + p * p * my * my)) / abs(y)

def members_of(pool, row):
    return pool['members_2010'] if row.get('pool_tract_vintage') == '2010' else pool['members']

def all_ids(table):
    return sorted({v for k, vs in VARS[table].items() if k != 'base' for v in vs})

def pooled_components(year, pool, table, race, names, members):
    spec = VARS[table]
    letters = ([''] if spec['base'] else list(SUMMED)) if race == 'all' else [LETTER[race]]
    parts = []
    for L in letters:
        tl = table + L
        data = pull(year, tl, pool['level'], all_ids(table))
        for g in members:
            rec = data.get(g)
            if rec is None: return None
            for n in names:
                for v in spec[n]: parts.append(rec[v])
    return agg(parts)

cls = json.load(open(os.path.join(DATA, 'geo_rural_classification.json'), encoding='utf-8'))
POOLS = cls['pools']
acs = [r for part in ('2010_2016', '2017_2024') for r in json.load(open(os.path.join(DATA, f'geo_indicators_rural_pooled_acs5_{part}.json'), encoding='utf-8'))]
dec = json.load(open(os.path.join(DATA, 'geo_indicators_rural_pooled_dec.json'), encoding='utf-8'))
rng = random.Random(SEED)

results = []
def rec(name, n, bad, detail=''):
    results.append(dict(name=name, compared=n, disagreements=len(bad), agreement=round(100 * (n - len(bad)) / n, 3) if n else None, examples=bad[:8], detail=detail))

# ---- 1. seeded random sample of staged ACS rows, re-pulled and recomputed independently
base_ids = {k for k in IND}
cand = [r for r in acs if r['indicator_id'].replace('rural_pool_', '') in base_ids and not r['suppressed']]
by_ind = {}
for r in cand: by_ind.setdefault(r['indicator_id'], []).append(r)
sample = []
# at least 15 rows per indicator (stratified) then fill to 400 randomly
for k, v in sorted(by_ind.items()):
    sample += rng.sample(v, min(15, len(v)))
# at least 12 rows per vintage year so every ACS vintage 2010-2024 is re-pulled
for yr in sorted({r['year'] for r in cand}):
    have = sum(1 for r in sample if r['year'] == yr)
    pool_y = [r for r in cand if r['year'] == yr and r not in sample]
    sample += rng.sample(pool_y, min(max(0, 12 - have), len(pool_y)))
# tract pools in both tract vintages
for tv in ('2010', '2020'):
    pool_t = [r for r in cand if r.get('pool_tract_vintage') == tv and r not in sample]
    sample += rng.sample(pool_t, min(40, len(pool_t)))
rest = [r for r in cand if r not in sample]
sample += rng.sample(rest, max(0, 600 - len(sample)))
bad_v, bad_m, bad_n, bad_d, bad_rate = [], [], [], [], []
n_checked = 0
for r in sample:
    name = r['indicator_id'].replace('rural_pool_', '')
    table, num, den = IND[name]
    pool = POOLS[r['pool_key']]
    year = r['year']
    if table == 'B28009' and year < 2017: continue
    mem = members_of(pool, r)
    N = pooled_components(year, pool, table, r['race_group'], num, mem)
    D = pooled_components(year, pool, table, r['race_group'], den, mem) if den else None
    tag = f"{year}|{r['pool_key']}|{r['race_group']}|{name}"
    n_checked += 1
    if N is None or (den and D is None): bad_v.append((tag, 'incomplete in independent pull')); continue
    if den is None:
        if abs(N[0] - r['value']) > 1e-6: bad_v.append((tag, N[0], r['value']))
        if abs(N[1] - (r['moe'] or 0)) > 0.011: bad_m.append((tag, round(N[1], 3), r['moe']))
    else:
        if D[0] == 0: continue
        p = 100 * N[0] / D[0]
        if abs(p - r['value']) > 0.0006: bad_v.append((tag, round(p, 4), r['value']))
        mo = 100 * prop_moe(N[0], N[1], D[0], D[1])
        if abs(mo - (r['moe'] or 0)) > 0.0011: bad_m.append((tag, round(mo, 4), r['moe']))
        if abs(N[0] - r['numerator']) > 1e-6: bad_n.append((tag, N[0], r['numerator']))
        if abs(D[0] - r['denominator']) > 1e-6: bad_d.append((tag, D[0], r['denominator']))
rec('ACS pooled VALUE vs independent re-pull (seeded sample)', n_checked, bad_v, f'seed {SEED}, stratified >=15 per indicator')
rec('ACS pooled MOE vs independent aggregation (seeded sample)', n_checked, bad_m)
rec('ACS pooled NUMERATOR vs independent re-pull', sum(1 for r in sample if IND[r['indicator_id'].replace('rural_pool_', '')][2]), bad_n)
rec('ACS pooled DENOMINATOR vs independent re-pull', sum(1 for r in sample if IND[r['indicator_id'].replace('rural_pool_', '')][2]), bad_d)

# ---- 2. every rate equals numerator / denominator (no averaged percentages) for ALL staged rows
bad = []; n = 0
for r in acs + dec:
    if r.get('unit') == 'percent' and not r['suppressed'] and r.get('numerator') is not None and r.get('denominator'):
        n += 1
        if abs(100 * r['numerator'] / r['denominator'] - r['value']) > 0.0006: bad.append((r['indicator_id'], r['pool_key'], r['race_group'], r['year']))
rec('Every staged percent equals 100 x numerator / denominator (all rows)', n, bad)

# ---- 3. partition identities on staged counts: rural + urban = Nebraska (county pools), exactly
idx = {(r['indicator_id'], r['pool_key'], r['race_group'], r['year']): r for r in acs + dec}
bad = []; n = 0
for (iid, pk, rg, yr), r in list(idx.items()):
    if pk != 'rural_nonmetro' or r.get('unit') != 'count' or r['value'] is None: continue
    u = idx.get((iid, 'urban_metro', rg, yr)); s = idx.get((iid, 'nebraska', rg, yr))
    if not u or not s or u['value'] is None or s['value'] is None: continue
    n += 1
    if abs(r['value'] + u['value'] - s['value']) > 1e-6: bad.append((iid, rg, yr, r['value'], u['value'], s['value']))
rec('Rural + urban = Nebraska, every staged count (ACS and 2020 Census)', n, bad)
bad = []; n = 0
for (iid, pk, rg, yr), r in list(idx.items()):
    if pk != 'rural_nonmetro' or r.get('unit') != 'count' or r['value'] is None: continue
    parts = [idx.get((iid, k, rg, yr)) for k in ('micropolitan', 'noncore')]
    if any(p is None or p['value'] is None for p in parts): continue
    n += 1
    if abs(sum(p['value'] for p in parts) - r['value']) > 1e-6: bad.append((iid, rg, yr))
rec('Micropolitan + noncore = rural (non-metro), every staged count', n, bad)
bad = []; n = 0
for (iid, pk, rg, yr), r in list(idx.items()):
    if pk != 'rural_nonmetro' or r.get('unit') != 'count' or r['value'] is None: continue
    parts = [idx.get((iid, k, rg, yr)) for k in ('rucc_4_5', 'rucc_6_7', 'rucc_8_9')]
    if any(p is None or p['value'] is None for p in parts): continue
    n += 1
    if abs(sum(p['value'] for p in parts) - r['value']) > 1e-6: bad.append((iid, rg, yr))
rec('RUCC 4-5 + 6-7 + 8-9 = rural (non-metro), every staged count', n, bad)

# ---- 4. decennial 2010 and 2020: every staged row vs a fresh API pull and the published state totals
DEC_CFG = {
    2020: ('2020/dec/dhc', {'all': 'P3_001N', 'black': 'P3_003N', 'aian': 'P3_004N', 'asian': 'P3_005N', 'nhpi': 'P3_006N', 'other': 'P3_007N', 'multiracial': 'P3_008N', 'white': 'P5_003N', 'hispanic': 'P5_010N'}),
    2010: ('2010/dec/sf1', {'all': 'P003001', 'black': 'P003003', 'aian': 'P003004', 'asian': 'P003005', 'nhpi': 'P003006', 'other': 'P003007', 'multiracial': 'P003008', 'white': 'P005003', 'hispanic': 'P005010'}),
}
def dec_pull(ds, level, var):
    p = {'get': f'NAME,{var}'}
    if level == 'county': p.update({'for': 'county:*', 'in': 'state:31'})
    else: p.update({'for': 'tract:*', 'in': 'state:31&in=county:*'})
    j = api(ds, p); h = j[0]; ix = {k: i for i, k in enumerate(h)}
    return {r[ix['state']] + r[ix['county']] + (r[ix['tract']] if level == 'tract' else ''): int(r[ix[var]]) for r in j[1:]}
decc = {(yr, lv, rg): dec_pull(cfg[0], lv, v) for yr, cfg in DEC_CFG.items() for lv in ('county', 'tract') for rg, v in cfg[1].items()}
bad = []; n = 0
for r in dec:
    if r['indicator_id'] != 'rural_pool_dec_population': continue
    pool = POOLS[r['pool_key']]
    mem = members_of(pool, r)
    s_ = sum(decc[(r['year'], pool['level'], r['race_group'])][g] for g in mem)
    n += 1
    if s_ != r['value']: bad.append((r['year'], r['pool_key'], r['race_group'], s_, r['value']))
rec('Decennial 2010 and 2020 pooled counts vs fresh API pull (every year x pool x race)', n, bad)
st = {}
for yr, cfg in DEC_CFG.items():
    for rg, v in cfg[1].items():
        j = api(cfg[0], {'get': f'NAME,{v}', 'for': 'state:31'}); st[(yr, rg)] = int(j[1][1])
bad = []; n = 0
for r in dec:
    if r['indicator_id'] == 'rural_pool_dec_population' and r['pool_key'] == 'nebraska':
        n += 1
        if r['value'] != st[(r['year'], r['race_group'])]: bad.append((r['year'], r['race_group'], r['value'], st[(r['year'], r['race_group'])]))
rec('Decennial: pooled Nebraska (93 counties) equals the published state total, every race group, 2010 and 2020', n, bad)
bad = []; n = 0
for yr in DEC_CFG:
    for rg in DEC_CFG[yr][1]:
        n += 1
        t = sum(decc[(yr, 'tract', rg)].values())
        if t != st[(yr, rg)]: bad.append((yr, rg, t, st[(yr, rg)]))
rec('Decennial: sum over all census tracts of the year equals the published state total, every race group, 2010 and 2020', n, bad)
# classification urban/rural against fresh API (2020 DHC P2 and 2010 SF1 P002)
j = api('2020/dec/dhc', {'get': 'NAME,P2_002N,P2_003N', 'for': 'state:31'})
rec('Census 2020 urban + rural population (P2) state row equals classification', 1, [] if (int(j[1][1]), int(j[1][2])) == (cls['meta']['summary']['ne_urban_pop_2020'], cls['meta']['summary']['ne_rural_pop_2020']) else ['state'])
j = api('2010/dec/sf1', {'get': 'NAME,P002002,P002005,P001001', 'for': 'state:31'})
u10 = sum(t['census_urban_pop_2010'] for t in cls['tracts_2010'].values()); r10 = sum(t['census_rural_pop_2010'] for t in cls['tracts_2010'].values())
rec('Census 2010 urban + rural (SF1 P002) state row equals the sum over the classified 2010 tracts', 1, [] if (int(j[1][1]), int(j[1][2])) == (u10, r10) else [('state', j[1], u10, r10)])

# ---- 5. pooled Nebraska ACS totals vs the Census published STATE estimates (counts: sum of counties vs state row)
bad = []; n = 0; moe_note = []
checked_state = []
for year in [2010, 2013, 2016, 2019, 2022, 2024]:
    for ind in ('population', 'poverty_count', 'uninsured_count', 'households', 'homeowner_households', 'employed_count'):
        table, num, den = IND[ind]
        if table == 'B28009' and year < 2017: continue
        for race in list(LETTER) + ['all']:
            row = idx.get((f'rural_pool_{ind}', 'nebraska', race, year))
            if not row or row['value'] is None: continue
            spec = VARS[table]
            letters = ([''] if spec['base'] else list(SUMMED)) if race == 'all' else [LETTER[race]]
            parts = []
            for L in letters:
                ids = sorted({v for nme in num for v in spec[nme]})
                names = ','.join(f'{table}{L}_{v}{s}' for v in ids for s in 'EM')
                j = api(f'{year}/acs/acs5', {'get': 'NAME,' + names, 'for': 'state:31'})
                h = j[0]; ix = {k: i for i, k in enumerate(h)}
                for v in ids:
                    parts.append((float(j[1][ix[f'{table}{L}_{v}E']]), float(j[1][ix[f'{table}{L}_{v}M']])))
            sv = agg(parts)
            n += 1
            checked_state.append((year, ind, race, row['value'], sv[0], round(row['moe'] or 0, 1), round(sv[1], 1)))
            if abs(sv[0] - row['value']) > 0.5: bad.append((year, ind, race, row['value'], sv[0]))
rec('ACS: pooled Nebraska (sum of 93 counties) vs the published state estimate (counts; published state = Census-aggregated)', n, bad,
    'Census state estimates are produced from the same person weights, so county sums normally equal them; disagreements are listed, not hidden')

# ---- done
allok = all(r['disagreements'] == 0 for r in results)
os.makedirs(os.path.dirname(REPORT), exist_ok=True)
json.dump(dict(verified_at=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), seed=SEED, all_agree=allok, results=results,
               state_comparison_sample=checked_state[:60]), open(REPORT, 'w'), indent=1)
for r in results:
    print('ok  ' if r['disagreements'] == 0 else 'DIFF', f"{r['agreement']}%", f"({r['compared']})", r['name'], (json.dumps(r['examples'])[:300] if r['examples'] else ''))
sys.exit(0 if allok else 1)
