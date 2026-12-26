"""HUD TRACT_MO_WY 2009-2011 (2000-census tract boundaries): shared-cache download, one file at a time, Nebraska rows only -> hud_ne/<file>.json"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import shared_cache as sc  # noqa: E402
import xlsx_stream as xs  # noqa: E402
import fetch_hud as fh  # noqa: E402
import collections

for y in (2011, 2010, 2009):
    fn = f'TRACT_MO_WY_{y}.xlsx'
    out = os.path.join(fh.NE_DIR, fn.replace('.xlsx', '.json'))
    if os.path.exists(out):
        continue
    sc.shared_get('huduser-picture-of-subsidized-households', y, fn, fh.BASE + fn)
    path = sc.path_for('huduser-picture-of-subsidized-households', y, fn)
    rows = [{k: r.get(k) for k in fh.KEEP + ['state', 'State', 'name'] if k in r} for r in xs.iter_rows(path, prefilter=('code', '31'))]
    json.dump({'file': fn, 'url': fh.BASE + fn, 'bytes': os.path.getsize(path), 'rows': rows}, open(out, 'w'))
    print(y, len(rows), collections.Counter(str(r.get('program')) for r in rows), flush=True)
