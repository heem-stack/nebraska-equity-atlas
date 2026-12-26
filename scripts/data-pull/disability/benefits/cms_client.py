"""Polite client for data.cms.gov data-api (public, no key). robots.txt (User-agent: *) sets Crawl-delay: 15, so every
uncached request waits >= 15.5 s after the previous uncached request to the host. Responses are cached by dd_common.get_bytes
under a stable cache_name so reruns are offline."""
import json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as d  # noqa: E402

DATA_API = 'https://data.cms.gov/data-api/v1/dataset'
MONTHLY = '26d19147-5098-4e3c-b440-a275184c118d'     # Medicare Monthly Enrollment (latest version uuid from /data-api/v1/dataset-type, 2026-12-23)
GEOVAR = '1e426446-7192-4c40-bb9c-c9d801bdf671'      # Medicare Geographic Variation - by National, State & County
CRAWL_DELAY = 15.5
_last = [0.0]


def cms_get(url, cache_name):
    cp = os.path.join(d.CACHE, 'raw', cache_name)
    if os.path.exists(cp):
        return json.loads(open(cp, 'rb').read().decode('utf-8-sig'))
    w = CRAWL_DELAY - (time.time() - _last[0])
    if w > 0:
        time.sleep(w)
    _last[0] = time.time()
    return json.loads(d.get_bytes(url, cache_name=cache_name).decode('utf-8-sig'))


def rows(dataset, query, cache_name, size=5000):
    out, off = [], 0
    while True:
        part = cms_get(f'{DATA_API}/{dataset}/data?{query}&size={size}&offset={off}', f'{cache_name}.o{off}.json')
        out += part
        if len(part) < size:
            return out
        off += size
