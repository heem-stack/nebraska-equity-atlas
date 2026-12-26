"""Independent verification of the staged NAEP files (different code path from pull_naep.mjs/build_naep.mjs).
Python parser, single-statistic calls, categoryindex (one cell per call), ShowDetails=true (not QCData), Nebraska or NP only.
Seeded random sample (seed 20261224). Usage: python -I verify_naep.py [n_cells]
"""
import json, random, sys, os, re, time, hashlib, urllib.request, urllib.parse, threading
from concurrent.futures import ThreadPoolExecutor

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
PUB = os.path.join(REPO, 'public', 'data')
CACHE = 'C:/Users/meeha/gate-scratch/source-cache/naep_verify'
OUTJ = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/verify_result.json'
os.makedirs(CACHE, exist_ok=True)
N = int(sys.argv[1]) if len(sys.argv) > 1 else 400

STAT = {'score': 'MN:MN', 'share_students': 'RP:RP', 'pct_below_basic': 'ALC:BB', 'pct_at_or_above_basic': 'ALC:AB', 'pct_at_or_above_proficient': 'ALC:AP',
        'pct_advanced': 'ALC:AD', 'pct_at_basic': 'ALD:BA', 'pct_at_proficient': 'ALD:PR', 'score_sd': 'SD:SD',
        'score_p10': 'PC:P1', 'score_p25': 'PC:P2', 'score_p50': 'PC:P5', 'score_p75': 'PC:P7', 'score_p90': 'PC:P9'}
SUBJ = {'math': ('MAT', 'MRPCM'), 'math_number': ('MAT', 'MRPS1'), 'math_measurement': ('MAT', 'MRPS2'), 'math_geometry': ('MAT', 'MRPS3'), 'math_data': ('MAT', 'MRPS4'), 'math_algebra': ('MAT', 'MRPS5'),
        'reading': ('RED', 'RRPCM'), 'reading_literary': ('RED', 'RRPS1'), 'reading_info': ('RED', 'RRPS2'), 'reading_task': ('RED', 'RRPS3'), 'reading_use_info': ('RED', 'RRPS4'),
        'science': ('SCI', 'SRPCM'), 'science_physical': ('SCI', 'SRPS1'), 'science_earth': ('SCI', 'SRPS2'), 'science_life': ('SCI', 'SRPS3'), 'science2009': ('SCI', 'SRPUV'),
        'writing': ('WRI', 'WRIRP'), 'reading_vocab': ('RED', 'VOCRP')}
SUBJ['reading_vocab'] = ('VOC', 'VOCRP')
RACE_CODE = {'SDRACE': {'White': 1, 'Black': 2, 'Hispanic': 3, 'Asian and Pacific Islander': 4, 'American Indian/Alaska Native': 5, 'Two or more races': 6},
             'SRACE10': {'White': 1, 'Black': 2, 'Hispanic': 3, 'Asian': 4, 'American Indian/Alaska Native': 5, 'Native Hawaiian or Other Pacific Islander': 6, 'Two or more races': 7},
             'TOTAL': {'All students': 1}}

def parse_id(i):
    m = re.match(r'^nea_edu_naep_([a-z0-9_]+?)_g(4|8|12)_(score_p\d+|score_sd|score|share_students|pct_[a-z_]+?)(_race10|_by_[a-z_]+)?$', i)
    assert m, i
    return m.group(1), int(m.group(2)), m.group(3), m.group(4) or ''

def load(path):
    with open(path, encoding='utf8') as f: return json.load(f)

files = [f for f in os.listdir(PUB) if f.startswith('geo_indicators_education_naep_')] + ['education_entities/' + f for f in os.listdir(os.path.join(PUB, 'education_entities')) if f.startswith('naep_')]
rows = []
for f in files:
    for r in load(os.path.join(PUB, f)): r['_file'] = f; rows.append(r)
print('staged rows', len(rows), 'files', len(files))

