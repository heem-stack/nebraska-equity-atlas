"""Shared helpers for the health / social-services / infrastructure Census pulls.

- Keys are read ONLY from the process environment or .env.local (CENSUS_API_KEY,
  DATA_GOV_API_KEY). They are never printed, logged, cached or written to output.
- Every HTTP response is cached under scripts/data-pull/.cache/ (git-ignored) keyed by a
  hash of the URL *without* the key, so reruns are idempotent and offline-capable.
- Requests are rate limited (>= MIN_INTERVAL s apart) and retried with backoff.
"""
import hashlib, json, os, re, sys, time, threading, urllib.parse, urllib.request, urllib.error, datetime

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'health_social_infra')
OUT = os.path.join(ROOT, 'public', 'data')
MANIFEST_DIR = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
MIN_INTERVAL = 0.12
_last = [0.0]
_lock = threading.Lock()
STATE = '31'


def _load_env():
    env = dict(os.environ)
    p = os.path.join(ROOT, '.env.local')
    if os.path.exists(p):
        for line in open(p, encoding='utf-8'):
            m = re.match(r'\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$', line)
            if m and m.group(1) not in env:
                env[m.group(1)] = m.group(2).strip().strip('"\'')
    return env


ENV = _load_env()


def key(name):
    v = ENV.get(name)
    if not v:
        sys.exit(f'STOP: {name} is not set in the environment or .env.local')
    return v


def pulled_at():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


PULL_LOG = os.path.join(ROOT, 'scripts', 'data-pull', 'reports', 'health_pull_log.jsonl')


def _log(pu, safe_q, status, data=None, note=None):
    """Append one observability record per request (endpoint, params minus secrets, status, rows). Never contains a key."""
    try:
        rec = {'ts': pulled_at(), 'endpoint': pu.scheme + '://' + pu.netloc + pu.path, 'params': dict(safe_q), 'status': status,
               'rows': (len(data) - (1 if data and isinstance(data[0], list) else 0)) if isinstance(data, list) else None}
        if note: rec['note'] = note
        os.makedirs(os.path.dirname(PULL_LOG), exist_ok=True)
        with _lock, open(PULL_LOG, 'a', encoding='utf-8') as f:
            f.write(json.dumps(rec) + '\n')
    except Exception:
        pass


def http_json(url, secret_params=('key', 'api_key'), retries=5):
    """GET url (which may include a secret query param); cache by URL minus the secret."""
    pu = urllib.parse.urlsplit(url)
    q = [(k, v) for k, v in urllib.parse.parse_qsl(pu.query, keep_blank_values=True)]
    safe_q = [(k, v) for k, v in q if k not in secret_params]
    ident = pu.scheme + '://' + pu.netloc + pu.path + '?' + urllib.parse.urlencode(sorted(safe_q))
    h = hashlib.sha1(ident.encode()).hexdigest()
    os.makedirs(CACHE, exist_ok=True)
    cp = os.path.join(CACHE, h + '.json')
    if os.path.exists(cp):
        with open(cp, encoding='utf-8') as f:
            d0 = json.load(f)
        _log(pu, safe_q, 'cache', d0)
        return d0
    delay = 1.0
    last_err = None
    for _ in range(retries):
        with _lock:  # global rate limit shared by all worker threads
            wait = MIN_INTERVAL - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                body = r.read().decode('utf-8')
            data = json.loads(body)
            with open(cp, 'w', encoding='utf-8') as f:
                json.dump(data, f)
            _log(pu, safe_q, 200, data)
            return data
        except urllib.error.HTTPError as e:
            msg = e.read().decode('utf-8', 'replace')[:200]
            _log(pu, safe_q, e.code)
            if e.code in (400, 404):  # permanent: bad variable / table not in vintage
                raise CensusError(e.code, re.sub(r'key=[0-9a-f]+', 'key=<KEY>', msg))
            last_err = f'HTTP {e.code}'
        except Exception as e:  # network / JSON
            last_err = type(e).__name__
        time.sleep(delay)
        delay *= 2
    raise CensusError(0, f'giving up after {retries} tries ({last_err}) for {ident}')


class CensusError(Exception):
    def __init__(self, code, msg):
        super().__init__(f'{code}: {msg}')
        self.code = code


BASE = 'https://api.census.gov/data'


def variables(year, group, dataset='acs/acs5'):
    """Return {var: label} for a table group (E/M/EA/MA variables included)."""
    d = http_json(f'{BASE}/{year}/{dataset}/groups/{group}.json')
    return {k: v.get('label', '') for k, v in d['variables'].items()}


def ne_zctas():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return sorted(x['geography_id'] for x in cw if x['geography_type'] == 'zcta')


