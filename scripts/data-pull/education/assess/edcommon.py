"""Shared helpers for the topic-education `assess` family (python -I safe: load with importlib from the script directory)."""
import json, hashlib, os, re

ROOT = r'C:\Users\meeha\Desktop\State of Black Nebraska\nebraska-equity-atlas'
DATA = os.path.join(ROOT, 'public', 'data')
EDF_CACHE = r'C:\Users\meeha\gate-scratch\source-cache\edfacts'
NDE_CACHE = r'C:\Users\meeha\gate-scratch\source-cache\nde'
CCD_CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'ccd')   # read-only (written by ccd_enrollment.mjs)
SCRATCH = r'C:\Users\meeha\gate-scratch\stat-verify\topic-education\assess'
URBAN = 'https://educationdata.urban.org/api/v1'

def sha1(s): return hashlib.sha1(s.encode()).hexdigest()

def urban_json(route, cache=EDF_CACHE, suffix='.cache.json', query='?fips=31'):
    """Raw Urban Institute response (list of result dicts) from the shared cache written by lib.mjs (key = sha1(url))."""
    url = f'{URBAN}/{route}{query}'
    f = os.path.join(cache, sha1(url) + suffix)
    if not os.path.exists(f): return None
    c = json.load(open(f, encoding='utf-8'))
    if c['status'] != 200: return None
    return json.loads(c['text'])['results']

def ccd_directory(year):
    """CCD school directory for a year from the topic-education ccd cache (written by ccd_enrollment.mjs) or the assess cache."""
    base = f'{URBAN}/schools/ccd/directory/{year}/?fips=31'
    for q in ('&per_page=10000', '&per_page=1500'):
        f = os.path.join(CCD_CACHE, sha1(base + q) + '.json')
        if os.path.exists(f):
            j = json.load(open(f, encoding='utf-8')); out = j['results']; nxt = j.get('next'); guard = 0
            while nxt and guard < 40:
                g = os.path.join(CCD_CACHE, sha1(nxt) + '.json')
                if not os.path.exists(g): break
                j = json.load(open(g, encoding='utf-8')); out += j['results']; nxt = j.get('next'); guard += 1
            return out
    r = urban_json(f'schools/ccd/directory/{year}/', query='?fips=31')
    return r

RACE = {1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial', 99: 'all'}
RACE_LABEL = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic/Latino', 'asian': 'Asian', 'aian': 'American Indian/Alaska Native',
              'nhpi': 'Native Hawaiian/Pacific Islander', 'multiracial': 'Multiracial'}   # same labels as the existing CRDC staged files
SUPPRESSION = {-1: 'missing_or_not_reported', -2: 'not_applicable', -3: 'suppressed_by_source'}

# ---------------------------------------------------------------------------------------------------------------------------------------------------
# geography helpers (same matching rules as scripts/data-pull/education/ccd_enrollment.mjs: school LOCATION county code, city name -> place bridge,
# location ZIP -> current NE ZCTA). Values describe students/schools LOCATED in the unit, not residents.
def _load(p): return json.load(open(p, encoding='utf-8-sig'))
_BRIDGE = _load(os.path.join(DATA, 'geo_place_bridge.json'))
PLACE_BY_NAME = {b['name'].strip().lower(): b for b in _BRIDGE}
ZCTA_SET = {z['zip'] for z in _load(os.path.join(DATA, 'geo_zip_crosswalk.json'))['zips'] if z['status'] == 'zcta_current'}
COUNTY_NAME = {r['geography_id']: re.sub(r', NE$', ', Nebraska', r['name']) for r in _load(os.path.join(DATA, 'geo_crosswalk.json')) if r['geography_type'] == 'county'}
_LOC = _load(os.path.join(DATA, 'geo_rural_school_locale.json'))['schools']
LOCALE = {s['ncessch']: s for s in _LOC}

def school_geo(d, year):
    """geo attributes of one directory row: county, place (bridge row or None), zcta (or None)."""
    cc = str(d.get('county_code') or '')
    county = cc if cc.startswith('31') and len(cc) == 5 else None
    pb = PLACE_BY_NAME.get(str(d.get('city_location') or '').strip().lower())
    z = str(d.get('zip_location') or '')[:5]
    loc = LOCALE.get(d['ncessch'], {}).get('locale_by_year', {}).get(str(year))
    return {'county': county, 'place': pb, 'zcta': z if z in ZCTA_SET else None, 'city': d.get('city_location'), 'zip': str(d.get('zip_location') or '')[:5], 'locale': loc}

