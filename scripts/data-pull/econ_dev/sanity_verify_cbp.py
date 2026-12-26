"""Read-only check of CBP gaps against the Census API (fresh cache tag; key never printed)."""
import json
import common as K
K.use_cache("sanity_verify")
out = {}
for yr, nv in ((2011, "NAICS2007"), (2012, "NAICS2012"), (2013, "NAICS2012")):
    for lvl, f, i in (("county", "county:*", "state:31"),):
        rs = K.census(f"{yr}/cbp", {"get": f"NAME,EMP,EMP_N,ESTAB,PAYANN,PAYANN_N,{nv}", "for": f, "in": i, nv: "99"}, f"cbp{yr}_99")
        out[f"{yr}_99_county"] = [(r["county"], r["EMP"], r["EMP_N"], r["ESTAB"]) for r in rs]
for yr, nv in ((2013, "NAICS2012"), (2014, "NAICS2012"), (2015, "NAICS2012")):
    rs = K.census(f"{yr}/cbp", {"get": f"NAME,EMP,EMP_N,PAYANN,PAYANN_N,{nv}", "for": "state:31", nv: "22"}, f"cbp{yr}_22")
    out[f"{yr}_22_state"] = [(r["EMP"], r["EMP_N"], r["PAYANN"], r["PAYANN_N"]) for r in rs]
json.dump(out, open("../.cache/econ_dev/sanity_verify_cbp.json", "w"), indent=1)
for k, v in out.items():
    print(k, len(v), v[:6])
