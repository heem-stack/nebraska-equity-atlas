"""Probe which Nebraska labor series FRED serves keyless (fredgraph.csv, the site's own Download Data endpoint).
Raw responses are cached under scripts/data-pull/.cache/workforce_jobs/dol (no key is involved)."""
import sys, time, urllib.request, pathlib, json
CACHE = pathlib.Path(__file__).resolve().parents[2] / ".cache" / "workforce_jobs" / "dol"
CACHE.mkdir(parents=True, exist_ok=True)
UA = {"User-Agent": "NebraskaEquityAtlas-research/1.0"}
IDS = sys.argv[1:] or ["NEICLAIMS", "NECCLAIMS", "NEINSUREDUR", "NEIURNSA", "NEUR", "NENA", "NEJTSJOL", "NEJTSHIR", "NEJTSQUR", "NEJTSTSR"]

def fetch(sid, tries=4):
    f = CACHE / f"fred_{sid}.csv"
    if f.exists() and f.stat().st_size > 50:
        return f.read_text(encoding="utf-8"), True
    for k in range(tries):
        try:
            r = urllib.request.urlopen(urllib.request.Request(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}", headers=UA), timeout=60)
            t = r.read().decode("utf-8")
            f.write_text(t, encoding="utf-8")
            return t, False
        except Exception as e:
            print("retry", sid, k, str(e)[:80], flush=True); time.sleep(5 * (k + 1))
    return None, False

out = {}
for s in IDS:
    t, cached = fetch(s)
    if t is None:
        out[s] = "unavailable"; print("FAIL", s, flush=True); continue
    L = t.strip().splitlines()
    out[s] = {"rows": len(L) - 1, "first": L[1].split(",")[0] if len(L) > 1 else None, "last": L[-1].split(",")[0], "head": L[0]}
    print("OK", s, out[s], flush=True)
    if not cached: time.sleep(1)
(CACHE / "fred_probe.json").write_text(json.dumps(out, indent=1))
