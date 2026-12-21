"""Retry the offense x year calls that failed (503 upstream) in 12_fbi_offense_state.py; merges into the same cache file."""
import sys, json, time
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
dk = key('DATA_GOV_API_KEY'); B = 'https://api.usa.gov/crime/fbi/cde'
P = CACHE / 'fbi_offense_state.json'
d = json.loads(P.read_text(encoding='utf8'))
todo = [(e[0], e[1]) for e in d['errors']]
still = []
for i, y in todo:
    try:
        r = get(B + f'/arrest/state/NE/{i}', params={'type': 'totals', 'from': f'01-{y}', 'to': f'12-{y}'}, secret_param=('API_KEY', dk), timeout=180, retries=5, min_gap=1.5)
        d['data'].setdefault(str(i), {})[str(y)] = r.get('Arrestee Race')
        print('ok', i, y, flush=True)
    except Exception as e:
        still.append((i, y, str(e)[:100])); print('fail', i, y, str(e)[:80], flush=True)
    P.write_text(json.dumps({'pulled_at': now_iso(), 'data': d['data'], 'errors': still + [(a, b, 'pending') for a, b in todo if (a, b) not in [(x[0], x[1]) for x in still] and str(b) not in d['data'].get(str(a), {})]}), encoding='utf8')
print('remaining', len(still))
