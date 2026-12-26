"""Shared helpers for the disability / developmental-disability (topic-disability-dd) staging scripts.

Rules (charter + coverage protocol):
  * API keys (CENSUS_API_KEY, DATA_GOV_API_KEY) are read in-process from .env.local by the sibling helper
    health_social_infra/_common.py and are NEVER printed, logged, cached or written. Cache file names and the pull log
    use the URL without the key.
  * <= 4 requests/s (MIN_INTERVAL 0.25 s), retry with backoff on 429/5xx.
  * Raw (key-free) responses are cached under scripts/data-pull/.cache/disability/ (git-ignored) and verification caches
    under C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/.
  * Staged rows go ONLY to public/data/geo_indicators_disability_*.json written by these scripts (additive, own files).
  * Suppressed / unreliable cells are rows with value null and a reason, never 0.
"""
import csv, datetime, hashlib, json, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'health_social_infra'))
import _common as c  # noqa: E402  (re-use: env loader, cached rate-limited Census client, MOE helpers)

ROOT = c.ROOT
OUT = c.OUT
CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'disability')
VERIFY_CACHE = r'C:\Users\meeha\gate-scratch\stat-verify\topic-disability-dd'
MANIFEST_DIR = c.MANIFEST_DIR
LEDGER_DIR = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
c.CACHE = CACHE                      # separate raw cache from the health pulls
c.MIN_INTERVAL = 0.25                # <= 4 requests per second
c.PULL_LOG = os.path.join(ROOT, 'scripts', 'data-pull', 'reports', 'disability_pull_log.jsonl')
os.makedirs(CACHE, exist_ok=True)

UA = 'Mozilla/5.0 (compatible; equity-atlas-data-pull/1.0; public-data research)'
_last = [0.0]
_lock = threading.Lock()

pulled_at = c.pulled_at
STATE = '31'
SRC_CENSUS = 'U.S. Census Bureau, American Community Survey'

# canonical race slugs (standard.mjs RACE_LABELS) and the display labels used by the sibling ACS files
RACE_LABEL = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American',
              'aian': 'Native American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other', 'other': 'Other'}


def redact(s):
    return re.sub(r'(key|api_key)=[^&\s"\']+', r'\1=<KEY>', str(s))


def get_bytes(url, headers=None, retries=4, cache_name=None, binary_ok=True, timeout=120):
    """Cached, polite GET for non-Census sources (files, Socrata, SSA, ED...). Returns bytes. Cache key = URL without secrets."""
    pu = urllib.parse.urlsplit(url)
    q = [(k, v) for k, v in urllib.parse.parse_qsl(pu.query, keep_blank_values=True) if k.lower() not in ('key', 'api_key', 'apikey', '$$app_token')]
    ident = pu.scheme + '://' + pu.netloc + pu.path + '?' + urllib.parse.urlencode(sorted(q))
    h = hashlib.sha1(ident.encode()).hexdigest()
    cp = os.path.join(CACHE, 'raw', (cache_name or h))
    os.makedirs(os.path.dirname(cp), exist_ok=True)
    if os.path.exists(cp):
        return open(cp, 'rb').read()
    delay, last = 1.0, None
    for _ in range(retries):
        with _lock:
            w = c.MIN_INTERVAL - (time.time() - _last[0])
            if w > 0:
                time.sleep(w)
            _last[0] = time.time()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': '*/*', **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read()
            with open(cp, 'wb') as f:
                f.write(body)
            return body
        except urllib.error.HTTPError as e:
            last = f'HTTP {e.code}'
            if e.code in (400, 401, 403, 404, 410):
                raise RuntimeError(f'{last} for {redact(ident)}')
        except Exception as e:  # network
            last = type(e).__name__
        time.sleep(delay)
        delay *= 2
    raise RuntimeError(f'giving up after {retries} tries ({last}) for {redact(ident)}')


def get_json(url, **kw):
    return json.loads(get_bytes(url, **kw).decode('utf-8-sig'))


def num(v):
    return c.num(v)


def place_bridge():
    b = json.load(open(os.path.join(OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    return {x['place_fips']: x for x in b}


def county_names():
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    return {x['geography_id']: x for x in cw if x['geography_type'] == 'county'}


ZERO_PCT_MAX_MOE_PTS = 9   # lib/data-standard-constants.json; standard.mjs zeroPctHighMoe (data standard section 6)
ZERO_PCT_APPLIED = {}      # file name -> rows turned into suppressed(high_moe) by this process


def apply_zero_pct_high_moe(rows):
    """Data-standard rule (validator ZERO_PCT_HIGH_MOE): a percent estimate of exactly 0 whose published MOE exceeds ZERO_PCT_MAX_MOE_PTS points is "0 +- a lot",
    not an estimate: value -> null, suppressed true, suppression_reason 'high_moe', MOE kept. Idempotent; counts and rates per N are untouched."""
    n = 0
    for r in rows:
        v, m = r.get('value'), r.get('moe')
        if v is None or isinstance(v, bool) or v != 0 or r.get('suppressed') is True:
            continue
        if isinstance(m, bool) or not isinstance(m, (int, float)) or m != m or m in (float('inf'), float('-inf')):
            continue
        u = r.get('unit')
        # staged rows carry unit 'percent' (ACS/PUMS/VEHSS/NSCH/DHDS) or 'percent_0_100' (IDEA); the registry maps both to percent_0_100
        pts = m if u in ('percent', 'percent_0_100') else m * 100 if u == 'proportion' else None
        if pts is not None and pts > ZERO_PCT_MAX_MOE_PTS:
            r['value'] = None
            r['suppressed'] = True
            r['suppression_reason'] = 'high_moe'
            n += 1
    return n


def write_staged(name, rows):
    """Atomic write of an OWN staged file (these scripts regenerate it). Returns (path, bytes)."""
    n0 = apply_zero_pct_high_moe(rows)
    if n0:
        ZERO_PCT_APPLIED[name] = ZERO_PCT_APPLIED.get(name, 0) + n0
    path = os.path.join(OUT, name)
    text = json.dumps(rows, separators=(',', ':'), ensure_ascii=False)
    c.atomic_write_text(path, text)
    return path, len(text.encode('utf-8'))


def clean_row(r):
    return {k: v for k, v in r.items() if v is not None or k in ('value',)}


def append_ledger(part, rows):
    """Write the partial coverage-ledger CSV for one source part (merged into coverage-ledger-disability-dd.csv by build_ledger.py)."""
    path = os.path.join(CACHE, 'ledger', f'{part}.csv')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    cols = ['topic', 'measure', 'geography_level', 'race_group', 'year_range', 'status', 'n_cells', 'source', 'note']
    with open(path, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, '') for k in cols})
    return path


def read_env_names():
    return sorted(k for k in c.ENV if k in ('CENSUS_API_KEY', 'DATA_GOV_API_KEY'))


def soda_url(base, params):
    """Build a properly percent-encoded SODA URL (spaces, quotes and $ in values)."""
    return base + '?' + urllib.parse.urlencode(params, quote_via=urllib.parse.quote)


def soda_get(dataset, params, domain='data.cdc.gov'):
    return get_json(soda_url(f'https://{domain}/resource/{dataset}.json', params))
