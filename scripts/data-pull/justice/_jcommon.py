"""Shared helpers for the justice/civic data-gap pull scripts.

- Reads CENSUS_API_KEY / DATA_GOV_API_KEY from the environment or .env.local (never printed/logged).
- Cached, rate-limited GET: raw responses are stored under scripts/data-pull/.cache/justice/ (git-ignored).
  The cache key is the URL with the key parameter removed, so keys never reach disk.
- Canonical race vocabulary + output-row writer (schema of geo_indicators_*_allrace*.json family).
"""
import hashlib, json, os, re, sys, time, datetime
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parents[3]          # project root
CACHE = ROOT / 'scripts' / 'data-pull' / '.cache' / 'justice'
OUT = ROOT / 'public' / 'data'
MANIFEST_DIR = ROOT / 'scripts' / 'data-pull' / 'manifests'
CACHE.mkdir(parents=True, exist_ok=True)
MANIFEST_DIR.mkdir(parents=True, exist_ok=True)

_ENV = {}
def _load_env():
    p = ROOT / '.env.local'
    if p.exists():
        for line in p.read_text(encoding='utf8').splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.split('=', 1)
                _ENV[k.strip()] = v.strip().strip('"').strip("'")
_load_env()

def key(name):
    v = os.environ.get(name) or _ENV.get(name)
    if not v:
        sys.exit(f'STOP: {name} is not set in environment or .env.local')
    return v

_SECRETS = [v for k, v in _ENV.items() if k.endswith('_KEY') and v]
def redact(s):
    s = str(s)
    for sec in _SECRETS:
        s = s.replace(sec, '***')
    return re.sub(r'(api_key|key)=[A-Za-z0-9]{20,}', r'\1=***', s)

_last = {}
def _apilog(url, params, status, rows, cached):
    """Observability: one JSON line per call (endpoint, params with secrets removed, status, row count, cache hit)."""
    try:
        safe = {k: v for k, v in (params or {}).items() if k.lower() not in ('key', 'api_key', 'api-key')}
        rec = {'t': now_iso(), 'endpoint': redact(url), 'params': {k: redact(v) for k, v in safe.items()}, 'status': status, 'rows': rows, 'cached': cached}
        with open(MANIFEST_DIR / 'justice_api_log.jsonl', 'a', encoding='utf8') as f: f.write(json.dumps(rec) + '\n')
    except Exception: pass

def get(url, params=None, headers=None, secret_param=None, secret_header=None, min_gap=0.35,
        cache=True, retries=4, timeout=60, raw_text=False):
    """GET with disk cache. secret_param/secret_header = (name, value) kept OUT of cache key."""
    params = dict(params or {}); headers = dict(headers or {})
    keyparts = url + '?' + '&'.join(f'{k}={params[k]}' for k in sorted(params))
    h = hashlib.sha1(keyparts.encode()).hexdigest()
    host = re.sub(r'[^a-z0-9]+', '_', url.split('/')[2])
    cp = CACHE / f'{host}_{h}.json'
    if cache and cp.exists():
        t = cp.read_text(encoding='utf8')
        out = t if raw_text else json.loads(t)
        _apilog(url, params, 200, (len(out) if isinstance(out, list) else None), True)
        return out
    if secret_param: params[secret_param[0]] = secret_param[1]
    if secret_header: headers[secret_header[0]] = secret_header[1]
    last_err = None
    for a in range(retries):
        gap = time.time() - _last.get(host, 0)
        if gap < min_gap: time.sleep(min_gap - gap)
        _last[host] = time.time()
        try:
            r = requests.get(url, params=params, headers=headers, timeout=timeout)
            if r.status_code == 200:
                if cache: cp.write_text(r.text, encoding='utf8')
                out = r.text if raw_text else r.json()
                _apilog(url, params, 200, (len(out) if isinstance(out, list) else None), False)
                return out
            _apilog(url, params, r.status_code, None, False)
            last_err = f'HTTP {r.status_code}: {redact(r.text[:300])}'
            if r.status_code in (400, 401, 403, 404, 204):
                raise RuntimeError(last_err)
        except RuntimeError:
            raise
        except Exception as e:
            last_err = redact(repr(e))
        time.sleep(2 * (a + 1))
    raise RuntimeError(f'GET failed after retries: {redact(url)} :: {last_err}')

# ── Canonical race vocabulary (matches lib/canonical/race.ts slugs + geo_indicators_acs_allrace_county labels)
RACE = {  # slug: (raceth code, label)
    'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'),
    'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'),
    'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'),
    'other': ('08', 'Other'), 'all': ('00', 'All'),
}

NE_COUNTY_FIPS = [f'31{n:03d}' for n in range(1, 186, 2)]  # 93 counties, odd codes 001..185

def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

def suppression_reason(r):
    """Why a cell is suppressed (never silently dropped): zero_population | low_n | high_moe | api_no_estimate | agency_not_reporting | low_coverage."""
    f = (r.get('quality_flag') or '')
    if 'omaha_pd_not_reporting' in f: return 'agency_not_reporting'
    if 'low_agency_coverage' in f: return 'low_coverage'
    if 'high_moe' in f or 'cv_gt40' in f: return 'high_moe'
    if r.get('denominator') == 0 or r.get('denominator') == 0.0: return 'zero_population'
    if any(t in f for t in ('lt30', 'lt100', 'n_lt30', 'cohort_lt30')): return 'low_n'
    return 'api_no_estimate'

def suppress_keep_raw(r, reason):
    """Suppress a cell but keep the raw published number in raw_value_suppressed for transparency."""
    r['raw_value_suppressed'] = r.get('value'); r['value'] = None; r['suppressed'] = True; r['suppression_reason'] = reason
    return r

def write_json(name, rows):
    for r in rows:
        if r.get('suppressed') and not r.get('suppression_reason'): r['suppression_reason'] = suppression_reason(r)
        if r.get('raceth_label') == 'Unknown' and r.get('race_group') == 'other': r['race_group'] = 'unknown'      # Unknown/unreported race has its own slug (never folded into Other by race_group-only consumers)
    p = OUT / name
    reg_p = MANIFEST_DIR / '_justice_written_files.json'
    written = set(json.loads(reg_p.read_text(encoding='utf8'))) if reg_p.exists() else set()
    if p.exists() and name not in written:
        # additive-only rule: regenerate only files this pipeline itself wrote (provenance field or the written-files registry)
        try:
            ex = json.loads(p.read_text(encoding='utf8'))
            if not (isinstance(ex, list) and ex and ex[0].get('pulled_by') == 'data-gap-justice'):
                sys.exit(f'REFUSING to overwrite pre-existing file not written by this pipeline: {name}')
        except Exception:
            sys.exit(f'REFUSING to overwrite unreadable existing file: {name}')
    written.add(name); reg_p.write_text(json.dumps(sorted(written), indent=1), encoding='utf8')
    tmp = p.with_name(p.name + '.tmp')                                  # atomic: write a temp file, then rename over the target
    tmp.write_text(json.dumps(rows, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    os.replace(tmp, p)
    print(f'wrote {name}: {len(rows)} rows, {p.stat().st_size/1e6:.2f} MB')

def update_manifest(domain_key, entry):
    p = MANIFEST_DIR / 'justice.json'
    m = json.loads(p.read_text(encoding='utf8')) if p.exists() else {'domain': 'justice_civic', 'sources': {}}
    m['sources'][domain_key] = entry
    m['updated_at'] = now_iso()
    p.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
