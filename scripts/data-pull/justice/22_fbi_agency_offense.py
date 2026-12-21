"""FBI CDE arrests by RACE x OFFENSE for each Nebraska agency (single-county agencies with non-zero arrests), two 5-year windows -> cache fbi_agency_offense.json.
Keyless route https://cde.ucr.cjis.gov/LATEST/arrest/agency/{ORI}/{offenseId}?type=totals&from=MM-YYYY&to=MM-YYYY  (api.usa.gov gateway 503s).  Resumable: every response is cached by _jcommon.get."""
import sys, concurrent.futures as cf, time
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
IDS = [11, 12, 30, 50, 55, 60, 70, 90, 150, 152, 153, 154, 155, 157, 158, 159, 160, 220, 230, 260, 290]
fa = json.loads((CACHE / 'fbi_agency.json').read_text(encoding='utf8'))
meta = fa['agencies']; W = fa['windows']
jobs = []
for r in fa['results']:
    m = meta[r['ori']]
    if not m.get('fips') or not r.get('race') or sum(r['race'].values()) == 0: continue
    for i in IDS: jobs.append((r['ori'], r['window'], i))
print(len(jobs), 'calls', flush=True)
OUTP = CACHE / 'fbi_agency_offense.json'
res = {}; errs = []
def one(j):
    ori, w, i = j
    f, t = W[w]
    try:
        d = get(f'https://cde.ucr.cjis.gov/LATEST/arrest/agency/{ori}/{i}', params={'type': 'totals', 'from': f, 'to': t}, timeout=90, retries=4, min_gap=0.4)
        return j, d.get('Arrestee Race'), None
    except Exception as e: return j, None, str(e)[:80]
n = 0
with cf.ThreadPoolExecutor(max_workers=4) as ex:
    for j, race, e in ex.map(one, jobs):
        n += 1
        if e: errs.append((j, e))
        else: res.setdefault(j[0], {}).setdefault(j[1], {})[str(j[2])] = race
        if n % 500 == 0:
            OUTP.write_text(json.dumps({'pulled_at': now_iso(), 'data': res, 'errors': errs}), encoding='utf8'); print(n, 'errs', len(errs), flush=True)
OUTP.write_text(json.dumps({'pulled_at': now_iso(), 'data': res, 'errors': errs}), encoding='utf8')
print('done', n, 'errors', len(errs))
