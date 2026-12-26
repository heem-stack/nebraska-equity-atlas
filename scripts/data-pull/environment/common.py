"""Shared helpers for the environment topic pulls (air, water, lead, hazards, toxics, EJ screening).

Rules (stat-accuracy-charter.md):
- API keys are read ONLY from the process environment or .env.local, in-process. They are never printed, logged,
  cached, written to output files, or placed in cache file names (cache key = URL minus key/api_key params).
- Raw (key-free) responses are cached under C:\\Users\\meeha\\gate-scratch\\stat-verify\\topic-environment\\cache.
- At most 4 requests per second, retry with backoff on 429/5xx.
- Nothing here writes into public/data except build_stage.py (the only writer of this topic's output files).
"""
import datetime
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
OUT = os.path.join(ROOT, 'public', 'data')
MANIFEST_DIR = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
SCRATCH = os.environ.get('ENVIRONMENT_SCRATCH', r'C:\Users\meeha\gate-scratch\stat-verify\topic-environment')
CACHE = os.path.join(SCRATCH, 'cache')
STAGE = os.path.join(SCRATCH, 'stage')  # intermediate rows (key-free) written by the pull scripts
MIN_INTERVAL = 0.26  # <= 4 requests per second
STATE = '31'
UA = 'research-client (nebraska-equity-atlas environment pull)'
_last = [0.0]
_lock = threading.Lock()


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


def redact(s):
    return re.sub(r'(key|api_key)=[^&\s"\']+', r'\1=<KEY>', str(s))


class SourceError(Exception):
    def __init__(self, code, msg):
        super().__init__(f'{code}: {redact(msg)}')
        self.code = code


def _ident(url, secret=('key', 'api_key')):
    pu = urllib.parse.urlsplit(url)
    q = sorted((k, v) for k, v in urllib.parse.parse_qsl(pu.query, keep_blank_values=True) if k not in secret)
    return pu.scheme + '://' + pu.netloc + pu.path + '?' + urllib.parse.urlencode(q)


def http_bytes(url, retries=6, accept_json=False, valid=None, interval=None, delay0=1.0):
    """GET url (may carry a secret query param). Cached by hash of the URL minus the secret."""
    ident = _ident(url)
    h = hashlib.sha1(ident.encode()).hexdigest()
    os.makedirs(CACHE, exist_ok=True)
    cp = os.path.join(CACHE, h + '.bin')
    if os.path.exists(cp):
        with open(cp, 'rb') as f:
            body = f.read()
        if valid is None or valid(body):
            return body
        os.remove(cp)
    delay, last = delay0, None
    for _ in range(retries):
        with _lock:
            wait = (interval or MIN_INTERVAL) - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read()
            if valid is not None and not valid(body):
                last = 'invalid body (throttled?)'
                time.sleep(min(delay, 120))
                delay *= 1.5
                continue
            with open(cp, 'wb') as f:
                f.write(body)
            return body
        except urllib.error.HTTPError as e:
            msg = e.read().decode('utf-8', 'replace')[:200]
            if e.code in (400, 404):
                raise SourceError(e.code, msg)
            last = f'HTTP {e.code}'
        except Exception as e:  # network
            last = type(e).__name__
        time.sleep(delay)
        delay *= 2
    raise SourceError(0, f'giving up after {retries} tries ({last}) for {ident}')


def http_json(url, **kw):
    return json.loads(http_bytes(url, **kw).decode('utf-8'))


def _epht_ok(body):
    try:
        d = json.loads(body.decode('utf-8'))
    except Exception:
        return False
    return not (isinstance(d, dict) and 'apiToken' in d and d.get('code') in (429, 500, 502, 503, 504))


def epht_json(url):
    """CDC Tracking API: throttling comes back as HTTP 200 with a JSON error body (code 429); retry, never cache it."""
    return json.loads(http_bytes(url, valid=_epht_ok, interval=5.0, retries=14, delay0=20.0).decode('utf-8'))


# ---- Census ----------------------------------------------------------------------------------------------------
BASE = 'https://api.census.gov/data'


def ne_zctas():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return sorted(x['geography_id'] for x in cw if x['geography_type'] == 'zcta')


def ne_tracts():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return {x['geography_id'] for x in cw if x['geography_type'] == 'tract'}


_CN = {}


