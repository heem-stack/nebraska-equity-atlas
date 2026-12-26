"""Polite cached client for the CDC U.S. Cancer Statistics (USCS) Data Visualizations JSON API.

Endpoint family: https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON/<name>   (public, no key, no login;
robots.txt of gis.cdc.gov allows all). It is the same JSON the CDC "USCS Data Visualizations" tool loads in the browser.
Responses are JSON-in-JSON (a JSON string holding a JSON array); get() returns {payload_name: [rows]}.
Raw responses are cached gzip under CACHE (outside the repo). No key is involved anywhere.
Rate limit: at most 4 requests per second, retry with backoff on 429/5xx.
"""
import gzip, hashlib, json, os, time, urllib.request, urllib.error

BASE = 'https://gis.cdc.gov/cancerapi/DataVizApi/GetJSON'
CACHE = os.environ.get('USCS_CACHE', r'C:\Users\meeha\gate-scratch\stat-verify\topic-cancer\cache')
UA = 'nebraska-equity-atlas-data-pull (public-health research; contact via site)'
_last = [0.0]


def get(name, retries=5):
    os.makedirs(CACHE, exist_ok=True)
    cp = os.path.join(CACHE, name + '.json.gz')
    if os.path.exists(cp):
        with gzip.open(cp, 'rt', encoding='utf-8') as f:
            return _unwrap(json.load(f))
    delay = 1.0
    err = None
    for _ in range(retries):
        wait = 0.26 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            req = urllib.request.Request(f'{BASE}/{name}', headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read().decode('utf-8')
            data = json.loads(body)
            with gzip.open(cp, 'wt', encoding='utf-8') as f:
                json.dump(data, f)
            return _unwrap(data)
        except urllib.error.HTTPError as e:
            err = f'HTTP {e.code}'
            if e.code in (400, 404):
                raise RuntimeError(f'{name}: {err}')
        except Exception as e:
            err = type(e).__name__
        time.sleep(delay)
        delay *= 2
    raise RuntimeError(f'{name}: giving up ({err})')


def _unwrap(d):
    if isinstance(d, str):
        d = json.loads(d)
    out = {}
    for e in d:
        out.update(e)
    return out
