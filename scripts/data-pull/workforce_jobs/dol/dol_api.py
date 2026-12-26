"""U.S. Department of Labor Open Data Portal API v4 client (apiprod.dol.gov), for the workforce topic.

* The dataset catalog and per-dataset column metadata are public (no key): /v4/datasets?limit=1000 and /v4/datasets/<id>.
* Data calls need DOL_API_KEY: /v4/get/<AGENCY>/<api_url>/json?limit=..&offset=..&filter_object=..  The key is read in-process
  from .env.local by NAME (secure.py), sent in the X-API-KEY header (the query-parameter form DOL documents is used only if the
  header form is rejected), never printed, logged or put in a cache file name. Cache files are keyed by the key-free request.
* Rate: at most 2 requests per second. No browser scraping, no manual exports: a dataset the API does not serve is recorded as
  'not published via API' (see out/dol_catalog_findings.json).
"""
import datetime, hashlib, json, os, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import secure as S  # noqa: E402

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "workforce_jobs" / "dol"
DATA_DIR = ROOT / "public" / "data"
MANIFEST_DIR = ROOT / "scripts" / "data-pull" / "manifests"
OUT = Path(__file__).parent / "out"
CACHE.mkdir(parents=True, exist_ok=True); OUT.mkdir(exist_ok=True)
BASE = "https://apiprod.dol.gov/v4"
UA = "NebraskaEquityAtlas-research/1.0"
_last = [0.0]
_mode = [None]        # 'header' | 'query', decided on the first keyed call


class AuthError(RuntimeError):
    pass


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_json(path, obj):
    path = Path(path); tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"); os.replace(tmp, path)


def _log(what, status, cached):
    with open(CACHE / "pull_log.jsonl", "a", encoding="utf-8") as fh:
        fh.write(json.dumps({"t": now_iso(), "what": S.redact(what), "status": status, "cached": cached}) + "\n")


def _throttle():
    w = 0.5 - (time.time() - _last[0])
    if w > 0:
        time.sleep(w)
    _last[0] = time.time()


def cache_name(path, params):
    p = {k: v for k, v in sorted(params.items()) if k.lower() != "x-api-key"}
    return CACHE / ("dol_" + hashlib.sha1((path + "?" + urllib.parse.urlencode(p)).encode()).hexdigest()[:20] + ".json")


def _request(url, headers):
    _throttle()
    return urllib.request.urlopen(urllib.request.Request(url, headers=dict(headers, **{"User-Agent": UA, "Accept": "application/json"})), timeout=120)


def get_public(path, params=None):
    """Keyless catalog/metadata call (cached)."""
    params = params or {}
    cf = cache_name(path, params)
    if cf.exists():
        return json.loads(cf.read_text(encoding="utf-8"))
    url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    d = json.loads(_request(url, {}).read().decode())
    write_json(cf, d); _log(path, 200, False)
    return d


def get(path, params=None, retries=4):
    """Keyed data call (cached by the key-free request). Raises secure.MissingKey when DOL_API_KEY is absent, AuthError on 401/403."""
    params = dict(params or {})
    cf = cache_name(path, params)
    if cf.exists():
        _log(path, 200, True)
        return json.loads(cf.read_text(encoding="utf-8"))
    key = S.get_key("DOL_API_KEY")
    last = None
    for attempt in range(retries):
        modes = [_mode[0]] if _mode[0] else ["header", "query"]
        for mode in modes:
            q = dict(params)
            headers = {}
            if mode == "header":
                headers["X-API-KEY"] = key
            else:
                q["X-API-KEY"] = key
            url = BASE + path + ("?" + urllib.parse.urlencode(q) if q else "")
            try:
                raw = _request(url, headers).read().decode()
                _mode[0] = mode
                d = S.redact_obj(json.loads(raw))
                write_json(cf, d); _log(path + " " + urllib.parse.urlencode({k: v for k, v in params.items() if k != "X-API-KEY"}), 200, False)
                return d
            except urllib.error.HTTPError as e:
                last = e.code
                if e.code in (401, 403):
                    continue                      # try the other auth mode once, then report
                if e.code in (429, 500, 502, 503, 504):
                    time.sleep(2 ** attempt); break
                raise RuntimeError(f"DOL API HTTP {e.code} for {S.redact(path)}") from None
            except Exception as e:  # noqa
                last = S.redact(e); time.sleep(2 ** attempt); break
        else:
            raise AuthError(f"DOL API rejected the key in both header and query form (HTTP {last}); check that DOL_API_KEY is the portal key and is active")
    raise RuntimeError(f"DOL API failed after {retries} attempts (last: {last}) for {S.redact(path)}")


def pages(agency, api_url, params=None, page=5000, max_rows=None):
    """Yield data rows page by page (limit/offset). Stops at a short page."""
    params = dict(params or {}); off = 0; n = 0
    while True:
        d = get(f"/get/{agency}/{api_url}/json", dict(params, limit=page, offset=off))
        rows = d.get("data", d if isinstance(d, list) else [])
        for r in rows:
            yield r
        n += len(rows); off += page
        if len(rows) < page or (max_rows and n >= max_rows):
            return
