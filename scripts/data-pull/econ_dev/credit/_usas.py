"""USAspending open API v2 client (https://api.usaspending.gov, no key, no registration): <=4 requests/s, retry with backoff on 429/5xx/timeouts,
raw responses cached under scripts/data-pull/.cache/econ_dev/credit/usas/ (public, key-free). No credential of any kind is used or sent."""
import hashlib, json, threading, time, urllib.request, urllib.error
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit" / "usas"
CACHE.mkdir(parents=True, exist_ok=True)
BASE = "https://api.usaspending.gov"
UA = "NebraskaEquityAtlas-research (public open-data pull)"
_last = [0.0]
_lock = threading.Lock()

def post(path, body, tries=7):
    ident = path + json.dumps(body, sort_keys=True)
    cf = CACHE / (hashlib.sha1(ident.encode()).hexdigest()[:20] + ".json")
    if cf.exists():
        return json.loads(cf.read_text(encoding="utf-8"))
    last = None
    for a in range(tries):
        with _lock:                       # global spacing: at most ~3.5 requests per second across all threads
            w = 0.28 - (time.time() - _last[0])
            if w > 0: time.sleep(w)
            _last[0] = time.time()
        try:
            req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                j = json.loads(r.read())
            cf.write_text(json.dumps(j), encoding="utf-8")
            return j
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code in (400, 404, 422):
                raise RuntimeError(f"{last} {path} {e.read()[:200]!r}")
            time.sleep(min(60, 3 * 2 ** a))
        except Exception as e:
            last = type(e).__name__
            time.sleep(min(60, 3 * 2 ** a))
    raise RuntimeError(f"retries exhausted ({last}) {path}")

def get(path, tries=5):
    last = None
    for a in range(tries):
        try:
            req = urllib.request.Request(BASE + path, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read())
        except Exception as e:
            last = type(e).__name__; time.sleep(2 ** a)
    raise RuntimeError(last)

def fy_range(fy):
    return [{"start_date": f"{fy-1}-10-01", "end_date": f"{fy}-09-30"}]
