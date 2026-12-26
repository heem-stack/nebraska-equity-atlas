"""Independent verification of geo_indicators_cancer_places_*: seeded random sample of staged cells re-queried one record at a time from the
release dataset named in the row's `source` (plain urllib, not the batch loader). Compares value and 95% limits."""
import collections, json, os, random, sys, time, urllib.parse, urllib.request
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
REL = {2020: {'county': 'dv4u-3x3q', 'place': 'q8xq-ygsk', 'tract': '4ai3-zynv', 'zcta': 'fbbf-hgkc'}, 2021: {'county': 'pqpp-u99h', 'place': 'q8ig-wwk9', 'tract': '373s-ayzu', 'zcta': 's85h-9xpy'},
       2022: {'county': 'duw2-7jbt', 'place': 'epbn-9bv3', 'tract': 'nw2y-v4gm', 'zcta': 'gd4x-jyhw'}, 2023: {'county': 'h3ej-a9ec', 'place': 'krqc-563j', 'tract': 'em5e-5hvn', 'zcta': '9umn-c3jf'}}
MID = {'places_cervical_crude_pct': 'CERVICAL', 'places_mammouse_crude_pct': 'MAMMOUSE', 'places_cancer_nonskin_crude_pct': 'CANCER', 'places_colon_screen_50_75_crude_pct': 'COLON_SCREEN'}
N = int(sys.argv[sys.argv.index('--n') + 1]) if '--n' in sys.argv else 400
rng = random.Random(20261223)
rows = []
for lv in ('county', 'place', 'tract', 'zcta'):
    rows += json.load(open(os.path.join(OUT, f'geo_indicators_cancer_places_{lv}_2018_2021.json'), encoding='utf-8'))
cw = {x['geography_id']: x['name'].split(' County')[0] for x in json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'county'}
sample = rng.sample(rows, N)
res, bad, last = collections.Counter(), [], [0]
for r in sample:
    rel = int(r['source'].split('-')[1]); lv = r['geography_level']; ds = REL[rel][lv]
    cond = f"stateabbr='NE' AND year='{r['year']}' AND measureid='{MID[r['indicator_id']]}' AND data_value_type='Crude prevalence'"
    if lv == 'county': cond += f" AND locationname='{cw[r['geography_id']]}'" if rel == 2020 else f" AND locationid='{r['geography_id']}'"
    elif lv == 'place': cond += f" AND locationid='{r['place_fips']}'"
    elif lv == 'tract': cond += f" AND locationid='{r['geography_id']}'"
    else: cond = cond.replace("stateabbr='NE' AND ", '') + f" AND locationid='{r['geography_id']}'"
    time.sleep(max(0, 0.3 - (time.time() - last[0]))); last[0] = time.time()
    url = f'https://data.cdc.gov/resource/{ds}.json?' + urllib.parse.urlencode({'$where': cond})
    d = json.loads(urllib.request.urlopen(url, timeout=120).read())
    if len(d) != 1: res['no_unique'] += 1; bad.append((r['indicator_id'], r['geography_id'], r['year'], len(d))); continue
    x = d[0]
    ok = (float(x['data_value']) - r['value']) < 0.0051 and abs(float(x['data_value']) - r['value']) < 0.0051 and (r.get('ci_low') is None or abs(float(x['low_confidence_limit']) - r['ci_low']) < 0.0051 and abs(float(x['high_confidence_limit']) - r['ci_high']) < 0.0051)
    res['agree' if ok else 'disagree'] += 1
    if not ok: bad.append((r['indicator_id'], r['geography_id'], r['year'], r['value'], x['data_value']))
print(dict(res), bad[:10])
json.dump({'sample': N, 'result': dict(res), 'bad': bad[:50]}, open(r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\cancer-places-verification.json', 'w'), indent=1)
sys.exit(1 if bad else 0)
