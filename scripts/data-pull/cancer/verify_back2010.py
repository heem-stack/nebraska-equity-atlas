"""Verify ALL staged 2010-floor cells (BRFSS 2010: 36 rows; 500 Cities: 20 rows) one record at a time against the live source (plain urllib)."""
import json, os, sys, time, urllib.parse, urllib.request
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
REL = {2016: '9z78-nsfp', 2017: 'vurf-k5wr', 2018: 'rja3-32tc', 2019: '6vp6-wxuq'}
BO = {'all': 'Overall', 'white': 'White, non-Hispanic', 'black': 'Black, non-Hispanic', 'hispanic': 'Hispanic', 'multiracial': 'Multiracial, non-Hispanic', 'other': 'Other, non-Hispanic'}
MID = {'places_cancer_nonskin_crude_pct': 'CANCER', 'places_mammouse_crude_pct': 'MAMMOUSE', 'places_colon_screen_50_75_crude_pct': 'COLON_SCREEN', 'places_paptest_crude_pct': 'PAPTEST'}
last = [0]
def get(url):
    time.sleep(max(0, 0.3 - (time.time() - last[0]))); last[0] = time.time()
    return json.loads(urllib.request.urlopen(url, timeout=120).read())
bad, ok = [], 0
for r in json.load(open(os.path.join(OUT, 'geo_indicators_cancer_brfss_2010.json'), encoding='utf-8')):
    qid = '_' + r['indicator_id'].split('.')[1].upper()
    d = get('https://data.cdc.gov/resource/y4ft-s73h.json?' + urllib.parse.urlencode({'$where': f"locationabbr='NE' AND year='2010' AND questionid='{qid}' AND break_out='{BO[r['race_group']]}'"}))
    yes = [x for x in d if x['response'] == 'Yes']; no = [x for x in d if x['response'] == 'No']
    n = int(float(yes[0]['sample_size'])) + int(float(no[0]['sample_size']))
    good = len(yes) == 1 and len(no) == 1 and r['denominator'] == n and (r['suppressed'] and (n < 100 or yes[0].get('data_value') in (None, '')) or (not r['suppressed'] and abs(float(yes[0]['data_value']) - r['value']) < 0.005 and r['numerator'] == int(float(yes[0]['sample_size']))))
    ok += good
    if not good: bad.append(('brfss', r['indicator_id'], r['race_group']))
for r in json.load(open(os.path.join(OUT, 'geo_indicators_cancer_500cities_place_2014_2017.json'), encoding='utf-8')):
    rel = int(r['source'].split('-')[1])
    d = get(f'https://data.cdc.gov/resource/{REL[rel]}.json?' + urllib.parse.urlencode({'$where': f"stateabbr='NE' AND geographiclevel='City' AND cityfips='{r['place_fips']}' AND measureid='{MID[r['indicator_id']]}' AND year='{r['year']}' AND data_value_type='Crude prevalence'"}))
    good = len(d) == 1 and abs(float(d[0]['data_value']) - r['value']) < 0.005
    ok += good
    if not good: bad.append(('500c', r['indicator_id'], r['geography_id'], r['year']))
print({'agree': ok, 'bad': bad})
sys.exit(1 if bad else 0)
