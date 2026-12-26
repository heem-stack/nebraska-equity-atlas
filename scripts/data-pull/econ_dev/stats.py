"""Row/KB cost summary of the topic-econ-dev staged files (state shard budget: 7.1 gz bytes/row, 71 KB headroom at 2026-12-24)."""
import json, glob, os, collections, gzip
import common as K
out = {}
tot = collections.Counter()
for f in sorted(glob.glob(str(K.DATA / "geo_indicators_econdev_*.json"))):
    rows = json.load(open(f, encoding="utf-8"))
    c = collections.Counter(r["geography_level"] for r in rows)
    sup = sum(1 for r in rows if r.get("suppressed"))
    ids = {r["indicator_id"] for r in rows}
    ys = sorted({r["year"] for r in rows})
    name = os.path.basename(f)
    out[name] = {"rows": len(rows), "by_level": dict(c), "suppressed": sup, "ids": len(ids), "years": [ys[0], ys[-1]], "mb": round(os.path.getsize(f) / 1e6, 1),
                 "published_rows_by_level": {lv: sum(1 for r in rows if r["geography_level"] == lv and not r.get("suppressed")) for lv in c}}
    for lv, n in c.items():
        tot[lv] += n
    print(name, out[name])
print("TOTAL rows by level (incl suppressed):", dict(tot))
json.dump(out, open(K.CACHE_ROOT / "stats.json", "w"), indent=1)
