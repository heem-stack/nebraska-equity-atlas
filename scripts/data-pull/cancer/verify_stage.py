"""Independent verification of the staged USCS stage-at-diagnosis rows (all cells, not a sample: the file is small).
(1) value == 100 * numerator / denominator (rounding 0.05) for every published row that carries them;
(2) every published row re-matches the LIVE Stage_byState payload (plain urllib, own id maps): same value / count;
(3) every suppressed row is suppressed (code > 540) in the live payload; (4) late-stage rows equal (regional+distant)/(loc+reg+dist) from live counts."""
import collections, json, os, re, sys, time, urllib.request
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
SLUG = {'all_sites': 1, 'brain_cns': 3, 'cervix': 73, 'colorectal': 76, 'uterine_corpus': 66, 'esophagus': 64, 'female_breast': 5, 'hodgkin_lymphoma': 71, 'kaposi_sarcoma': 11,
        'kidney': 62, 'larynx': 63, 'leukemia': 12, 'liver': 60, 'lung_bronchus': 61, 'melanoma': 58, 'mesothelioma': 19, 'myeloma': 21, 'non_hodgkin_lymphoma': 40,
        'oral_cavity_pharynx': 18, 'ovary': 52, 'pancreas': 53, 'prostate': 57, 'stomach': 28, 'testis': 29, 'thyroid': 30, 'urinary_bladder': 35}
SUB = {'hr_pos_her2_neg': 1, 'hr_neg_her2_neg': 2, 'hr_pos_her2_pos': 3, 'hr_neg_her2_pos': 4}
ST = {'in_situ': 1, 'localized': 4, 'regional': 3, 'distant': 5, 'unstaged': 2, 'regional_distant': 6}
AGE = {'': 23, 'under65': 25, '65plus': 28, 'under45': 24, '45_54': 26, '55_64': 27, '65_74': 29, '75plus': 30}
RACE = {'all': 1, 'white': 8, 'black': 11, 'aian': 12, 'asian': 13, 'hispanic': 6}
last = [0.0]
def live(site):
    for a in range(5):
        time.sleep(max(0, 0.3 - (time.time() - last[0]))); last[0] = time.time()
        try:
            body = urllib.request.urlopen(urllib.request.Request(f'https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/Stage_byState_Data_byCancerSiteID_{site}', headers={'User-Agent': 'nebraska-equity-atlas-verify'}), timeout=180).read().decode()
            d = json.loads(body); d = json.loads(d) if isinstance(d, str) else d
            return list(d[0].values())[0]
        except Exception:
            time.sleep(2 ** a)
    raise SystemExit('fetch failed')
def parse(iid):
    m = re.fullmatch(r'cancer\.(late_stage|stage_(\w+?))_pct\.(.+)', iid)
    kind = 'late' if m.group(1) == 'late_stage' else m.group(2)
    rest = m.group(3)
    age = ''
    for a in ('under65', '65plus', 'under45', '45_54', '55_64', '65_74', '75plus'):
        if rest.endswith('_' + a): age, rest = a, rest[:-(len(a) + 1)]; break
    sex = 1
    for sfx, v in (('_male', 2), ('_female', 3)):
        if rest.endswith(sfx): sex, rest = v, rest[:-len(sfx)]
    sub = None
    for k in SUB:
        if rest.endswith('_' + k): sub, rest = SUB[k], rest[:-(len(k) + 1)]
    return kind, SLUG[rest], sub, sex, AGE[age]
rows = []
for fn in ('geo_indicators_cancer_uscs_stage.json', 'geo_indicators_cancer_uscs_stage_suppressed.json'):
    rows += json.load(open(os.path.join(OUT, fn), encoding='utf-8'))
res, bad, cache = collections.Counter(), [], {}
for r in rows:
    kind, site, sub, sex, age = parse(r['indicator_id'])
    if site not in cache: cache[site] = [x for x in live(site) if x['GeoLocationID'] == 28]
    ne = cache[site]
    sx = sex if sex != 1 or site not in (73, 66, 52, 5, 57, 29) else (2 if site in (57, 29) else 3)
    rid = RACE[r['race_group']]
    g = [x for x in ne if x['RaceID'] == rid and x['SexID'] == sx and x['AgeID'] == age and x.get('CancerSubTypeID') == sub]
    if not r['suppressed'] and r.get('numerator') is not None and r.get('denominator'):
        okv = abs(r['value'] - 100.0 * r['numerator'] / r['denominator']) <= 0.051
        res['value_eq_num_over_den' if okv else 'value_ne_num_over_den'] += 1
        if not okv: bad.append(('num/den', r['indicator_id'], r['race_group'], r['value'], r['numerator'], r['denominator']))
    if kind == 'late':
        rt4 = {x['StageID']: x for x in g if x['RateTypeID'] == 4}
        comps = [rt4[k] for k in (3, 5, 6) if k in rt4] + ([rt4[4]] if 4 in rt4 else [])
        if r['suppressed']:
            ok = any(c['Suppression'] > 540 for c in comps)
        else:
            num = sum(rt4[k]['count'] for k in (3, 5, 6) if k in rt4); den = num + rt4[4]['count']
            ok = all(c['Suppression'] == 540 for c in comps) and abs(100.0 * num / den - r['value']) < 0.051 and r['numerator'] == num and r['denominator'] == den
    else:
        sid = ST[kind]; rt = 5 if kind == 'unstaged' else 4
        c = [x for x in g if x['StageID'] == sid and x['RateTypeID'] == rt]
        ok = len(c) == 1 and ((c[0]['Suppression'] > 540) if r['suppressed'] else (c[0]['Suppression'] == 540 and c[0]['value'] == r['value'] and c[0]['count'] == r['numerator']))
    res['agree' if ok else 'disagree'] += 1
    if not ok: bad.append(('live', r['indicator_id'], r['race_group'], r.get('value')))
print(dict(res), 'rows', len(rows), 'bad', len(bad), bad[:10])
json.dump({'rows': len(rows), 'result': dict(res), 'bad': bad[:50]}, open(r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\cancer-stage-verification.json', 'w'), indent=1)
sys.exit(1 if bad else 0)
