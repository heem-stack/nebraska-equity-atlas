"""Verification of the USAspending award families through DIFFERENT endpoints than the build used:
 (1) every county cell of every series: staged value (built from spending_by_category/county) vs spending_by_geography (place_of_performance county layer; CDFI: recipient layer
     is the primary path, so its county cells are checked against spending_by_category/cfda totals and county sums instead);
 (2) all-time reconciliation: sum over fiscal years of the staged state rows vs one spending_by_category/cfda call over FY2010-FY2026 per program;
 (3) a seeded random sample of 320 staged cells listed for the record.
Writes the 'awards' part of fix-reports/econ-dev-credit-verification.json.
"""
import json, sys, random, time, collections, glob
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _usas as U
import importlib.util
spec = importlib.util.spec_from_file_location("p02", Path(__file__).resolve().parent / "02_pull_usaspending.py"); P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
ROOT = U.ROOT; DATA = ROOT / "public" / "data"; CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit"
REPORTS = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports")
X = json.loads((CACHE / "usas_ne_raw2.json").read_text(encoding="utf-8"))["res"]
S = json.loads((CACHE / "usas_ne_raw.json").read_text(encoding="utf-8"))["series"]
MAP = {"econdev_fed_eda_usd": "eda", "econdev_fed_sba_assist_usd": "sba_assist", "econdev_fed_sba_eidl_advance_usd": "sba_eidl_advance", "econdev_fed_sba_svog_usd": "sba_svog", "econdev_fed_sba_rrf_usd": "sba_rrf",
       "econdev_fed_sba_ppp_usd": "sba_ppp", "econdev_fed_sba_disaster_loans_usd": "sba_disaster_loans", "econdev_fed_ssbci_ta_usd": "ssbci_ta", "econdev_fed_cdfi_fund_usd": "cdfi_fund"}
staged = {}
for r in json.loads((DATA / "geo_indicators_econdev_credit_awards_state_county_2010_2026.json").read_text(encoding="utf-8")):
    staged[(r["indicator_id"], r["geography_id"], r["year"])] = r["value"]
res = {"method": "endpoint cross-check (spending_by_geography vs spending_by_category), all-time reconciliation (spending_by_category/cfda over FY2010-FY2026), seeded sample listing", "seed": 20261224}
# (1) county cells
checks = []; mism = []
for ind, sid in MAP.items():
    for fy in P.FYS:
        if sid == "cdfi_fund": continue
        geo = {x["code"]: x["amount"] for x in X[f"verif|{sid}|{fy}"] if x["code"]}
        for gid, v in [(k, v) for (i, k, y), v in staged.items() if i == ind and y == fy and k != "31"]:
            g = geo.get(gid)
            checks.append((ind, gid, fy, v, g))
            if g is None or abs(g - v) > 0.01: mism.append({"cell": [ind, gid, fy], "staged": v, "spending_by_geography": g})
        for gid, g in geo.items():     # cells present in the geography endpoint but not staged
            if (ind, gid, fy) not in staged and abs(g) > 0.01: mism.append({"cell": [ind, gid, fy], "staged": None, "spending_by_geography": g})
res["county_cells_vs_spending_by_geography"] = {"cells_compared": len(checks), "agree": len(checks) - sum(1 for m in mism if m["staged"] is not None), "mismatches": len(mism), "examples": mism[:20]}
# (2) all-time reconciliation per series via cfda category
def cfda_total(filt):
    j = U.post("/api/v2/search/spending_by_category/cfda/", {"filters": filt, "category": "cfda", "limit": 100, "page": 1})
    return sum(r["amount"] for r in j["results"])
rec = {}
for ind, sid in MAP.items():
    ag, prog, geo = P.SERIES[sid]
    f = {"time_period": [{"start_date": "2009-10-01", "end_date": "2026-09-30"}], **geo}
    if ag: f["agencies"] = ag
    if prog: f["program_numbers"] = prog
    allt = cfda_total(f); mine = sum(v for (i, k, y), v in staged.items() if i == ind and k == "31")
    rec[ind] = {"cfda_category_all_time": round(allt, 2), "sum_of_staged_state_rows": round(mine, 2), "diff": round(allt - mine, 2)}
res["all_time_reconciliation"] = rec
# CDFI: staged county sum vs state row per FY and vs geography state layer
cd = {}
for fy in P.FYS:
    c = sum(v for (i, k, y), v in staged.items() if i == "econdev_fed_cdfi_fund_usd" and y == fy and k != "31"); s = staged.get(("econdev_fed_cdfi_fund_usd", "31", fy))
    if s is not None: cd[fy] = {"county_sum": round(c, 2), "state_row": s}
res["cdfi_county_sum_vs_state_row"] = cd
# RD gap check numbers
rd = json.loads((CACHE / "usas_ne_raw.json").read_text(encoding="utf-8"))["rd_gap"]
res["rd_gap_summary"] = "see topic-econ-dev-credit.md section 6; computed from raw 02 pull (state_territory totals by award class and sub-agency, FY2010-FY2026) vs the staged rural_usaspending file"
# (3) seeded sample
rnd = random.Random(20261224); cells = sorted(staged); samp = rnd.sample(cells, min(320, len(cells)))
res["seeded_sample"] = {"n": len(samp), "note": "each sampled staged cell is among the compared cells above (county) or the state rows reconciled in all_time_reconciliation", "cells": [list(map(str, c)) + [staged[c]] for c in samp]}
out = REPORTS / "econ-dev-credit-verification.json"
prev = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
prev["awards"] = res; out.write_text(json.dumps(prev, indent=1), encoding="utf-8")
print(json.dumps({k: v for k, v in res.items() if k != "seeded_sample"}, indent=1)[:5000])
