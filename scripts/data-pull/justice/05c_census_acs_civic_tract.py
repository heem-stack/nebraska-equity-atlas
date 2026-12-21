"""ACS 5-year civic indicators by race for every Nebraska census TRACT, vintages 2020-2024 (2020 tract boundaries = geo_crosswalk.json's 553 tracts).
2015-2019 vintages use 2010 tract boundaries (19 of 532 ids are not in the site crosswalk) -> deliberately not emitted (would mix boundaries under one id).
Output (cache): acs_civic_tract.json"""
import sys, importlib.util, concurrent.futures as cf
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
spec = importlib.util.spec_from_file_location('acs05', __import__('os').path.join(__import__('os').path.dirname(__file__), '05_census_acs_civic.py'))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
import os
VIN = [int(v) for v in os.environ.get('TRACT_VINTAGES', '2020,2021,2022,2023,2024').split(',')]
OUTNAME = os.environ.get('TRACT_OUT', 'acs_civic_tract.json')
jobs = [(v, t, 'tract') for v in VIN for t in ('B05003', 'C21001', 'B16005')]
rows = []; errs = []
with cf.ThreadPoolExecutor(max_workers=3) as ex:
    futs = {ex.submit(m.job, j): j for j in jobs}
    for f in cf.as_completed(futs):
        j = futs[f]
        try: r = f.result(); rows += r; print('ok', j, len(r), flush=True)
        except Exception as e: errs.append((j, str(e)[:160])); print('ERR', j, str(e)[:160], flush=True)
for v in VIN:
    try: rows += m.c16002(v, 'tract')
    except Exception as e: errs.append((('C16002', v), str(e)[:160])); print('ERR C16002', v, str(e)[:120])
(CACHE / OUTNAME).write_text(json.dumps({'pulled_at': now_iso(), 'rows': rows, 'errors': errs}), encoding='utf8')
print('rows', len(rows), 'errors', len(errs))