def county_name(fips):
    """'31055' -> 'Douglas County, Nebraska' (the ACS display convention used by the state/county shards)."""
    if not _CN:
        cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
        for x in cw:
            if x['geography_type'] == 'county':
                _CN[x['geography_id']] = x['name'].replace(', NE', ', Nebraska')
    return 'Nebraska' if fips == '31' else _CN[fips]


def place_map():
    """7-digit place FIPS -> 'City:<name>' id and short name (geo_place_bridge.json, 593 places)."""
    b = json.load(open(os.path.join(OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    return {x['place_fips']: x for x in b}


def acs_group(year, group, geo, dataset='acs/acs5'):
    """Pull every variable of an ACS table group for Nebraska at one geography level. Returns (header, rows)."""
    ck = key('CENSUS_API_KEY')
    if geo == 'state':
        q = f'for=state:{STATE}'
    elif geo == 'county':
        q = f'for=county:*&in=state:{STATE}'
    elif geo == 'place':
        q = f'for=place:*&in=state:{STATE}'
    elif geo == 'tract':
        q = f'for=tract:*&in=state:{STATE}&in=county:*'
    elif geo == 'zcta':
        q = ('for=zip%20code%20tabulation%20area:*&in=state:' + STATE) if int(year) < 2020 else \
            'for=zip%20code%20tabulation%20area:' + ','.join(ne_zctas())
    else:
        raise ValueError(geo)
    url = f'{BASE}/{year}/{dataset}?get=NAME,group({group})&{q}&key={ck}'
    d = http_json(url)
    return d[0], d[1:]


def variables(year, group, dataset='acs/acs5'):
    d = http_json(f'{BASE}/{year}/{dataset}/groups/{group}.json')
    return {k: v.get('label', '') for k, v in d['variables'].items()}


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
    """Census value -> float; None for null / jam codes (-666666666 and friends)."""
    if v is None or v == '':
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f <= -100000 else f  # jam codes: -666666666, -555555555, -333333333, -222222222, ...


def atomic_write_text(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + f'.tmp{os.getpid()}'
    try:
        with open(tmp, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def dump_json(path, obj, **kw):
    atomic_write_text(path, json.dumps(obj, **kw))


# ---- statistics ---------------------------------------------------------------------------------------------------
def prop_moe(num_e, num_m, den_e, den_m):
    """Proportion p = num/den and its MOE (Census ACS Handbook ch. 8). Returns (p, moe) as fractions (0-1).
    Proportion formula when the radicand >= 0, ratio formula (plus sign) otherwise."""
    if num_e is None or den_e is None or den_e <= 0:
        return None, None
    p = num_e / den_e
    if num_m is None or den_m is None:
        return p, None
    rad = num_m ** 2 - (p ** 2) * (den_m ** 2)
    if rad < 0:
        rad = num_m ** 2 + (p ** 2) * (den_m ** 2)
    return p, (rad ** 0.5) / den_e


def sum_moe(ms):
    ms = [m for m in ms if m is not None]
    return (sum(m * m for m in ms) ** 0.5) if ms else None


def cv_tier(value, moe, level=1.645):
    """Census-style tier from the coefficient of variation (CV <15% high, 15-30 medium...). Informational only;
    the authoritative classifier is lib/reliability.ts (topic-reliability)."""
    if value is None or moe is None:
        return None
    if value <= 0:
        return 'low'
    cv = (moe / level) / value * 100
    return 'high' if cv < 15 else ('medium' if cv <= 30 else 'low')


SOURCE_CACHE = r'C:\Users\meeha\gate-scratch\source-cache'


def download_cached(url, source, sub=''):
    """Stream a large public file into the shared source cache (machine-efficiency-protocol rule 3): temp name then atomic rename; a file
    already present is reused. Returns the local path. Never used for URLs that carry a key."""
    name = urllib.parse.unquote(url.rsplit('/', 1)[-1])
    d = os.path.join(SOURCE_CACHE, source, sub) if sub else os.path.join(SOURCE_CACHE, source)
    os.makedirs(d, exist_ok=True)
    path = os.path.join(d, name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return path
    tmp = path + f'.part{os.getpid()}'
    delay = 2.0
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=300) as r, open(tmp, 'wb') as f:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
            for k in range(5):
                try:
                    os.replace(tmp, path)
                    break
                except OSError:
                    time.sleep(2)
            return path
        except urllib.error.HTTPError as e:
            if e.code in (400, 403, 404):
                raise SourceError(e.code, url)
        except Exception:
            pass
        time.sleep(delay)
        delay *= 2
    raise SourceError(0, f'download failed: {url}')
