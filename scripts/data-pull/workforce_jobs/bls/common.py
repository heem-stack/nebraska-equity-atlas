"""Shared helpers for the BLS workforce pulls (topic-workforce-jobs, fork bls).

No BLS key is used or held. Hosts: data.bls.gov (QCEW open-data slices and annual by-area files) and api.bls.gov (keyless
Public Data API v1: 25 series per query, 10 years per query, 25 queries per day). download.bls.gov and www.bls.gov answer 403
to a generic User-Agent (BLS asks for a contact address in the User-Agent); this project does not send personal data, so those
hosts are recorded as blocked and are not used.
Every raw response is cached (key-free) under scripts/data-pull/.cache/workforce_jobs_bls/ so reruns cost zero requests/queries.
"""
import csv, datetime, hashlib, io, json, os, re, sys, time, urllib.error, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))   # workforce_jobs/secure.py (key handling)
ROOT = Path(__file__).resolve().parents[4]
DATA_DIR = ROOT / "public" / "data"
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "workforce_jobs_bls"
MANIFEST_DIR = ROOT / "scripts" / "data-pull" / "manifests"
SCRATCH = Path(os.environ.get("USERPROFILE", str(Path.home()))) / "gate-scratch" / "stat-verify" / "topic-workforce-jobs-bls"
CACHE.mkdir(parents=True, exist_ok=True)
UA = "NebraskaEquityAtlas-research/1.0"
API_V1 = "https://api.bls.gov/publicAPI/v1/timeseries/data/"
_last = {}


class QuotaExhausted(RuntimeError):
    pass


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _log(kind, what, status, cached, extra=None):
    rec = {"t": now_iso(), "kind": kind, "what": what, "status": status, "cached": cached}
    if extra:
        rec.update(extra)
    with open(CACHE / "pull_log.jsonl", "a", encoding="utf-8") as fh:
        fh.write(json.dumps(rec) + "\n")


def throttle(host, min_interval):
    w = min_interval - (time.time() - _last.get(host, 0))
    if w > 0:
        time.sleep(w)
    _last[host] = time.time()


def get_bytes(url, host, min_interval=0.5, retries=4):
    last = None
    for a in range(retries):
        throttle(host, min_interval)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            last = e.code
            if e.code in (400, 403, 404):
                return e.code, b""
            time.sleep(2 ** a)
        except Exception as e:  # noqa
            last = str(e)
            time.sleep(2 ** a)
    raise RuntimeError(f"fetch failed ({last}): {url}")


def cached_csv(url, name, host="data.bls.gov", min_interval=0.5):
    """GET a CSV slice; cache the raw bytes. Returns list of dict rows, or None for a 404 (not published)."""
    cf = CACHE / name
    if cf.exists():
        b = cf.read_bytes()
        _log("csv", url, 200 if b else 404, True)
        return list(csv.DictReader(io.StringIO(b.decode("utf-8-sig")))) if b else None
    st, b = get_bytes(url, host, min_interval)
    _log("csv", url, st, False, {"bytes": len(b)})
    if st == 404:
        cf.write_bytes(b"")
        return None
    if st != 200:
        raise RuntimeError(f"HTTP {st}: {url}")
    cf.write_bytes(b)
    return list(csv.DictReader(io.StringIO(b.decode("utf-8-sig"))))


def post_v1(series, y0, y1):
    """BLS API v1 query (cached). Raises QuotaExhausted when BLS reports the daily threshold."""
    body = {"seriesid": list(series), "startyear": str(y0), "endyear": str(y1)}
    h = hashlib.sha1(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16]
    cf = CACHE / f"v1_{h}.json"
    if cf.exists():
        d = json.loads(cf.read_text(encoding="utf-8"))
        _log("v1", f"{len(series)} series {y0}-{y1}", d.get("status"), True)
        return d
    throttle("api.bls.gov", 1.5)
    req = urllib.request.Request(API_V1, data=json.dumps(body).encode(), headers={"Content-type": "application/json", "User-Agent": UA})
    d = json.loads(urllib.request.urlopen(req, timeout=120).read().decode())
    _log("v1", f"{len(series)} series {y0}-{y1}", d.get("status"), False, {"messages": d.get("message", [])[:3]})
    msgs = " ".join(d.get("message", []))
    if d.get("status") != "REQUEST_SUCCEEDED" or "threshold" in msgs.lower():
        raise QuotaExhausted(msgs or d.get("status"))
    cf.write_text(json.dumps(d), encoding="utf-8")
    return d


