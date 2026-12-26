"""Federal award dollars by Nebraska county and federal fiscal year (FY2010-FY2026) from the open USAspending API v2 (no key, no agreement).

Primary path: POST /api/v2/search/spending_by_category/{county|state_territory}/ with filters (time_period = federal fiscal year, award agency or
assistance-listing numbers, place of performance Nebraska; recipient location Nebraska for the CDFI Fund because its awards carry no place of
performance). Amounts are federal OBLIGATIONS in NOMINAL (current-year) dollars; for loans the amount is USAspending's loan face value for the action.
Deobligations are negative, so a cell can be negative or zero; values are kept as published, never floored.
USAspending has no race of recipient.
Writes raw per-series results to scripts/data-pull/.cache/econ_dev/credit/usas_ne_raw.json (the staging builder 04_build_awards.py turns it into rows).
Also runs the USDA Rural Development gap check (award types and years outside the staged rural_usaspending_* file).
Run: python scripts/data-pull/econ_dev/credit/02_pull_usaspending.py
"""
import json, sys, datetime
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _usas as U

ROOT = U.ROOT
OUT = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit" / "usas_ne_raw.json"
FYS = list(range(2010, 2027))
NE_POP = {"place_of_performance_locations": [{"country": "USA", "state": "NE"}]}
NE_REC = {"recipient_locations": [{"country": "USA", "state": "NE"}]}
SBA = {"type": "awarding", "tier": "toptier", "name": "Small Business Administration"}
EDA = {"type": "awarding", "tier": "subtier", "name": "Economic Development Administration", "toptier_name": "Department of Commerce"}
CDFI = {"type": "awarding", "tier": "subtier", "name": "Community Development Financial Institutions Fund", "toptier_name": "Department of the Treasury"}
MBDA = {"type": "awarding", "tier": "subtier", "name": "Minority Business Development Agency", "toptier_name": "Department of Commerce"}
SBA_ASSIST = ["59.037", "59.043", "59.044", "59.007", "59.050", "59.058", "59.061", "59.065", "59.076"]
SERIES = {   # id -> (agency filter, program_numbers, geography basis, label stub)
    "eda": ([EDA], None, NE_POP),
    "sba_assist": ([SBA], SBA_ASSIST, NE_POP),
    "sba_eidl_advance": ([SBA], ["59.072"], NE_POP),
    "sba_svog": ([SBA], ["59.075"], NE_POP),
    "sba_rrf": ([SBA], ["59.078"], NE_POP),
    "sba_ppp": ([SBA], ["59.073"], NE_POP),
    "sba_disaster_loans": ([SBA], ["59.008", "59.063"], NE_POP),
    "cdfi_fund": ([CDFI], None, NE_REC),
    "mbda": ([MBDA], None, NE_POP),
    "mbda_recipient": ([MBDA], None, NE_REC),
    "ssbci_ta": (None, ["21.031", "21.034"], NE_POP),
}

def filt(spec, fy):
    ag, prog, geo = spec
    f = {"time_period": U.fy_range(fy)}; f.update(geo)
    if ag: f["agencies"] = ag
    if prog: f["program_numbers"] = prog
    return f

def cat(category, f):
    out, page = [], 1
    while True:
        j = U.post(f"/api/v2/search/spending_by_category/{category}/", {"filters": f, "category": category, "limit": 100, "page": page})
        out += [{"code": r.get("code"), "name": r.get("name"), "amount": r.get("amount")} for r in j["results"]]
        if not j["page_metadata"].get("hasNext"): break
        page += 1
    return out

def job(args):
    sid, fy, level = args
    return (sid, fy, level), cat("county" if level == "county" else "state_territory", filt(SERIES[sid], fy))

# USDA RD gap check: staged file covers sub-agencies RHS/RUS/RBCS, award types 02-05 (grants) and 07-08 (loans), FY2010-FY2025.
RD = [("rhs", "Rural Housing Service"), ("rus", "Rural Utilities Service"), ("rbcs", "Rural Business-Cooperative Service"), ("rbcs_nohyphen", "Rural Business Cooperative Service")]
RD_CLASSES = {"grants_02_05": ["02", "03", "04", "05"], "loans_07_08": ["07", "08"], "direct_payment_06_10": ["06", "10"], "insurance_09": ["09"], "other_11": ["11"], "contracts_A_D": ["A", "B", "C", "D"]}
def rd_job(args):
    ak, an, cls, fy = args
    f = {"time_period": U.fy_range(fy), "award_type_codes": RD_CLASSES[cls], **NE_POP,
         "agencies": [{"type": "awarding", "tier": "subtier", "name": an, "toptier_name": "Department of Agriculture"}]}
    return (ak, cls, fy), cat("state_territory", f)

if __name__ == "__main__":
    jobs = [(s, fy, lv) for s in SERIES for fy in FYS for lv in ("county", "state")]
    res = {}
    with ThreadPoolExecutor(3) as ex:
        for i, (k, v) in enumerate(ex.map(job, jobs)):
            res[f"{k[0]}|{k[1]}|{k[2]}"] = v
            if i % 25 == 0: print("pulled", i, "/", len(jobs), flush=True)
    rd_jobs = [(a, n, c, fy) for a, n in RD for c in RD_CLASSES for fy in range(2010, 2027)]
    rd = {}
    with ThreadPoolExecutor(3) as ex:
        for i, (k, v) in enumerate(ex.map(rd_job, rd_jobs)):
            rd[f"{k[0]}|{k[1]}|{k[2]}"] = v
            if i % 40 == 0: print("rd pulled", i, "/", len(rd_jobs), flush=True)
    OUT.write_text(json.dumps({"pulled_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "series": res, "rd_gap": rd}), encoding="utf-8")
    print("wrote", OUT)
