"""Probe Census business datasets: geographies and variables available (key in-process only, never printed)."""
import sys, json
sys.path.insert(0, "../economics")
import _lib as L
from pathlib import Path
L.CACHE = L.ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "probe"; L.CACHE.mkdir(parents=True, exist_ok=True)
L.LOG = L.CACHE / "pull_log.jsonl"
import urllib.request
def meta(path, what):
    u = f"https://api.census.gov/data/{path}/{what}.json"
    try:
        with urllib.request.urlopen(u, timeout=60) as r: return json.loads(r.read())
    except Exception as e: return {"error": str(e)[:80]}
for p in sys.argv[1:]:
    g = meta(p, "geography")
    if "error" in g: print(p, "ERR", g["error"]); continue
    fips = g.get("fips", [])
    print(p, "GEOS:", [(f["name"], f.get("requires")) for f in fips][:14])
