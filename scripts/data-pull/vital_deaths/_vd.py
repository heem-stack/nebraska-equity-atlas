"""Shared helpers for the vital-statistics / deaths pulls (topic-vital-deaths).

Rules (charter + coverage protocol):
- Keys are read ONLY from the environment or .env.local, never printed, logged, cached or written. Census URLs are cached by the URL minus the key.
- Every HTTP response is cached under scripts/data-pull/.cache/vital_deaths (git-ignored) so reruns are idempotent and offline-capable.
- <= 4 requests per second, retry with exponential backoff on 429/5xx, no scraping of pages that forbid it.
- Suppressed / unreliable cells are rows with value None and a reason, never 0 and never a sentinel.
- Only files written by these scripts (geo_indicators_health_vital_deaths_*) are ever overwritten.
"""
import csv, datetime, hashlib, io, json, os, re, sys, time, threading, urllib.error, urllib.parse, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'vital_deaths')
OUT = os.path.join(ROOT, 'public', 'data')
MANIFEST_DIR = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
MIN_INTERVAL = 0.26  # <= 4 requests/second
_last = [0.0]
_lock = threading.Lock()
STATE = '31'
USER_AGENT = 'nebraska-equity-atlas-vital-deaths/1.0 (public-data research; contact via project repository)'

# site-wide race vocabulary (race_group slug, display label) -- same as the sibling pulls
RACE_ALL = ('all', 'All Races')
RACE_LABEL = {
    'all': 'All Races', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'aian': 'Native American',
    'asian': 'Asian American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other', 'other': 'Other',
}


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


def _ident(url, secret=('key', 'api_key')):
    pu = urllib.parse.urlsplit(url)
    q = sorted((k, v) for k, v in urllib.parse.parse_qsl(pu.query, keep_blank_values=True) if k not in secret)
    return pu.scheme + '://' + pu.netloc + pu.path + '?' + urllib.parse.urlencode(q)


def http_bytes(url, retries=6, secret=('key', 'api_key'), accept=None):
    """GET url; cache the body by the URL minus secrets. Returns bytes."""
    ident = _ident(url, secret)
    h = hashlib.sha1(ident.encode()).hexdigest()
    os.makedirs(CACHE, exist_ok=True)
    cp = os.path.join(CACHE, h + '.bin')
    if os.path.exists(cp):
        with open(cp, 'rb') as f:
            return f.read()
    delay, last = 1.5, None
    for _ in range(retries):
        with _lock:
            wait = MIN_INTERVAL - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, **({'Accept': accept} if accept else {})})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read()
            tmp = cp + f'.tmp{os.getpid()}'
            with open(tmp, 'wb') as f:
                f.write(body)
            os.replace(tmp, cp)
            return body
        except urllib.error.HTTPError as e:
            last = f'HTTP {e.code}'
            if e.code in (400, 401, 403, 404):
                raise RuntimeError(f'{last} for {ident}')
        except Exception as e:  # network
            last = type(e).__name__
        time.sleep(delay)
        delay *= 2
    raise RuntimeError(f'giving up after {retries} tries ({last}) for {ident}')


def http_json(url, **kw):
    return json.loads(http_bytes(url, **kw).decode('utf-8'))


def socrata(ds, where=None, select=None, order=None, page=50000, domain='data.cdc.gov'):
    """All rows of a Socrata dataset (optionally filtered), paged by $offset. Rows are dicts of strings."""
    out, off = [], 0
    while True:
        p = {'$limit': str(page), '$offset': str(off)}
        if where:
            p['$where'] = where
        if select:
            p['$select'] = select
        p['$order'] = order or ':id'
        d = http_json(f'https://{domain}/resource/{ds}.json?' + urllib.parse.urlencode(p))
        out += d
        off += page
        if len(d) < page:
            return out


def socrata_meta(ds, domain='data.cdc.gov'):
    return http_json(f'https://{domain}/api/views/{ds}.json')


_counties = None


def counties():
    """{fips5: name} for the 93 Nebraska counties (geo_crosswalk)."""
    global _counties
    if _counties is None:
        cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
        _counties = {x['geography_id']: x['name'] for x in cw if x['geography_type'] == 'county'}
    return _counties


def num(v):
    """Source text -> float; None for blank / NA / sentinel."""
    if v is None:
        return None
    s = str(v).strip()
    if s in ('', 'NA', 'N/A', 'null', 'None', '.', '-', '*', '**', 'Suppressed', 'Unreliable'):
        return None
    try:
        f = float(s.replace(',', ''))
    except ValueError:
        return None
    return None if f <= -999 else f