def geo_targets(g):
    """(level, id, name, extra) tuples a school contributes to, state always."""
    t = [('state', '31', 'Nebraska', {})]
    if g['county']: t.append(('county', g['county'], COUNTY_NAME.get(g['county'], g['county']), {}))
    if g['place']: t.append(('place', g['place']['city_id'], g['place']['name'], {'place_fips': g['place']['place_fips']}))
    if g['zcta']: t.append(('zcta', g['zcta'], None, {}))
    return t

def urban_pages(first_url):
    """Follow `next` links through the ccd cache (keys sha1(url))."""
    out = []; url = first_url; guard = 0
    while url and guard < 60:
        f = os.path.join(CCD_CACHE, sha1(url) + '.json')
        if not os.path.exists(f):
            f2 = os.path.join(EDF_CACHE, sha1(url) + '.cache.json')
            if os.path.exists(f2):
                c = json.load(open(f2, encoding='utf-8')); j = json.loads(c['text'])
            else: return out or None
        else: j = json.load(open(f, encoding='utf-8'))
        out += j['results']; url = j.get('next'); guard += 1
    return out

def ccd_enrollment(year):
    base = f'{URBAN}/schools/ccd/enrollment/{year}/grade-99/race/?fips=31'
    for q in ('&per_page=10000', '&per_page=1500'):
        r = urban_pages(base + q)
        if r: return r
    return None

# ---------------------------------------------------------------------------------------------------------------------------------------------------
# range pooling for EDFacts proficiency / graduation percentages (source publishes ranges, not points)
def pool_ranges(items):
    """items: iterable of (n, low, high) per school/district. Returns dict with rigorous bounds of the pooled percentage.
    n must be an int >= 0; low/high are the published whole-percent bounds, or negative/None when the source withheld the range (n still counts as tested).
    Bounds over ALL students with a known n: suppressed-range students contribute 0 to the lower bound and 100 to the upper bound.
    Never averages percentages: bounds are sum(n*bound)/sum(n)."""
    n_pub = n_sup = 0; lo = hi = 0.0; k_pub = k_sup = k_na = 0
    for n, low, high in items:
        if n is None or n < 0: k_na += 1; continue
        if low is not None and high is not None and low >= 0 and high >= 0:
            n_pub += n; lo += n * low; hi += n * high; k_pub += 1
        elif low == -3 or high == -3:
            n_sup += n; k_sup += 1
        else:
            # -2 not applicable / -1 missing / null: no usable range; students (n>0) are still tested, treat as withheld
            if n: n_sup += n; k_sup += 1
            else: k_na += 1
    N = n_pub + n_sup
    if N <= 0: return {'N': 0, 'n_pub': n_pub, 'n_sup': n_sup, 'low': None, 'high': None, 'k_pub': k_pub, 'k_sup': k_sup, 'k_na': k_na}
    return {'N': N, 'n_pub': n_pub, 'n_sup': n_sup, 'low': lo / N, 'high': (hi + 100.0 * n_sup) / N, 'k_pub': k_pub, 'k_sup': k_sup, 'k_na': k_na}

# ---------------------------------------------------------------------------------------------------------------------------------------------------
class Writer:
    """Collects rows, writes JSON arrays split to <= max_bytes per file (atomic write: temp then rename)."""
    def __init__(self, prefix, outdir, max_bytes=22_000_000, split_key=None):
        self.prefix, self.outdir, self.max_bytes, self.rows = prefix, outdir, max_bytes, []
        self.files = []
    def add(self, r): self.rows.append(r)
    def flush(self, suffix=''):
        """write self.rows to one or more files; returns list of (name, rows, bytes)."""
        res = []; chunk = []; size = 2; part = 1; parts = []
        for r in self.rows:
            s = json.dumps(r, separators=(',', ':'), ensure_ascii=False)
            if size + len(s) + 1 > self.max_bytes and chunk: parts.append(chunk); chunk = []; size = 2
            chunk.append(s); size += len(s) + 1
        if chunk: parts.append(chunk)
        for i, p in enumerate(parts, 1):
            name = f'{self.prefix}{suffix}' + (f'_p{i}' if len(parts) > 1 else '') + '.json'
            path = os.path.join(self.outdir, name); tmp = path + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f: f.write('[' + ','.join(p) + ']')
            os.replace(tmp, path); res.append((name, len(p), os.path.getsize(path)))
        self.files += res; self.rows = []
        return res
