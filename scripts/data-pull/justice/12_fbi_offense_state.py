"""FBI CDE arrests by RACE x OFFENSE x YEAR, Nebraska state, 2010-2025 (api.data.gov key).
Numeric offense IDs were discovered by 10_fbi_offense_ids.py and mapped to names by matching 2022 race-sum totals to the
/arrest/state/NE/all 'Offense Name/Category/Breakdown' totals (11=murder, 12=negligent manslaughter, 20=rape(legacy), 30=robbery, 50=aggravated
assault, 55=simple assault, 60/90=burglary|motor vehicle theft (disambiguated in the builder), 70=larceny, 101/141-143=human trafficking, 110=arson,
150=drug unspecified, 152-155=drug sale/manufacture, 157/158/159/160=drug possession, 180=forgery, 190=fraud, 200=embezzlement, 210=stolen property,
220=vandalism, 230=weapons, 240=non-forcible sex, 250=family offenses, 260=DUI, 270=liquor, 290=disorderly, 300=vagrancy, 310=all other).
Output (cache): fbi_offense_state.json  {id: {year: Arrestee Race dict}}"""
import sys, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
dk = key('DATA_GOV_API_KEY'); B = 'https://api.usa.gov/crime/fbi/cde'
IDS = [11, 12, 20, 30, 50, 55, 60, 70, 90, 110, 150, 152, 153, 154, 155, 157, 158, 159, 160, 180, 190, 200, 210, 220, 230, 240, 250, 260, 270, 290, 300, 310, 101, 141, 142, 143]
YEARS = range(2010, 2026)
def one(job):
    i, y = job
    try:
        d = get(B + f'/arrest/state/NE/{i}', params={'type': 'totals', 'from': f'01-{y}', 'to': f'12-{y}'}, secret_param=('API_KEY', dk), timeout=180, retries=4)
        return i, y, d.get('Arrestee Race'), None
    except Exception as e:
        return i, y, None, str(e)[:100]
out = {}; errs = []
with cf.ThreadPoolExecutor(max_workers=4) as ex:
    for n, (i, y, r, e) in enumerate(ex.map(one, [(i, y) for i in IDS for y in YEARS])):
        if e: errs.append((i, y, e))
        else: out.setdefault(str(i), {})[str(y)] = r
        if n % 40 == 0: print(n, 'errs', len(errs), flush=True)
(CACHE / 'fbi_offense_state.json').write_text(json.dumps({'pulled_at': now_iso(), 'data': out, 'errors': errs}), encoding='utf8')
print('done', len(out), 'ids; errors', len(errs), errs[:5])
