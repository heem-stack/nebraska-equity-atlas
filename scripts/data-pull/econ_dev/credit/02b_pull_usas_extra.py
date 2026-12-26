"""Second USAspending pull (run after 02_pull_usaspending.py):
 (a) CDFI Fund awards by RECIPIENT county (the awards carry no place of performance): POST /api/v2/search/spending_by_geography/ scope recipient_location, county layer.
 (b) USDA Rural Development gap-fill: FY2026 grants and loans for the three sub-agencies and RHS direct payments (award types 06, 10) FY2010-FY2026, via spending_by_category/county
     (the staged rural file covers FY2010-FY2025 grants and loans only).
 (c) INDEPENDENT verification endpoint for every series in 02: spending_by_geography (place_of_performance scope, county layer) for the same filters and fiscal years.
Raw results -> scripts/data-pull/.cache/econ_dev/credit/usas_ne_raw2.json
"""
import json, sys, datetime
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _usas as U
import importlib.util
spec = importlib.util.spec_from_file_location("p02", Path(__file__).resolve().parent / "02_pull_usaspending.py"); P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)

OUT = U.ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit" / "usas_ne_raw2.json"
def geo(filters, scope, layer="county"):
    j = U.post("/api/v2/search/spending_by_geography/", {"filters": filters, "scope": scope, "geo_layer": layer})
    return [{"code": r.get("shape_code"), "name": r.get("display_name"), "amount": r.get("aggregated_amount")} for r in j["results"]]

def j_cdfi(a):
    fy, layer = a
    f = {"time_period": U.fy_range(fy), "agencies": P.SERIES["cdfi_fund"][0], **P.NE_REC}
    return ("cdfi", fy, layer), geo(f, "recipient_location", layer)

def j_verif(a):
    sid, fy = a
    ag, prog, g = P.SERIES[sid]
    f = P.filt(P.SERIES[sid], fy)
    scope = "recipient_location" if "recipient_locations" in g else "place_of_performance"
    return ("verif", sid, fy), geo(f, scope, "county")

RDA = {"rhs": "Rural Housing Service", "rus": "Rural Utilities Service", "rbcs": "Rural Business Cooperative Service"}
def j_rd(a):
    ak, cls, fy = a
    f = {"time_period": U.fy_range(fy), "award_type_codes": {"grants": ["02", "03", "04", "05"], "loans": ["07", "08"], "direct_payments": ["06", "10"]}[cls], **P.NE_POP,
         "agencies": [{"type": "awarding", "tier": "subtier", "name": RDA[ak], "toptier_name": "Department of Agriculture"}]}
    return ("rd", ak, cls, fy), P.cat("county", f)

if __name__ == "__main__":
    res = {}
    jobs = [("cdfi", a) for fy in P.FYS for a in [(fy, "county"), (fy, "state")]] + \
           [("verif", (s, fy)) for s in P.SERIES for fy in P.FYS] + \
           [("rd", (a, c, 2026)) for a in RDA for c in ("grants", "loans")] + [("rd", ("rhs", "direct_payments", fy)) for fy in P.FYS]
    fn = {"cdfi": j_cdfi, "verif": j_verif, "rd": j_rd}
    with ThreadPoolExecutor(3) as ex:
        for i, (k, v) in enumerate(ex.map(lambda t: fn[t[0]](t[1]), jobs)):
            res["|".join(map(str, k))] = v
            if i % 20 == 0: print("pulled", i, "/", len(jobs), flush=True)
    OUT.write_text(json.dumps({"pulled_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "res": res}), encoding="utf-8")
    print("wrote", OUT)