def make_row(iid, label, geo_id, geo_level, geo_name, race, year, value, unit, source, *, domain='health', numerator=None, denominator=None,
             moe=None, ci_low=None, ci_high=None, se=None, suppressed=None, reason=None, footnote=None, period=None, vintage=None,
             quality_flag=None, measure=None, extra=None):
    """One staged row in the shape of geo_indicators_health_nchs_cvd_county_state_2014_2024.json plus the reliability fields."""
    rg = race if race in RACE_LABEL else 'other'
    r = {'indicator_id': iid, 'indicator': label, 'domain': domain, 'geography_id': geo_id, 'geography_level': geo_level, 'geography_name': geo_name,
         'race_group': rg, 'raceth_label': RACE_LABEL[rg], 'measure': measure or unit, 'value': value, 'unit': unit, 'year': year}
    if numerator is not None: r['numerator'] = numerator
    if denominator is not None: r['denominator'] = denominator
    if moe is not None: r['moe'] = moe
    if ci_low is not None: r['ci_low'] = ci_low
    if ci_high is not None: r['ci_high'] = ci_high
    if se is not None: r['se'] = se
    sup = bool(suppressed) if suppressed is not None else value is None
    r['suppressed'] = sup
    if sup:
        r['suppression_reason'] = reason or 'api_no_estimate'
        r['value'] = None
    if footnote: r['footnote'] = footnote
    if period: r['period'] = period
    if vintage: r['vintage'] = vintage
    if quality_flag: r['quality_flag'] = quality_flag
    r['source'] = source
    if extra: r.update(extra)
    return r


def atomic_write_text(path, text):
    """Temp file in the same folder, fsync, os.replace; retries 5 x 2 s on a Windows EBUSY/EPERM lock. Returns 'unchanged' (byte-identical, nothing written), 'new' or 'rewritten'."""
    data = text.encode('utf-8')
    if os.path.exists(path):
        with open(path, 'rb') as f:
            if f.read() == data:
                return 'unchanged'  # hash-skip: leaves mtime alone so downstream incremental builders skip it
    tmp = path + f'.tmp{os.getpid()}'
    existed = os.path.exists(path)
    try:
        with open(tmp, 'wb') as f:
            f.write(data)
            f.flush(); os.fsync(f.fileno())
        for i in range(5):
            try:
                os.replace(tmp, path); break
            except PermissionError:
                if i == 4: raise
                time.sleep(2)
    finally:
        if os.path.exists(tmp):
            try: os.remove(tmp)
            except OSError: pass
    return 'rewritten' if existed else 'new'


def write_rows(name, rows):
    """Write a staged file (compact JSON array). Only files named geo_indicators_health_vital_deaths_* may be written here."""
    if not name.startswith('geo_indicators_health_vital_deaths_'):
        raise SystemExit(f'refusing to write {name}: not a topic-vital-deaths file')
    keys = set()
    for r in rows:
        k = (r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], str(r['year']), r.get('measure'))
        if k in keys:
            raise SystemExit(f'duplicate key {k}')
        keys.add(k)
    rows = sorted(rows, key=lambda r: (r['indicator_id'], str(r['year']), r['geography_level'], r['geography_id'], r['race_group']))
    st = atomic_write_text(os.path.join(OUT, name), json.dumps(rows, separators=(',', ':'), ensure_ascii=False))
    print(f'  write {name}: {len(rows)} rows ({st})', file=sys.stderr)
    return len(rows)


def dump_json(path, obj, **kw):
    atomic_write_text(path, json.dumps(obj, **kw))


def write_manifest(topic_name, files_info, datasets, notes):
    """scripts/data-pull/manifests/<topic_name>.json (merged by file so several pull scripts can add to one manifest)."""
    p = os.path.join(MANIFEST_DIR, topic_name + '.json')
    cur = json.load(open(p, encoding='utf-8')) if os.path.exists(p) else {'domain': topic_name, 'file': {}, 'datasets': []}
    cur['pulled_at'] = pulled_at()
    cur['file'].update(files_info)
    have = {d.get('id') for d in cur['datasets']}
    cur['datasets'] += [d for d in datasets if d.get('id') not in have]
    cur.setdefault('notes', {}).update(notes)
    dump_json(p, cur, indent=1)


def merge_metadata(topic_name, meta):
    p = os.path.join(MANIFEST_DIR, topic_name + '_indicator_metadata.json')
    cur = json.load(open(p, encoding='utf-8')) if os.path.exists(p) else {}
    cur.update(meta)
    dump_json(p, dict(sorted(cur.items())), indent=1)


def read_csv_text(body):
    text = body.decode('utf-8-sig', errors='replace')
    return list(csv.DictReader(io.StringIO(text)))
