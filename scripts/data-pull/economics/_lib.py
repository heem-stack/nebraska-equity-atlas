"""Shared helpers for economics/workforce data pulls (Census API).

- Reads CENSUS_API_KEY from the environment or .env.local (never printed/logged).
- Rate-limited, retrying, caches every raw response under scripts/data-pull/.cache/economics/.
- Output rows follow the schema of public/data/geo_indicators_acs_allrace_county.json:
  indicator_id, domain, geography_id, geography_name, race_group, value, year, source, raceth_label
  plus additive provenance/quality fields (geo_type, measure, unit, moe, numerator, denominator,
  suppressed, table, vintage, pulled_at).
"""
import hashlib, json, os, re, sys, time, datetime, urllib.request, urllib.parse, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]          # repo root
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "economics"
MANIFEST_DIR = ROOT / "scripts" / "data-pull" / "manifests"
DATA_DIR = ROOT / "public" / "data"
CACHE.mkdir(parents=True, exist_ok=True)
MANIFEST_DIR.mkdir(parents=True, exist_ok=True)

NE = "31"
MIN_INTERVAL = 0.25  # seconds between live calls
_last = [0.0]

# Canonical race groups -> (ACS race-iteration letter, label). Matches existing files.
RACES = {
    "white":       ("H", "White"),       # White alone, not Hispanic/Latino
    "black":       ("B", "Black"),
    "aian":        ("C", "AIAN"),
    "asian":       ("D", "Asian"),
    "nhpi":        ("E", "NHPI"),
    "multiracial": ("G", "Multiracial"),
    "hispanic":    ("I", "Hispanic/Latino"),
}
# Note: B/C/D/E/G tables are "alone" (any ethnicity); H = White alone not Hispanic; I = Hispanic any race.
# 'F' (Some Other Race) is available but the site's canonical set has no separate Other in acs_allrace files.
RACE_LETTERS_EXTRA = {"other": ("F", "Other"), "total": ("", "All")}

# Existing site files label some races differently; we mirror geo_indicators_acs_allrace_county.json.


def _load_env():
    for p in (ROOT / ".env.local", ROOT / ".env"):
        if p.exists():
            for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$", line)
                if m and m.group(1) not in os.environ:
                    os.environ[m.group(1)] = m.group(2).strip().strip('"').strip("'")


_load_env()


def key(name):
    v = os.environ.get(name)
    if not v:
        sys.exit(f"STOP: {name} is not set in the environment or .env.local")
    return v


def _redact(s):
    k = os.environ.get("CENSUS_API_KEY", "")
    return s.replace(k, "<KEY>") if k else s


LOG = CACHE / "pull_log.jsonl"   # traceability: one line per request (endpoint, params WITHOUT key, status, rows, cached)


def _log(url, params, status, rows_n, cached, cache_file):
    try:
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"t": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "endpoint": url,
                                 "params": {k: v for k, v in params.items() if k != "key"}, "status": status, "rows": rows_n,
                                 "cached": cached, "cache": cache_file}) + "\n")
    except OSError:
        pass


def fetch_json(url, params, cache_name=None, retries=4):
    """GET url?params (key appended automatically for api.census.gov). Cached by (url,params)."""
    p = dict(params)
    if "api.census.gov" in url:
        p["key"] = key("CENSUS_API_KEY")
    ident = url + "?" + urllib.parse.urlencode(sorted((k, v) for k, v in params.items()))
    h = hashlib.sha1(ident.encode()).hexdigest()[:16]
    cf = CACHE / f"{cache_name or 'req'}_{h}.json"
    if cf.exists():
        data = json.loads(cf.read_text(encoding="utf-8"))
        _log(url, params, 200, max(len(data) - 1, 0) if isinstance(data, list) else None, True, cf.name)
        return data
    full = url + "?" + urllib.parse.urlencode(p, safe=":*,")
    last = None
    for a in range(retries):
        wait = MIN_INTERVAL - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(full, timeout=90) as r:
                body = r.read().decode("utf-8")
            data = json.loads(body)
            cf.write_text(body, encoding="utf-8")
            _log(url, params, 200, max(len(data) - 1, 0) if isinstance(data, list) else None, False, cf.name)
            return data
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code in (204, 400, 404):   # no data / bad var: don't hammer
                _log(url, params, e.code, 0, False, None)
                return None
            time.sleep(2 ** a)
        except Exception as e:  # noqa
            last = _redact(str(e))
            time.sleep(2 ** a)
    raise RuntimeError(f"fetch failed ({last}): {_redact(ident)}")


def rows(data):
    """Census array-of-arrays -> list of dicts."""
    if not data:
        return []
    hdr, body = data[0], data[1:]
    return [dict(zip(hdr, r)) for r in body]


def num(x):
    """Census value -> float or None (handles null and negative sentinels like -666666666)."""
    if x is None:
        return None
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    if v <= -222222222:      # Census sentinels: -222222222, -333333333, -555555555, -666666666, ...
        return None
    return v


DATASET = os.environ.get("ACS_DATASET", "acs5")   # 'acs5' (default) or 'acs1'


def acs5(year, get, geo_for, geo_in=None, cache_name=None):
    url = f"https://api.census.gov/data/{year}/acs/{DATASET}"
    params = {"get": ",".join(get), "for": geo_for}
    if geo_in:
        params["in"] = geo_in
    return rows(fetch_json(url, params, cache_name or f"{DATASET}_{year}"))


def chunks(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i + n]


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_json(path, obj):
    """Atomic write: temp file in the same folder, then os.replace (a reader never sees a half-written file)."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def update_manifest(domain, entry):
    mf = MANIFEST_DIR / f"{domain}.json"
    cur = {"domain": domain, "entries": []}
    if mf.exists():
        cur = json.loads(mf.read_text(encoding="utf-8"))
    cur["entries"] = [e for e in cur["entries"] if e.get("output_file") != entry["output_file"]]
    cur["entries"].append(entry)
    cur["updated_at"] = now_iso()
    mf.write_text(json.dumps(cur, indent=2), encoding="utf-8")
