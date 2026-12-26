"""Year audit for BRFSS / PLACES / 500 Cities cancer series (2010 directive): first/last year, years missing 2010..latest and why.
Writes fix-reports/coverage-ledger-cancer-years-screening.csv."""
import collections, csv, json, os, re
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
FR = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
def load(f): return json.load(open(os.path.join(OUT, f), encoding='utf-8'))
CANCER_Q = re.compile(r'brfss_q\.(chcocnc|chcscnc|col10yr|fs5yr|lcspstf|mam|rfmam|rfpap|rfpsa|rfsigm|rfblds|crcrec|rfblds)', re.I)
rows = [r for r in load('geo_indicators_health_cdc_brfss_state_2011_2025.json') if CANCER_Q.match(r['indicator_id'])] + load('geo_indicators_cancer_brfss_2010.json')
by = collections.defaultdict(lambda: {'pub': set(), 'sup': set(), 'races': collections.defaultdict(set)})
for r in rows:
    b = by[r['indicator_id']]
    (b['sup'] if r['suppressed'] else b['pub']).add(r['year'])
    if not r['suppressed']: b['races'][r['race_group']].add(r['year'])
out = []
for iid, b in sorted(by.items()):
    yrs = sorted(b['pub'] | b['sup'])
    lo, hi = yrs[0], yrs[-1]
    miss = [y for y in range(max(2010, lo), hi + 1) if y not in b['pub'] | b['sup']]
    allsup = sorted(b['sup'] - b['pub'])
    out.append(['BRFSS', iid, lo, hi, ','.join(map(str, sorted(b['pub']))), ','.join(map(str, miss)), 'question not asked / not published in odd years (BRFSS core screening questions are biennial)' if miss else '', ','.join(map(str, allsup)), 'state only; races with a published value: ' + ','.join(sorted(b['races']))])
for fn, src in ((f'geo_indicators_cancer_places_county_2018_2021.json', 'PLACES 2020-2023 releases'), ('geo_indicators_health_places_county_2022_2023.json', 'PLACES 2025 release'), ('geo_indicators_cancer_500cities_place_2014_2017.json', '500 Cities 2016-2019 releases')):
    try: d = load(fn)
    except Exception: continue
    ids = collections.defaultdict(set)
    for r in d:
        if re.search(r'cancer|mammo|colon|cervical|paptest', r['indicator_id']): ids[r['indicator_id']].add(r['year'])
    for iid, ys in sorted(ids.items()):
        ys = sorted(ys)
        out.append([src, iid, ys[0], ys[-1], ','.join(map(str, ys)), ','.join(str(y) for y in range(max(2010, ys[0]), ys[-1] + 1) if y not in ys), 'the model publishes screening items only for even BRFSS years' if 'screen' in iid or 'mammo' in iid or 'cervical' in iid or 'pap' in iid else 'none', '', 'county/place/ZIP/tract' if 'cities' not in src else 'Omaha, Lincoln only'])
out.append(['PLACES / 500 Cities', 'all cancer measures', 2014, 2023, '', '2010-2013 (all), 2014-2017 (county/ZIP/tract; place except Omaha and Lincoln)', 'not published: PLACES starts in data year 2018 (county/place/tract/ZIP); 500 Cities covers only cities of 50,000+ (Omaha, Lincoln) for 2014-2017, tracts use 2010 boundaries', '', ''])
with open(os.path.join(FR, 'coverage-ledger-cancer-years-screening.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['source', 'indicator_id', 'first_year', 'last_year', 'years_published', 'years_missing_2010_on', 'reason', 'years_all_suppressed', 'note']); w.writerows(out)
print(len(out), 'rows')
for r in out[:60]: print(r[1][:48].ljust(48), r[2], r[3], 'miss:', r[5][:40], '| allsup:', r[7])