rnd = random.Random(20261224)
rows = [r for r in rows if not re.search(r'_(response_rate|excl_swd|excl_ell)$', r['indicator_id'])]
vals = [r for r in rows if not r['suppressed']]
sups = [r for r in rows if r['suppressed']]
sample = rnd.sample(vals, min(N, len(vals))) + rnd.sample(sups, min(max(N // 8, 30), len(sups)))

def query(r):
    subj, grade, stat, suffix = parse_id(r['indicator_id'])
    code, scale = SUBJ[subj]
    ys = f"{r['year']}R2" if r.get('sample') == 'R2' else str(r['year'])
    if r.get('student_group_variable'):
        var = r['student_group_variable']; cat = r['student_group_code']
        if '+' in str(cat): var = r['student_group_variable']
    else:
        var = r['race_basis_variable']; lab = r['raceth_label']; cat = RACE_CODE[var][lab]
    params = dict(type='data', subject=code, grade=grade, subscale=scale, variable=var, categoryindex=cat, jurisdiction=r['geography_id'] if r['geography_id'] == 'NP' else 'NE',
                  stattype=STAT[stat], Year=ys, ShowDetails='true')
    return params

lock = threading.Lock(); last = [0.0]
def fetch(params):
    url = 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx?' + '&'.join(f'{k}={urllib.parse.quote(str(v), safe=":,+")}'.replace('+', '%2B') if k == 'variable' else f'{k}={urllib.parse.quote(str(v), safe=":,")}' for k, v in params.items())
    key = hashlib.sha1(url.encode()).hexdigest()[:20]
    fp = os.path.join(CACHE, key + '.json')
    if os.path.exists(fp):
        return json.load(open(fp, encoding='utf8'))['body']
    for attempt in range(5):
        with lock:
            w = max(0, last[0] + 0.7 - time.time()); time.sleep(w); last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'nebraska-equity-atlas-verify/1.0'})
            body = json.loads(urllib.request.urlopen(req, timeout=120).read().decode('utf8', 'replace'))
            tmp = fp + '.tmp%d' % threading.get_ident(); json.dump({'url': url, 'body': body}, open(tmp, 'w', encoding='utf8')); os.replace(tmp, fp)
            return body
        except Exception as e:
            time.sleep(2 ** attempt)
    return {'error': 'failed'}

def check(r):
    p = query(r); body = fetch(p)
    res = body.get('result') if isinstance(body, dict) else None
    out = {'id': r['indicator_id'], 'year': r['year'], 'race': r['race_group'], 'group': r.get('student_group'), 'geo': r['geography_id'], 'staged': r['value'], 'staged_se': r.get('se')}
    if not isinstance(res, list) or not res:
        out['status'] = 'no_result'; return out
    x = res[0]
    disp = x.get('isStatDisplayable') == 1 and x.get('value') != 999 and not (x.get('errorFlag', 0) & 1)
    src = round(x['value'], 4) if disp else None
    out['source'] = src
    out['source_se'] = round(x['stdError'], 4) if disp and x.get('stdError', -1) >= 0 else None
    if src is None and r['value'] is None: out['status'] = 'agree_suppressed'
    elif src is None or r['value'] is None: out['status'] = 'DISAGREE_null'
    elif abs(src - r['value']) <= 1e-4 and (out['source_se'] is None and r.get('se') is None or (out['source_se'] is not None and r.get('se') is not None and abs(out['source_se'] - r['se']) <= 1e-4)): out['status'] = 'agree'
    else: out['status'] = 'DISAGREE'
    return out

t0 = time.time()
with ThreadPoolExecutor(2) as ex: results = list(ex.map(check, sample))
agree = sum(1 for r in results if r['status'].startswith('agree'))
summary = {'sample': len(results), 'agree': agree, 'rate': agree / len(results), 'by_status': {}, 'seconds': round(time.time() - t0)}
for r in results: summary['by_status'][r['status']] = summary['by_status'].get(r['status'], 0) + 1
json.dump({'summary': summary, 'results': results}, open(OUTJ, 'w'), indent=1)
print(json.dumps(summary)); print([r for r in results if not r['status'].startswith('agree')][:20])
