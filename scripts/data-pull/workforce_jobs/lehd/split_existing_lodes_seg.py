"""One-off re-chunking of the three LODES county segment files that were first written as single 38-40 MB files (limit 25 MB): splits each by year range
with the same naming the updated lodes_build.py now produces, then removes the oversized original. Content is byte-identical row for row."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
from lodes_build import year_chunks
for dim in ('age', 'earnings', 'industry_class'):
    src = os.path.join(C.OUT, f'geo_indicators_workforce_lehd_lodes_seg_{dim}_county_2010_2024.json')
    if not os.path.exists(src):
        continue
    rows = json.load(open(src, encoding='utf-8'))
    n0 = len(rows); n1 = 0
    for yy in year_chunks(rows):
        part = [r for r in rows if r['year'] in yy]
        n1 += len(part)
        C.write_json(os.path.join(C.OUT, f'geo_indicators_workforce_lehd_lodes_seg_{dim}_county_{yy[0]}_{yy[-1]}.json'), part)
        print('wrote', dim, yy[0], yy[-1], len(part))
    assert n0 == n1
    os.remove(src)