API_V2 = "https://api.bls.gov/publicAPI/v2/timeseries/data/"
V2_MAX_SERIES, V2_MAX_YEARS, V2_DAILY_BUDGET = 50, 20, 450   # BLS v2 allows 500 queries/day; keep a margin


def _v2_quota_path():
    return CACHE / "quota_v2.json"


def v2_used_today():
    p = _v2_quota_path()
    if p.exists():
        q = json.loads(p.read_text(encoding="utf-8"))
        if q.get("date") == datetime.date.today().isoformat():
            return int(q.get("used", 0))
    return 0


def _v2_count_one():
    write_json(_v2_quota_path(), {"date": datetime.date.today().isoformat(), "used": v2_used_today() + 1})


def v2_body(series, y0, y1):
    """The key-free request body: the cache key and the log record are derived from this, never from the key."""
    return {"seriesid": list(series), "startyear": str(y0), "endyear": str(y1), "annualaverage": True}


def v2_cache_file(series, y0, y1):
    h = hashlib.sha1(json.dumps(v2_body(series, y0, y1), sort_keys=True).encode()).hexdigest()[:16]
    return CACHE / f"v2_{h}.json"


def post_v2(series, y0, y1):
    """Keyed BLS API v2 query (cached by the key-free body). BLS_API_KEY is read in-process from .env.local and sent in the POST
    body only (never in a URL). Raises secure.MissingKey when the variable is absent, QuotaExhausted when BLS reports its threshold
    or rejects the key. Cached responses are stored after redact_obj() so no key can reach disk."""
    import secure as S
    if len(series) > V2_MAX_SERIES or int(y1) - int(y0) + 1 > V2_MAX_YEARS:
        raise ValueError(f"v2 limits are {V2_MAX_SERIES} series and {V2_MAX_YEARS} years per query")
    cf = v2_cache_file(series, y0, y1)
    if cf.exists():
        d = json.loads(cf.read_text(encoding="utf-8"))
        _log("v2", f"{len(series)} series {y0}-{y1}", d.get("status"), True)
        return d
    key = S.get_key("BLS_API_KEY")                        # raises MissingKey (name only) when absent
    if v2_used_today() >= V2_DAILY_BUDGET:
        raise QuotaExhausted(f"local daily budget of {V2_DAILY_BUDGET} v2 queries reached")
    body = dict(v2_body(series, y0, y1), registrationkey=key)
    throttle("api.bls.gov", 1.5)
    req = urllib.request.Request(API_V2, data=json.dumps(body).encode(), headers={"Content-type": "application/json", "User-Agent": UA})
    try:
        raw = urllib.request.urlopen(req, timeout=120).read().decode()
    except Exception as e:  # noqa - never let a URL or header with a key reach a log
        raise RuntimeError("BLS v2 request failed: " + S.redact(e)) from None
    _v2_count_one()
    d = S.redact_obj(json.loads(raw))
    msgs = " ".join(d.get("message", []))
    _log("v2", f"{len(series)} series {y0}-{y1}", d.get("status"), False, {"messages": [S.redact(m) for m in d.get("message", [])[:3]]})
    if d.get("status") != "REQUEST_SUCCEEDED" or re.search(r"threshold|invalid|not.*valid|unregistered|exceed", msgs, re.I):
        raise QuotaExhausted(S.redact(msgs or d.get("status")))
    write_json(cf, d)
    return d


def write_json(path, obj):
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def county_names():
    """{'31001': 'Adams County, Nebraska', ...} from the BLS QCEW area titles (public, no key)."""
    rows = cached_csv("https://data.bls.gov/cew/doc/titles/area/area_titles.csv", "area_titles.csv")
    return {r["area_fips"]: r["area_title"] for r in rows if re.fullmatch(r"31\d{3}", r["area_fips"]) and r["area_title"].endswith(" County, Nebraska")}


def row(ind, label, gid, gname, level, year, value, unit, source, table, measure=None, reason=None, **extra):
    r = {"indicator_id": ind, "indicator": label, "domain": "workforce", "geography_id": gid, "geography_name": gname,
         "geography_level": level, "geo_type": level, "race_group": "all", "raceth_label": "All", "value": value, "unit": unit,
         "year": year, "suppressed": value is None, "suppression_reason": reason if value is None else None,
         "source": source, "table": table, "vintage": str(year)}
    if measure is not None:
        r["measure"] = measure
    r.update(extra)
    return r
