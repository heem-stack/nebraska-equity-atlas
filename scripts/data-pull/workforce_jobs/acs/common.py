"""Shared helpers for the topic-workforce-jobs ACS pulls (keys in-process only, 2 requests/s, raw responses cached key-free)."""
import hashlib, json, os, re, sys, time, datetime, urllib.request, urllib.parse, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "workforce_jobs" / "acs"
SCRATCH = Path(r"C:\Users\meeha\gate-scratch\stat-verify\topic-workforce-jobs")
DATA = ROOT / "public" / "data"
MANIFESTS = ROOT / "scripts" / "data-pull" / "manifests"
CACHE.mkdir(parents=True, exist_ok=True); SCRATCH.mkdir(parents=True, exist_ok=True)
MIN_INTERVAL = 0.5
_last = [0.0]


def _load_env():
    p = ROOT / ".env.local"
    if p.exists():
        for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
            m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$", line)
            if m and m.group(1) not in os.environ:
                os.environ[m.group(1)] = m.group(2).strip().strip('"').strip("'")


_load_env()


def _key():
    v = os.environ.get("CENSUS_API_KEY")
    if not v:
        sys.exit("STOP: CENSUS_API_KEY not set")
    return v


def _redact(s):
    k = os.environ.get("CENSUS_API_KEY", "")
    return s.replace(k, "<KEY>") if k else s


def fetch(url, params, tag="req", retries=4, use_key=True):
    """GET with cache. Returns parsed JSON, or None for 204/400/404/no data. Cache key excludes the API key."""
    ident = url + "?" + urllib.parse.urlencode(sorted(params.items()))
    h = hashlib.sha1(ident.encode()).hexdigest()[:16]
    cf = CACHE / f"{tag}_{h}.json"
    if cf.exists():
        t = cf.read_text(encoding="utf-8")
        return None if t == "null" else json.loads(t)
    p = dict(params)
    if use_key and "api.census.gov" in url:
        p["key"] = _key()
    full = url + "?" + urllib.parse.urlencode(p, safe=":*,")
    last = None
    for a in range(retries):
        w = MIN_INTERVAL - (time.time() - _last[0])
        if w > 0: time.sleep(w)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(full, timeout=120) as r:
                body = r.read().decode("utf-8")
            if not body.strip():
                cf.write_text("null"); return None
            data = json.loads(body); cf.write_text(body, encoding="utf-8"); return data
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code in (204, 400, 404):
                cf.write_text("null"); return None
            time.sleep(2 ** a * 2)
        except Exception as e:
            last = _redact(str(e)); time.sleep(2 ** a * 2)
    raise RuntimeError(f"fetch failed ({last}): {_redact(ident)}")


def rows(data):
    if not data: return []
    h = data[0]
    return [dict(zip(h, r)) for r in data[1:]]


def num(x):
    if x is None: return None
    try: v = float(x)
    except (TypeError, ValueError): return None
    return None if v <= -222222222 else v


def chunks(seq, n):
    seq = list(seq)
    for i in range(0, len(seq), n): yield seq[i:i + n]


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_json(path, obj):
    path = Path(path); tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8"); os.replace(tmp, path)
