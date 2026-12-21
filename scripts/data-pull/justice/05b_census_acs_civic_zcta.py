"""ACS 5-year civic indicators by race for every Nebraska ZCTA (587 in public/data/geo_crosswalk.json), vintages 2015-2024.
Same tables/definitions as 05_census_acs_civic.py (B05003, C21001, B16005 race iterations A-I + all-persons table; C16002 all households).
Calls use an explicit ZCTA list (no need to download the ~33k US ZCTAs).  Output (cache): acs_civic_zcta.json"""
import sys, importlib.util, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
spec = importlib.util.spec_from_file_location('acs05', __import__('os').path.join(__import__('os').path.dirname(__file__), '05_census_acs_civic.py'))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
xw = json.loads((OUT / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
Z = sorted({r['geography_id'] for r in xw if r['geography_type'] == 'zcta'})
m.ZCTA_LIST = ','.join(Z)
ZV = [v for v in m.VINTAGES if v >= 2011]          # the 2010 ACS 5-year API has no ZCTA geography (HTTP 400 'unknown/unsupported geography hierarchy' for every query shape)
jobs = [(v, t, 'zcta') for v in ZV for t in ('B05003', 'C21001', 'B16005')]
rows = []; errs = []
with cf.ThreadPoolExecutor(max_workers=3) as ex:
    futs = {ex.submit(m.job, j): j for j in jobs}
    for f in cf.as_completed(futs):
        j = futs[f]
        try: r = f.result(); rows += r; print('ok', j, len(r), flush=True)
        except Exception as e: errs.append((j, str(e)[:160])); print('ERR', j, str(e)[:160], flush=True)
for v in ZV:
    try: rows += m.c16002(v, 'zcta')
    except Exception as e: errs.append((('C16002', v), str(e)[:160])); print('ERR C16002', v, str(e)[:120])
(CACHE / 'acs_civic_zcta.json').write_text(json.dumps({'pulled_at': now_iso(), 'zctas_requested': len(Z), 'rows': rows, 'errors': errs}), encoding='utf8')
print('rows', len(rows), 'errors', len(errs))
