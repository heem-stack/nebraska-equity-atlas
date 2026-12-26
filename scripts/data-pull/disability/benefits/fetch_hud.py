"""Fetch HUD "Picture of Subsidized Households" annual extracts (public .xlsx on huduser.gov) and keep only the Nebraska rows.

Source page : https://www.huduser.gov/portal/datasets/assthsg.html  (robots.txt allows /portal/datasets/pictures/files/)
Files       : https://www.huduser.gov/portal/datasets/pictures/files/{STATE|COUNTY|PLACE|TRACT_MO_WY}_{year}[_2020census|_2010geography].xlsx
Dictionary  : https://www.huduser.gov/portal/datasets/pictures/dictionary_2025.pdf  (missing codes: -1 missing, -4 suppressed <11 reported families, -5 non-reporting <50%)

Usage:  python fetch_hud.py [--levels state,county,place,tract] [--years 2009-2025] [--procs 3]
Raw .xlsx files are cached by dd_common.get_bytes (git-ignored, key-free URL); the Nebraska extract per file is written to
<CACHE>/hud_ne/<file>.json so build_benefits.py never has to re-read the large workbooks.
"""
import argparse, concurrent.futures as cf, json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as d  # noqa: E402
import xlsx_stream as xs  # noqa: E402

BASE = 'https://www.huduser.gov/portal/datasets/pictures/files/'
NE_DIR = os.path.join(d.CACHE, 'hud_ne')
KEEP = ['Quarter', 'gsl', 'states', 'entities', 'sumlevel', 'program_label', 'program', 'sub_program', 'NAME', 'name', 'code', 'total_units',
        'total_occupied', 'pct_occupied', 'number_reported', 'pct_reported', 'people_total', 'pct_disabled_head', 'pct_disabled_lt62',
        'pct_disabled_ge62', 'pct_disabled_mbr', 'pct_disabled_all', 'pct_black_nonhsp', 'pct_white_nothsp', 'pct_hispanic', 'pct_minority']


def file_name(level, year):
    """HUD file naming (verified against the links on the Picture of Subsidized Households page, 2026-12-23)."""
    stem = {'state': 'STATE', 'county': 'COUNTY', 'place': 'PLACE', 'tract': 'TRACT_MO_WY'}[level]
    if year >= 2023:
        suf = f'{year}_2020census'
    elif year == 2022:
        suf = '2022_2020census'          # a second 2022 file on 2010 geography exists; the 2020-geography file is used (ids match the atlas)
    elif year == 2012:
        suf = '2012_2010geography'       # the plain 2012 file is the older (2000-census) geography
    else:
        suf = str(year)
    return f'{stem}_{suf}.xlsx'


def geog_vintage(year):
    return '2020' if year >= 2022 else ('2010' if year >= 2012 else '2000')


def one(level, year):
    fn = file_name(level, year)
    out = os.path.join(NE_DIR, fn.replace('.xlsx', '.json'))
    if os.path.exists(out):
        return fn, 'cached', None
    t0 = time.time()
    try:
        raw = d.get_bytes(BASE + fn, cache_name='hud/' + fn, timeout=600)
    except Exception as e:  # recorded, never bypassed
        return fn, 'ERROR', str(e)
    rows = []
    hdr = None
    for r in xs.iter_rows(os.path.join(d.CACHE, 'raw', 'hud', fn), prefilter=('code', '31')):
        rows.append({k: r.get(k) for k in KEEP + ['state', 'State'] if k in r})
    os.makedirs(NE_DIR, exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump({'file': fn, 'url': BASE + fn, 'bytes': len(raw), 'rows': rows}, f)
    return fn, f'{len(rows)} NE rows', round(time.time() - t0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--levels', default='state,county,place,tract')
    ap.add_argument('--years', default='2009-2025')
    ap.add_argument('--procs', type=int, default=3)
    a = ap.parse_args()
    y0, y1 = [int(x) for x in a.years.split('-')]
    jobs = [(l, y) for l in a.levels.split(',') for y in range(y0, y1 + 1)]
    with cf.ProcessPoolExecutor(a.procs) as ex:
        futs = {ex.submit(one, l, y): (l, y) for l, y in jobs}
        for f in cf.as_completed(futs):
            print(futs[f], f.result(), flush=True)


if __name__ == '__main__':
    main()
