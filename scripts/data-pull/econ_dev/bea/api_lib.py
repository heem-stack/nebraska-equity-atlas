"""BEA API client (topic-econ-dev-bea). The UserID key is read in-process from BEA_API_KEY (.env.local) and is NEVER printed,
logged, cached or written: cache file names and logged URLs use the request WITHOUT UserID. <= 2 requests/second (BEA asks <= 100/min,
<= 100 MB/min, <= 30 errors/min), backoff on errors.  No network at import."""
import threading
import hashlib, json, os, re, time, urllib.parse, urllib.request, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "bea" / "api"
BASE = "https://apps.bea.gov/api/data"
UA = "NebraskaEquityAtlas-research/1.0 (BEA API client)"
_last = [0.0]
_LOCK = threading.Lock()


def _key():
    k = os.environ.get("BEA_API_KEY")
    if not k:
        for line in (ROOT / ".env.local").read_text(encoding="utf-8").splitlines():
            m = re.match(r"^BEA_API_KEY=(.*)$", line.strip())
            if m:
                k = m.group(1).strip().strip("'\"")
    if not k:
        raise SystemExit("BEA_API_KEY absent")
    return k


def have_key():
    try:
        _key(); return True
    except SystemExit:
        return False


class BeaError(Exception):
    pass


def _scrub(d):
    """BEA echoes the UserID back inside BEAAPI.Request.RequestParam; drop it before anything is returned or cached."""
    try:
        rp = d["BEAAPI"]["Request"]["RequestParam"]
        d["BEAAPI"]["Request"]["RequestParam"] = [x for x in rp if str(x.get("ParameterName", "")).upper() != "USERID"]
    except (KeyError, TypeError):
        pass
    return d


def call(params, use_cache=True):
    """params: dict WITHOUT UserID. Returns parsed JSON (BEAAPI dict). Cache key is the params only."""
    p = {k: str(v) for k, v in sorted(params.items())}
    p.setdefault("ResultFormat", "JSON")
    ck = hashlib.sha256(json.dumps(p, sort_keys=True).encode()).hexdigest()[:24]
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / f"{p.get('method','x')}_{p.get('DataSetName','')}_{p.get('TableName','')}_{ck}.json"
    if use_cache and f.exists():
        return _scrub(json.loads(f.read_text(encoding="utf-8")))
    q = dict(p); q["UserID"] = _key()
    url = BASE + "?" + urllib.parse.urlencode(q)
    last = None
    for a in range(5):
        with _LOCK:   # one shared limiter (BEA: 100 requests/min, so one request per 0.75 s across all threads)
            now = time.time()
            slot = max(now, _last[0] + 0.75)
            _last[0] = slot
        if slot > now: time.sleep(slot - now)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                body = r.read()
            d = json.loads(body.decode("utf-8", "replace"))
            err = d.get("BEAAPI", {}).get("Results", {}).get("Error") or d.get("BEAAPI", {}).get("Error")
            if err:
                raise BeaError(f"{err.get('APIErrorCode')}: {str(err.get('APIErrorDescription') or err.get('ErrorDetail'))[:300]}")
            _scrub(d)
            f.write_text(json.dumps(d), encoding="utf-8")
            return d
        except BeaError:
            raise
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code in (400, 401, 403, 404): raise BeaError(last)
            time.sleep(2 ** a)
        except Exception as e:  # noqa
            last = type(e).__name__
            time.sleep(2 ** a)
    raise BeaError(f"failed after retries: {last}")  # URL (holds the key) deliberately never included
