"""Shared helpers for the topic-workforce-jobs LEHD pulls (QWI, LODES, J2J, PSEO).

Rules (stat-accuracy-charter.md): CENSUS_API_KEY is read in-process from the environment or .env.local; it is never printed, logged,
cached, written to output or placed in a cache file name (cache key = URL minus `key`). <= 2 requests per second from this session.
Raw key-free responses are cached under scripts/data-pull/.cache/workforce_jobs/lehd (git-ignored cache) and mirrored per-run logs under
C:\\Users\\meeha\\gate-scratch\\stat-verify\\topic-workforce-jobs\\. Only build_*.py write public/data/geo_indicators_workforce_lehd_*.json.
"""
import datetime, gzip, hashlib, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
MANIFEST_DIR = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'workforce_jobs', 'lehd')
SCRATCH = os.environ.get('WFJ_SCRATCH', r'C:\Users\meeha\gate-scratch\stat-verify\topic-workforce-jobs')
os.makedirs(CACHE, exist_ok=True)
os.makedirs(SCRATCH, exist_ok=True)
MIN_INTERVAL = 0.5          # 2 requests per second at most
UA = 'research-client (nebraska-equity-atlas workforce-jobs LEHD pull)'
_last = [0.0]


def _env():
    env = dict(os.environ)
    p = os.path.join(ROOT, '.env.local')
    if os.path.exists(p):
        for line in open(p, encoding='utf-8'):
            m = re.match(r'\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$', line)
            if m and m.group(1) not in env:
                env[m.group(1)] = m.group(2).strip().strip('"\'')
    return env


ENV = _env()


def key(name):
    v = ENV.get(name)
    if not v:
        sys.exit(f'STOP: {name} is not set in the environment or .env.local')
    return v


def redact(s):
    k = ENV.get('CENSUS_API_KEY', '')
    s = s.replace(k, '<KEY>') if k else s
    return re.sub(r'([?&](?:api_)?key=)[^&\s]+', r'\1<KEY>', s)


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _wait():
    w = MIN_INTERVAL - (time.time() - _last[0])
    if w > 0:
        time.sleep(w)
    _last[0] = time.time()


def _log(entry):
    entry['t'] = now()
    try:
        with open(os.path.join(SCRATCH, 'pull_log.jsonl'), 'a', encoding='utf-8') as fh:
            fh.write(json.dumps(entry) + '\n')
    except OSError:
        pass


def census_json(url, params, tag='qwi', retries=5):
    """GET api.census.gov url with params (+key). Returns parsed array-of-arrays, or None when the API says no data (204/400/404).
    Cached by URL minus key; a no-data answer is cached as JSON null so reruns cost nothing."""
    ident = url + '?' + urllib.parse.urlencode(sorted(params.items()))
    cf = os.path.join(CACHE, f'{tag}_{hashlib.sha1(ident.encode()).hexdigest()[:20]}.json')
    if os.path.exists(cf):
        return json.load(open(cf, encoding='utf-8'))
    full = url + '?' + urllib.parse.urlencode({**params, 'key': key('CENSUS_API_KEY')}, safe=':*,/ ')
    last = None
    for a in range(retries):
        _wait()
        try:
            req = urllib.request.Request(full, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                body = r.read().decode('utf-8')
            data = json.loads(body) if body.strip() else None
            json.dump(data, open(cf, 'w', encoding='utf-8'))
            _log({'url': redact(ident), 'status': 200, 'rows': (len(data) - 1) if data else 0})
            return data
        except urllib.error.HTTPError as e:
            last = f'HTTP {e.code}'
            if e.code in (204, 400, 404):
                json.dump(None, open(cf, 'w', encoding='utf-8'))
                _log({'url': redact(ident), 'status': e.code, 'rows': 0})
                return None
            time.sleep(min(60, 2 ** a))
        except Exception as e:  # noqa
            last = redact(str(e))
            time.sleep(min(60, 2 ** a))
    raise RuntimeError(f'fetch failed ({last}): {redact(ident)}')


SHARED = r'C:\Users\meeha\gate-scratch\source-cache'   # machine-efficiency protocol rule 3: shared raw-download cache, <source>/<year>/<file>


def shared_path(source, year, name):
    return os.path.join(SHARED, source, str(year), name)


def public_file(url, name, retries=4, shared=None):
    """Download a public (keyless) file once; cached on disk. shared=(source, year) uses/updates the shared source-cache (checked first,
    written to a temp name then renamed). Returns the local path (None on 403/404; never retried with another User-Agent)."""
    p = shared_path(shared[0], shared[1], name) if shared else os.path.join(CACHE, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if os.path.exists(p) and os.path.getsize(p) > 0:
        return p
    last = None
    for a in range(retries):
        _wait()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                data = r.read()
            open(p + '.part', 'wb').write(data)
            os.replace(p + '.part', p)
            _log({'url': url, 'status': 200, 'bytes': len(data)})
            return p
        except urllib.error.HTTPError as e:
            last = f'HTTP {e.code}'
            if e.code in (403, 404):
                _log({'url': url, 'status': e.code})
                return None
            time.sleep(min(60, 2 ** a))
        except Exception as e:  # noqa
            last = str(e)
            time.sleep(min(60, 2 ** a))
    raise RuntimeError(f'download failed ({last}): {url}')


def rows_of(data):
    if not data:
        return []
    h = data[0]
    return [dict(zip(h, r)) for r in data[1:]]


def num(x):
    if x is None or x == '':
        return None
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return None if v <= -222222222 else v


def write_json(path, obj):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(obj, fh, separators=(',', ':'), ensure_ascii=False)
    os.replace(tmp, path)


def gz_kb(rows):
    return round(len(gzip.compress(json.dumps(rows, separators=(',', ':')).encode('utf-8'), 6)) / 1024, 1)


LABEL = {'white': 'White', 'black': 'Black', 'aian': 'Native American', 'asian': 'Asian American', 'nhpi': 'Pacific Islander',
         'multiracial': 'Mixed/other', 'hispanic': 'Latino', 'other': 'Other', 'all': 'All'}   # same labels as the existing workforce files


def place_bridge():
    p = os.path.join(OUT, 'geo_place_bridge.json')
    return {b['place_fips']: b for b in json.load(open(p, encoding='utf-8-sig'))}


def county_names():
    """31xxx -> 'Adams County, Nebraska' using the ACS 5-year NAME field (cached)."""
    d = census_json('https://api.census.gov/data/2023/acs/acs5', {'get': 'NAME', 'for': 'county:*', 'in': 'state:31'}, 'names')
    return {'31' + r['county']: r['NAME'] for r in rows_of(d)}
