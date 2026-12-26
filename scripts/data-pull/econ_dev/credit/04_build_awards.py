"""Build staged rows for federal economic-development award dollars (USAspending) from usas_ne_raw.json and usas_ne_raw2.json.
Outputs: public/data/geo_indicators_econdev_credit_awards_state_county_2010_2026.json and ..._awards_rd_gapfill_county_2010_2026.json
Rules: race 'all' (federal award data carry no recipient race); unit usd = federal OBLIGATIONS (loans: face value of the action) in NOMINAL dollars, federal fiscal year (Oct-Sep)
as published, net of de-obligations (a cell can be zero or negative: kept as published, flagged). A county with no recorded award in a fiscal year has NO row (not zero).
The state row is the all-Nebraska total INCLUDING awards with no county recorded, so counties may sum to less than the state row.
"""
import json, sys, datetime
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _geo as G
from _rows import mk, write_rows, now_iso

ROOT = G.ROOT; CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit"; DATA = ROOT / "public" / "data"
R1 = json.loads((CACHE / "usas_ne_raw.json").read_text(encoding="utf-8")); R2 = json.loads((CACHE / "usas_ne_raw2.json").read_text(encoding="utf-8"))
S = R1["series"]; X = R2["res"]
FYS = list(range(2010, 2027))
SRC = "USAspending.gov (federal award obligations by place of performance county, federal fiscal year)"
SRC_REC = "USAspending.gov (federal award obligations by recipient county, federal fiscal year)"
VINT = "pulled " + R1["pulled_at"][:10]

SERIES = {   # id -> (series key in raw, label, source, basis note)
 "econdev_fed_eda_usd": ("eda", "Economic Development Administration awards obligated (federal fiscal year, nominal dollars)", SRC, "pop"),
 "econdev_fed_sba_assist_usd": ("sba_assist", "SBA small business assistance grants obligated: development centers, women's business centers, technical assistance (federal fiscal year, nominal dollars)", SRC, "pop"),
 "econdev_fed_sba_eidl_advance_usd": ("sba_eidl_advance", "SBA COVID-19 EIDL Advance grants obligated (federal fiscal year, nominal dollars)", SRC, "pop"),
 "econdev_fed_sba_svog_usd": ("sba_svog", "SBA Shuttered Venue Operators Grant dollars obligated (federal fiscal year, nominal dollars)", SRC, "pop"),
 "econdev_fed_sba_rrf_usd": ("sba_rrf", "SBA Restaurant Revitalization Fund grants obligated (federal fiscal year, nominal dollars)", SRC, "pop"),
 "econdev_fed_sba_ppp_usd": ("sba_ppp", "SBA Paycheck Protection Program loan dollars as recorded on USAspending (federal fiscal year, loan face value, nominal dollars)", SRC, "pop"),
 "econdev_fed_sba_disaster_loans_usd": ("sba_disaster_loans", "SBA disaster assistance loan dollars as recorded on USAspending (federal fiscal year, loan face value, nominal dollars)", SRC, "pop"),
 "econdev_fed_ssbci_ta_usd": ("ssbci_ta", "Treasury State Small Business Credit Initiative technical assistance grants obligated (federal fiscal year, nominal dollars)", SRC, "pop"),
}
rows = []
def emit(ind, label, source, fy, gid, gname, val, geo_type, extra_note=None):
    q = "net_negative_obligation_deobligations_exceed_new_awards" if val < 0 else ("net_zero_obligation" if val == 0 else "exact_administrative_amount")
    rows.append(mk(ind, label, geo_type, gid, gname, "all", "All", fy, val, "usd", source, "USAspending spending_by_category", VINT, quality=q,
                   period=f"federal fiscal year {fy - 1}-10-01 to {fy}-09-30"))
for ind, (sid, label, source, basis) in SERIES.items():
    for fy in FYS:
        st = S[f"{sid}|{fy}|state"]; ct = S[f"{sid}|{fy}|county"]
        tot = round(sum(x["amount"] for x in st), 2)
        if not st and not ct: continue
        if tot != 0 or ct: emit(ind, label, source, fy, "31", "Nebraska", tot, "state")
        for x in ct:
            if not x["code"]: continue
            gid = "31" + x["code"]
            if gid not in G.COUNTY_NAME: raise SystemExit("unknown county " + gid)
            emit(ind, label, source, fy, gid, G.COUNTY_NAME[gid], round(x["amount"], 2), "county")
# CDFI Fund: recipient county via spending_by_geography
ind = "econdev_fed_cdfi_fund_usd"; label = "CDFI Fund awards to Nebraska recipients obligated by recipient county (federal fiscal year, nominal dollars)"
for fy in FYS:
    ct = X[f"cdfi|{fy}|county"]; st = X[f"cdfi|{fy}|state"]
    if not ct and not st: continue
    emit(ind, label, SRC_REC, fy, "31", "Nebraska", round(sum(x["amount"] for x in st), 2), "state")
    for x in ct:
        gid = x["code"]
        emit(ind, label, SRC_REC, fy, gid, G.COUNTY_NAME[gid], round(x["amount"], 2), "county")
n1 = write_rows(DATA / "geo_indicators_econdev_credit_awards_state_county_2010_2026.json", rows)
print("awards rows", len(rows), n1)
# USDA RD gap-fill: reuse the staged file's ids and labels for FY2026, new id for RHS direct payments
rd_lab = {}
for r in json.loads((DATA / "geo_indicators_rural_usaspending_rd_county_2010_2025.json").read_text(encoding="utf-8")):
    rd_lab[r["indicator_id"]] = (r["indicator"], r["source"])
gap = []
for key, v in X.items():
    if not key.startswith("rd|"): continue
    _, ak, cls, fy = key.split("|"); fy = int(fy)
    if cls == "direct_payments":
        ind = "econdev_fed_rd_rhs_direct_payments_usd"; label = "USDA Rural Housing Service direct payments (rental assistance and similar) awarded in the county (federal fiscal year, dollars)"
        source = "USAspending.gov (USDA Rural Development sub-agency awards by county of performance)"
    else:
        ind = f"rural_usaspending_{ak}_{cls}"; label, source = rd_lab[ind]
    for x in v:
        if not x["code"]: continue
        gid = "31" + x["code"]
        q = "net_negative_obligation_deobligations_exceed_new_awards" if x["amount"] < 0 else "exact_administrative_amount"
        gap.append(mk(ind, label, "county", gid, G.COUNTY_NAME[gid], "all", "All", fy, round(x["amount"], 2), "usd", source, "USAspending spending_by_category", VINT, quality=q,
                      period=f"federal fiscal year {fy - 1}-10-01 to {fy}-09-30"))
n2 = write_rows(DATA / "geo_indicators_econdev_credit_awards_rd_gapfill_county_2010_2026.json", gap)
print("rd gapfill rows", len(gap), n2)
