"""Run the keyed BLS API v2 plan (series_plan_v2.py). Reads BLS_API_KEY in-process from .env.local (checked by NAME only).
If the variable is absent the run stops and says so; it never searches for a key elsewhere and never prints one.
Cached queries cost nothing. Usage: python fetch_v2.py [--only SUBSTR] [--max-new N] [--check]"""
import argparse, sys
import common as C, series_plan_v2 as P, secure as S

ap = argparse.ArgumentParser(); ap.add_argument("--only", default=""); ap.add_argument("--max-new", type=int, default=60)
ap.add_argument("--check", action="store_true", help="only report whether BLS_API_KEY is present and how many queries are cached")
a = ap.parse_args()
plan = P.plan()
cached = sum(1 for _, s, y0, y1 in plan if C.v2_cache_file(s, y0, y1).exists())
print(f"plan: {len(plan)} queries, {cached} cached; BLS_API_KEY present: {S.have_key('BLS_API_KEY')}; v2 queries used today: {C.v2_used_today()}")
if a.check:
    sys.exit(0)
if not S.have_key("BLS_API_KEY") and cached < len(plan):
    print("BLS_API_KEY is absent: stopping the BLS v2 source (uncached queries cannot run). Report it; do not look for a key elsewhere.")
    sys.exit(2)
new = 0
for label, series, y0, y1 in plan:
    if a.only and a.only not in label:
        continue
    is_cached = C.v2_cache_file(series, y0, y1).exists()
    if not is_cached and new >= a.max_new:
        print("max-new reached; stopping before", label); break
    try:
        d = C.post_v2(series, y0, y1)
    except (C.QuotaExhausted, S.MissingKey, RuntimeError) as e:
        print("STOP at", label, "->", S.redact(e)); sys.exit(3)
    new += 0 if is_cached else 1
    ok = sum(1 for s in d["Results"]["series"] if s["data"])
    print(f"{label}: {'cached' if is_cached else 'NEW'} series={len(d['Results']['series'])} with_data={ok} msgs={d.get('message', [])[:2]}", flush=True)
print("new v2 queries this run:", new)
