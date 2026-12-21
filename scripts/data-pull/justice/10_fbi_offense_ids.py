"""Discover FBI CDE numeric arrest-offense IDs by matching 2022 race-sum totals to the 'Offense Name/Category/Breakdown' totals of /arrest/state/NE/all.
Output (cache): fbi_offense_ids_{lo}.json  {id: {race_sum, matches:[names]}}"""
import sys, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
dk = key('DATA_GOV_API_KEY'); B = 'https://api.usa.gov/crime/fbi/cde'
rng = {'type': 'totals', 'from': '01-2022', 'to': '12-2022'}
allr = get(B + '/arrest/state/NE/all', params=rng, secret_param=('API_KEY', dk), timeout=120)
names = {}
for sect in ('Offense Name', 'Offense Category', 'Offense Breakdown'):
    for k, v in (allr.get(sect) or {}).items(): names.setdefault(v, []).append(f'{sect}:{k}')
def one(i):
    try:
        d = get(B + f'/arrest/state/NE/{i}', params=rng, secret_param=('API_KEY', dk), timeout=120, retries=3)
        rs = sum((d.get('Arrestee Race') or {}).values())
        return i, {'race_sum': rs, 'matches': names.get(rs, []) if rs > 0 else []}
    except Exception as e:
        return i, {'err': str(e)[:60]}
out = {}
with cf.ThreadPoolExecutor(max_workers=4) as ex:
    for i, r in ex.map(one, range(int(sys.argv[1]) if len(sys.argv) > 1 else 1, int(sys.argv[2]) if len(sys.argv) > 2 else 91)):
        out[i] = r
        if r.get('race_sum'): print(i, r, flush=True)
lo = int(sys.argv[1]) if len(sys.argv) > 1 else 1
(CACHE / f'fbi_offense_ids_{lo}.json').write_text(json.dumps(out), encoding='utf8')
print('done', sum(1 for r in out.values() if r.get('race_sum')), 'nonzero')
