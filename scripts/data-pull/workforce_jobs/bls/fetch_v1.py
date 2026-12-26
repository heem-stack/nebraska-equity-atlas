"""Run the keyless BLS API v1 query plan (series_plan.py) in priority order. Cached queries cost nothing; stops cleanly when BLS
reports the daily threshold. Usage: python fetch_v1.py [--max-new N] [--only SUBSTR]"""
import argparse
import common as C, series_plan as P

ap = argparse.ArgumentParser(); ap.add_argument("--max-new", type=int, default=30); ap.add_argument("--only", default="")
a = ap.parse_args()
new = 0
for label, series, y0, y1 in P.plan():
    if a.only and a.only not in label:
        continue
    try:
        cached = (C.CACHE / ("v1_" + __import__("hashlib").sha1(__import__("json").dumps({"seriesid": list(series), "startyear": str(y0), "endyear": str(y1)}, sort_keys=True).encode()).hexdigest()[:16] + ".json")).exists()
        if not cached and new >= a.max_new:
            print("max-new reached; stopping before", label); break
        d = C.post_v1(series, y0, y1)
        new += 0 if cached else 1
        ok = sum(1 for s in d["Results"]["series"] if s["data"])
        print(f"{label}: {'cached' if cached else 'NEW'} series={len(d['Results']['series'])} with_data={ok} msgs={d.get('message', [])[:2]}", flush=True)
    except C.QuotaExhausted as e:
        print("QUOTA/ERROR stop at", label, "->", e); break
print("new queries this run:", new)
