"""Shared helpers for the disability-benefits staging scripts (SSA SSI / OASDI, CMS Medicare, HUD assisted housing)."""
import datetime, json, math, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as d  # noqa: E402
import xlsx_stream as xs  # noqa: E402

c = d.c
OUT = d.OUT
ROOT = d.ROOT
CACHE = d.CACHE
SCRATCH = r'C:\Users\meeha\gate-scratch\stat-verify\topic-disability-dd\benefits'
SUBTOPIC = 'disability_benefits'
DOMAIN = 'health'

# ACS B01001 sex-by-age cells (verified against the Census variables list: 003-006 male under 18, 007-019 male 18-64, 020-025 male 65+, +24 for female)
MALE = {'u18': range(3, 7), 'a18_64': range(7, 20), 'a65': range(20, 26)}
FEMALE = {k: range(v.start + 24, v.stop + 24) for k, v in MALE.items()}
BANDS = ('total', 'u18', 'a18_64', 'a65', 'u65')


def acs_vars():
    v = ['B01001_001']
    for g in (MALE, FEMALE):
        for rg in g.values():
            v += [f'B01001_{i:03d}' for i in rg]
    return v


def _agg(rec, cells):
    est, m2, have_m = 0.0, 0.0, False
    for cell in cells:
        e = c.num(rec.get(cell + 'E'))
        if e is None:
            return None
        est += e
        m = c.num(rec.get(cell + 'M'))
        if m is not None:
            m2 += m * m
            have_m = True
    return {'est': int(est), 'moe': round(math.sqrt(m2), 1) if have_m else None}


def acs_pop(year, geo):
    """ACS 5-year population by age band for state/county of Nebraska: {geoid: {band: {'est','moe'}}}. Cached (key-free) as JSON."""
    path = os.path.join(CACHE, 'acs_pop', f'{geo}_{year}.json')
    if os.path.exists(path):
        return json.load(open(path))
    cells = acs_vars()
    names = [x + 'E' for x in cells] + [x + 'M' for x in cells]
    raw = c.acs(year, names, geo)
    out = {}
    for gid, rec in raw.items():
        cell_sets = {'total': ['B01001_001']}
        for band in ('u18', 'a18_64', 'a65'):
            cell_sets[band] = [f'B01001_{i:03d}' for g in (MALE, FEMALE) for i in g[band]]
        cell_sets['u65'] = cell_sets['u18'] + cell_sets['a18_64']
        out[gid] = {b: _agg(rec, cs) for b, cs in cell_sets.items()}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(out, open(path, 'w'))
    return out


def registry_labels():
    reg = json.load(open(os.path.join(OUT, 'indicator_registry.json'), encoding='utf-8-sig'))['indicators']
    by_label = {}
    for i, v in reg.items():
        by_label.setdefault(str(v.get('label', '')).strip().lower(), set()).add(i)
    return by_label, set(reg)


def county_index():
    """normalised county name -> (fips, display name), and fips -> display name."""
    cn = d.county_names()
    by_name, by_fips = {}, {}
    for fips, x in cn.items():
        disp = re.sub(r',\s*NE$', '', x['name'])
        by_fips[fips] = disp
        by_name[norm_county(disp)] = fips
    return by_name, by_fips


def norm_county(s):
    s = str(s).lower().strip()
    s = re.sub(r'\s+county$', '', s)
    return re.sub(r'[^a-z0-9]', '', s)


def zcta_set():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return {x['geography_id'] for x in cw if x['geography_type'] == 'zcta'}, {x['geography_id'] for x in cw if x['geography_type'] == 'tract'}


def rate_row_fields(num, den_est, den_moe, per):
    """value, moe for a rate num/den*per where num is an exact count and den an ACS estimate with MOE."""
    if num is None or den_est is None or den_est <= 0:
        return None, None
    val = num / den_est * per
    moe = (per * num * den_moe / (den_est ** 2)) if den_moe is not None else None
    return val, moe


def r4(x):
    return None if x is None else round(x, 4)


def excel_date(n):
    return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(n))).isoformat()
