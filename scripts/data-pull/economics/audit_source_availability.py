"""STEP 1 (audit): what the SOURCE publishes. For each ACS table (race iteration A + total) x dataset x vintage x geography level,
ask the API itself whether it returns data and how many Nebraska geographies it returns. Output: manifests/economics_source_availability.json"""
import json, sys
import _lib as L
TABLES = {"poverty B17001": ("B17001A_001E", "B17001_001E"), "child poverty B17020": ("B17020A_001E", "B17020_001E"),
          "median hh income B19013": ("B19013A_001E", "B19013_001E"), "family income B19113": ("B19113A_001E", "B19113_001E"),
          "per capita income B19301": ("B19301A_001E", "B19301_001E"), "income distribution B19001": ("B19001A_001E", "B19001_001E"),
          "earnings B20017": ("B20017A_001E", "B20017_001E"), "labor C23002/B23025": ("C23002A_001E", "B23025_001E"),
          "occupation C24010": ("C24010A_001E", "C24010_001E"), "commute B08105/B08301": ("B08105A_001E", "B08301_001E"),
          "SNAP B22005/B22003": ("B22005A_001E", "B22003_001E"), "gini B19083": (None, "B19083_001E")}
GEO = {"state": ("state:31", None), "county": ("county:*", "state:31"), "place": ("place:*", "state:31"), "tract": ("tract:*", "state:31 county:*")}
out = {}
for ds, years in (("acs5", range(2009, 2025)), ("acs1", range(2005, 2026))):
    for tname, (race_var, all_var) in TABLES.items():
        for y in years:
            rec = {}
            for lvl, (gf, gi) in GEO.items():
                if ds == "acs1" and lvl in ("tract",): continue
                for kind, var in (("race", race_var), ("all", all_var)):
                    if var is None: continue
                    p = {"get": "NAME," + var, "for": gf}
                    if gi: p["in"] = gi
                    try: d = L.fetch_json(f"https://api.census.gov/data/{y}/acs/{ds}", p, "avail")
                    except RuntimeError: d = None
                    rec[f"{lvl}:{kind}"] = (len(d) - 1) if d else 0
            out[f"{ds}|{tname}|{y}"] = rec
    print(ds, "done", file=sys.stderr, flush=True)
(L.MANIFEST_DIR / "economics_source_availability.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
print(len(out), "table-vintage records")
