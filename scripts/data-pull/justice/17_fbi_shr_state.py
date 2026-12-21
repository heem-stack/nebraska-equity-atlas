"""FBI CDE Supplementary Homicide Report (SHR) + NIBRS homicide, Nebraska state, 1991-2025: victims and (known) offenders by race, Hispanic ethnicity.
Keyless route https://cde.ucr.cjis.gov/LATEST/shr/state/NE?type=totals&from=01-YYYY&to=12-YYYY (the api.usa.gov gateway returns 503 for /shr).
Output (cache): fbi_shr_state.json {year: {victim:{race,ethnicity}, offender:{race,ethnicity}}}"""
import sys, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
U = 'https://cde.ucr.cjis.gov/LATEST/shr/state/NE'
def one(y):
    try:
        d = get(U, params={'type': 'totals', 'from': f'01-{y}', 'to': f'12-{y}'}, timeout=120, retries=5, min_gap=1.0)
        return y, {'victim': d['victim'], 'offender': d['offender']}, None
    except Exception as e: return y, None, str(e)[:100]
out = {}; errs = []
with cf.ThreadPoolExecutor(max_workers=2) as ex:
    for y, r, e in ex.map(one, range(1991, 2026)):
        if e: errs.append((y, e))
        else: out[str(y)] = {'victim_race': r['victim']['race'], 'victim_ethnicity': r['victim']['ethnicity'], 'offender_race': r['offender']['race'], 'offender_ethnicity': r['offender']['ethnicity']}
(CACHE / 'fbi_shr_state.json').write_text(json.dumps({'pulled_at': now_iso(), 'data': out, 'errors': errs}), encoding='utf8')
print(len(out), 'years; errors', errs)
for y in ('2000', '2010', '2019', '2020', '2021', '2022', '2023', '2024', '2025'):
    if y in out: print(y, sum(out[y]['victim_race'].values()), {k: v for k, v in out[y]['victim_race'].items() if v})