def acs(year, vars_, geo, dataset='acs/acs5'):
    """Fetch variables (<=45 per call) for a geography; returns list of dict rows.

    geo: 'state' | 'county' | 'place' | 'zcta' | 'tract'
    Nebraska only (state FIPS 31). ZCTAs are filtered to Nebraska afterward by the caller.
    """
    ck = key('CENSUS_API_KEY')
    out = {}
    vs = list(vars_)
    for i in range(0, len(vs), 45):
        chunk = vs[i:i + 45]
        get = ','.join(['NAME'] + chunk)
        if geo == 'state':
            q = f'for=state:{STATE}'
        elif geo == 'county':
            q = f'for=county:*&in=state:{STATE}'
        elif geo == 'place':
            q = f'for=place:*&in=state:{STATE}'
        elif geo == 'tract':
            q = f'for=tract:*&in=state:{STATE}&in=county:*'
        elif geo == 'zcta':
            # <2020 ZCTAs nest in states (use in=state); >=2020 they do not, so pass the explicit list
            q = ('for=zip%20code%20tabulation%20area:*&in=state:' + STATE) if int(year) < 2020 else \
                'for=zip%20code%20tabulation%20area:' + ','.join(ne_zctas())
        else:
            raise ValueError(geo)
        url = f'{BASE}/{year}/{dataset}?get={get}&{q}&key={ck}'
        data = http_json(url)
        hdr = data[0]
        for row in data[1:]:
            rec = dict(zip(hdr, row))
            gid = geo_id(rec, geo)
            if gid is None:
                continue
            out.setdefault(gid, {'NAME': rec.get('NAME')}).update({k: rec[k] for k in chunk})
    return out


def geo_id(rec, geo):
    if geo == 'state':
        return rec['state']
    if geo == 'county':
        return rec['state'] + rec['county']
    if geo == 'place':
        return rec['state'] + rec['place']
    if geo == 'tract':
        return rec['state'] + rec['county'] + rec['tract']
    if geo == 'zcta':
        z = rec.get('zip code tabulation area')
        return z if z and z[:2] in ('68', '69') else None


def num(v):
    """Census value -> float, None for null/jam codes (-666666666 etc)."""
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f <= -999999 else f


def prop(num_e, num_m, den_e, den_m):
    """Proportion (as 0-100 percent) and MOE via Census approximate formulas.
    Uses the proportion formula when the radicand is >= 0, else the ratio formula."""
    if num_e is None or den_e is None or den_e <= 0:
        return None, None
    p = num_e / den_e
    moe = None
    if num_m is not None and den_m is not None:
        rad = num_m ** 2 - (p ** 2) * (den_m ** 2)
        if rad < 0:
            rad = num_m ** 2 + (p ** 2) * (den_m ** 2)
        moe = (rad ** 0.5) / den_e * 100
    return p * 100, moe


def sum_moe(ms):
    ms = [m for m in ms if m is not None]
    return (sum(m * m for m in ms) ** 0.5) if ms else None


def atomic_write_text(path, text):
    """Write text to a temp file in the SAME folder, fsync, then os.replace over the target: an interrupt can never leave a partial file."""
    tmp = path + f'.tmp{os.getpid()}'
    try:
        with open(tmp, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
            f.flush(); os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try: os.remove(tmp)
            except OSError: pass


def dump_json(path, obj, **kw):
    """Atomic json dump (manifests, reports)."""
    atomic_write_text(path, json.dumps(obj, **kw))


def write_json_status(name, rows):
    """Atomic write that leaves byte-identical files untouched. Returns (path, 'new'|'rewritten'|'unchanged')."""
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    text = json.dumps(rows, separators=(',', ':'), ensure_ascii=False)
    if os.path.exists(path):
        if os.environ.get('ALLOW_OVERWRITE_OWN') != '1':
            # additive-only rule: never clobber an existing file under public/data
            # (our own files are regenerated only with ALLOW_OVERWRITE_OWN=1, set by run_all.py for files it created)
            raise SystemExit(f'REFUSING to overwrite existing {name}')
        with open(path, 'rb') as f:
            if f.read() == text.encode('utf-8'):
                return path, 'unchanged'
        atomic_write_text(path, text)
        return path, 'rewritten'
    atomic_write_text(path, text)
    return path, 'new'


def write_json(name, rows):
    return write_json_status(name, rows)[0]


# (ACS table suffix, race_group slug, display label used site-wide, race definition)
RACE_ITER = [
    ('H', 'white', 'White', 'White alone, not Hispanic or Latino'),
    ('B', 'black', 'Black', 'Black or African American alone'),
    ('I', 'hispanic', 'Latino', 'Hispanic or Latino (any race)'),
    ('D', 'asian', 'Asian American', 'Asian alone'),
    ('C', 'aian', 'Native American', 'American Indian and Alaska Native alone'),
    ('E', 'nhpi', 'Pacific Islander', 'Native Hawaiian and Other Pacific Islander alone'),
    ('G', 'multiracial', 'Mixed/other', 'Two or more races'),
    ('F', 'other', 'Other', 'Some other race alone'),
]
ALL_RACE = ('all', 'All')


def geo_name(geo, name):
    """API NAME -> display name, matching the sibling sessions' convention (place: 'Abie', 'Archer CDP')."""
    if geo == 'place':
        n = name.replace(', Nebraska', '')
        return n if n.endswith(' CDP') else re.sub(r' (city|village|town|municipality)$', '', n)
    return name


def reliability(value, moe):
    """Census-style reliability tier from the coefficient of variation of the estimate."""
    if value is None or moe is None:
        return None
    if value <= 0:
        return 'low'
    cv = (moe / 1.645) / value * 100
    return 'high' if cv < 12 else ('medium' if cv <= 40 else 'low')
