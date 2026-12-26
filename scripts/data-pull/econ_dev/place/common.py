"""Shared helpers for the topic-econ-dev place scripts (designations, CDFI/NMTC, FCC, ACS broadband gaps).

Rules (CONTRACT.md): keys only in-process from .env.local and never printed; <= 4 requests/second; retry with backoff on 429/5xx;
raw key-free responses cached under scripts/data-pull/.cache/econ_dev/place/; downloaded files are untrusted data (read with
the dependency-free readers in xl.py, scripts run with `python -I`).
"""
import hashlib, json, os, sys, time, urllib.parse, urllib.request, urllib.error, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT / "scripts" / "data-pull" / "economics"))
import _lib as L  # noqa: E402  (key handling + cached Census fetch)

CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "place"
HTTP_CACHE = CACHE / "http"
CENSUS_CACHE = CACHE / "census"
for p in (CACHE, HTTP_CACHE, CENSUS_CACHE):
    p.mkdir(parents=True, exist_ok=True)
L.CACHE = CENSUS_CACHE
L.LOG = CENSUS_CACHE / "pull_log.jsonl"
DATA = ROOT / "public" / "data"
MANIFESTS = ROOT / "scripts" / "data-pull" / "manifests"
NOTES = Path(os.environ.get("ECON_DEV_NOTES", r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports"))
UA = {"User-Agent": "nea-data-pull/1.0 (open-data research; contact via project repository)"}
_last = [0.0]


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _throttle(min_interval=0.26):
    w = min_interval - (time.time() - _last[0])
    if w > 0:
        time.sleep(w)
    _last[0] = time.time()


def http_bytes(url, cache_name, retries=4, timeout=120, binary_ok=True):
    """GET url (no key), cache the body under http/<cache_name>. Returns bytes. A 403/401/challenge raises RestrictedError."""
    cf = HTTP_CACHE / cache_name
    if cf.exists():
        return cf.read_bytes()
    last = None
    for a in range(retries):
        _throttle()
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read()
            cf.write_bytes(body)
            return body
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code in (401, 403):
                raise RestrictedError(f"{url}: HTTP {e.code} (automated clients refused)")
            if e.code in (404, 400):
                raise RuntimeError(f"{url}: HTTP {e.code}")
            time.sleep(2 ** a)
        except Exception as e:  # noqa
            last = str(e)[:120]
            time.sleep(2 ** a)
    raise RuntimeError(f"fetch failed ({last}): {url}")


class RestrictedError(RuntimeError):
    pass


def http_json(url, cache_name, **kw):
    return json.loads(http_bytes(url, cache_name, **kw).decode("utf-8", "replace"))


def sha256_of(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_json(path, obj, indent=None):
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":") if indent is None else None, indent=indent, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


# ---------------------------------------------------------------- site geography
def crosswalk():
    cw = json.loads((DATA / "geo_crosswalk.json").read_text(encoding="utf-8-sig"))
    return cw


def geo_maps():
    cw = crosswalk()
    tracts = {r["geography_id"]: r for r in cw if r["geography_type"] == "tract"}
    counties = {r["geography_id"]: r["name"] for r in cw if r["geography_type"] == "county"}
    zctas = {r["geography_id"]: r for r in cw if r["geography_type"] == "zcta"}
    places = {r["geography_id"]: r for r in cw if r["geography_type"] == "place"}
    return tracts, counties, zctas, places


def county_name(counties, cid):
    n = counties.get(cid, cid)
    return n


def place_bridge():
    b = json.loads((DATA / "geo_place_bridge.json").read_text(encoding="utf-8-sig"))
    return {x["place_fips"]: x for x in b}


# ---------------------------------------------------------------- ArcGIS (HUD) open feature services, no key
HUD = "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services"


def arcgis_query(service, layer, where, out_fields, cache_name, page=1000, order="OBJECTID"):
    """All features (attributes only) for `where`, paged by resultOffset. Open service, no key."""
    out, off = [], 0
    while True:
        q = {"where": where, "outFields": out_fields, "returnGeometry": "false", "f": "json",
             "resultOffset": off, "resultRecordCount": page, "orderByFields": order}
        url = f"{HUD}/{service}/FeatureServer/{layer}/query?" + urllib.parse.urlencode(q)
        j = http_json(url, f"{cache_name}_{off}.json")
        if "features" not in j:
            raise RuntimeError(f"ArcGIS query failed for {service}: {str(j)[:200]}")
        out.extend(f["attributes"] for f in j["features"])
        if len(j["features"]) < page and not j.get("exceededTransferLimit"):
            break
        off += page
    return out


def arcgis_meta(service, layer, cache_name):
    return http_json(f"{HUD}/{service}/FeatureServer/{layer}?f=json", cache_name)


def arcgis_service_meta(service, cache_name):
    return http_json(f"{HUD}/{service}/FeatureServer?f=json", cache_name)


def ts_iso(ms):
    return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).strftime("%Y-%m-%d") if ms else None


# ---------------------------------------------------------------- row helpers
RACES = {
    # slug: (label, 2020 PL variable, 2010 SF1 variable, basis text)
    "all":         ("All",              "P1_001N", "P003001", "total population"),
    "white":       ("White",            "P2_005N", "P005003", "White alone, not Hispanic or Latino"),
    "black":       ("Black",            "P1_004N", "P003003", "Black or African American alone, any ethnicity"),
    "aian":        ("Native American",  "P1_005N", "P003004", "American Indian and Alaska Native alone, any ethnicity"),
    "asian":       ("Asian American",   "P1_006N", "P003005", "Asian alone, any ethnicity"),
    "nhpi":        ("Pacific Islander", "P1_007N", "P003006", "Native Hawaiian and Other Pacific Islander alone, any ethnicity"),
    "other":       ("Other",            "P1_008N", "P003007", "Some Other Race alone, any ethnicity"),
    "multiracial": ("Mixed/other",      "P1_009N", "P003008", "Two or more races, any ethnicity"),
    "hispanic":    ("Latino",           "P2_002N", "P004003", "Hispanic or Latino, any race"),
}
# the non-Hispanic Black comparison (record exactly; not used as the primary 'black' group)
BLACK_NH = ("P2_006N", "P005004")


def row(**kw):
    base = {"indicator_id": None, "indicator": None, "domain": "economics", "geography_id": None, "geography_name": None,
            "geo_type": None, "geography_level": None, "race_group": "all", "raceth_label": "All", "value": None, "year": None,
            "unit": None, "source": None, "table": None, "vintage": None, "moe": None, "numerator": None, "denominator": None,
            "suppressed": False, "suppression_reason": None, "quality_flag": None, "period": None}
    base.update(kw)
    base["geo_type"] = base["geography_level"]
    return base
