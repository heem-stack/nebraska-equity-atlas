"""Inventory of existing ACS workforce cells: indicator x dataset x level x year (published / suppressed, races). Read-only."""
import json, glob, os, collections, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
D = ROOT / "public" / "data"
pat = ["geo_indicators_economics_acs5_labor_*", "geo_indicators_economics_acs1_labor_*", "geo_indicators_economics_acs5_earnings_*",
       "geo_indicators_economics_acs1_earnings_*", "geo_indicators_workforce_acs*", "geo_indicators_economics_bls*"]
inv = collections.defaultdict(lambda: {"pub": 0, "sup": 0, "races": set()})
for p in pat:
    for f in sorted(glob.glob(str(D / p))):
        if "retired" in f: continue
        for r in json.load(open(f, encoding="utf-8")):
            ds = "acs1" if "acs1" in f else "acs5"
            k = (r["indicator_id"], ds, r.get("geo_type") or r.get("geography_level"), r["year"])
            v = inv[k]
            if r.get("value") is None: v["sup"] += 1
            else: v["pub"] += 1
            v["races"].add(r["race_group"])
out = sys.argv[1]
with open(out, "w", encoding="utf-8") as fh:
    fh.write("indicator_id,dataset,level,year,published,suppressed,races\n")
    for k in sorted(inv):
        v = inv[k]; fh.write(",".join(map(str, k)) + f",{v['pub']},{v['sup']},{'|'.join(sorted(v['races']))}\n")
print(len(inv))
