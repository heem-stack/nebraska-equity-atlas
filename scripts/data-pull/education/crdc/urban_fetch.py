"""Independent verification path: Urban Institute Education Data Portal API (open, no key) republishing the CRDC.
Cache of RAW responses (no keys exist): scripts/data-pull/.cache/education/crdc/urban/<sha1(url)>.json.  <= 2 requests/second, retry with backoff on 429/5xx/timeouts.
Urban labels a collection by the START year of the school year (2017 = 2017-18); the staged series uses the END year (2018)."""
import json, time, hashlib, sys, urllib.request, urllib.error
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / 'scripts' / 'data-pull' / '.cache' / 'education' / 'crdc' / 'urban'
BASE = 'https://educationdata.urban.org/api/v1/'
LOG = ROOT / 'scripts' / 'data-pull' / '.cache' / 'education' / 'crdc' / 'urban_requests.log'
_last = [0.0]


def get(route, tries=5, timeout=150):
    url = BASE + route
    cf = CACHE / (hashlib.sha1(url.encode()).hexdigest() + '.json')
    if cf.exists():
        return json.loads(cf.read_text(encoding='utf8'))
    err = None
    for a in range(tries):
        wait = 0.55 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time(); t0 = time.time()
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'nea-data-pull/1.0', 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                txt = r.read().decode('utf8'); st = r.status
            with open(LOG, 'a', encoding='utf8') as f:
                f.write(json.dumps({'ts': time.strftime('%FT%TZ', time.gmtime()), 'url': url, 'status': st, 'ms': int((time.time() - t0) * 1000), 'bytes': len(txt)}) + '\n')
            j = json.loads(txt); CACHE.mkdir(parents=True, exist_ok=True); cf.write_text(txt, encoding='utf8'); return j
        except urllib.error.HTTPError as e:
            err = e
            with open(LOG, 'a', encoding='utf8') as f:
                f.write(json.dumps({'ts': time.strftime('%FT%TZ', time.gmtime()), 'url': url, 'status': e.code}) + '\n')
            if e.code in (400, 404):
                j = {'status': e.code, 'results': []}; CACHE.mkdir(parents=True, exist_ok=True); cf.write_text(json.dumps(j), encoding='utf8'); return j
        except Exception as e:
            err = e
            with open(LOG, 'a', encoding='utf8') as f:
                f.write(json.dumps({'ts': time.strftime('%FT%TZ', time.gmtime()), 'url': url, 'error': str(e)[:80]}) + '\n')
        time.sleep(2 * 2 ** a)
    raise RuntimeError(f'{route}: {err}')


def get_all(route, per_page=1500, max_pages=200):
    """all pages of a route (route must already contain '?'); follows `next`."""
    out = []; url = route + f'&per_page={per_page}'; n = 0
    while url and n < max_pages:
        j = get(url if not url.startswith('http') else url[len(BASE):]); out += j.get('results', []); url = j.get('next'); n += 1
    return out


if __name__ == '__main__':
    for r in sys.argv[1:]:
        j = get(r); print(r, j.get('count'), json.dumps((j.get('results') or [None])[0])[:600])
