"""Build staged rows for COVID-19 EIDL loans (approved 2020-04-02 to 2020-11-14) from the Nebraska rows written by 01b_stream_eidl.py.
Net per loan (FAIN): sum of FACEVALUEOFDIRECTLOANORLOANGUARANTEE over its actions (revisions carry negative changes); a loan counts when its net face value is above 0.
County = primary place of performance county code (NE**###); ZIP and place = recipient address (recipient ZIP5 and city, matched exactly as in _geo.py).
No race in the source. Output: public/data/geo_indicators_econdev_credit_eidl_covid_state_county_place_zcta_2020.json (split by level if over 25 MB).
"""
import json, sys, collections
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _geo as G
from _rows import mk, write_rows, now_iso
ROOT = G.ROOT; CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit"; DATA = ROOT / "public" / "data"
SRC = "U.S. Small Business Administration, COVID-19 EIDL loan actions approved 2020-04-02 to 2020-11-14 (data.sba.gov, delivered April 2021)"
IDS = {"loans": ("eidl_covid_loans", "COVID-19 EIDL loans approved April to November 2020 (SBA, net of cancelled loans)", "count"),
       "usd": ("eidl_covid_amount_usd", "COVID-19 EIDL loan dollars approved April to November 2020 (SBA, face value net of reductions, nominal dollars)", "usd"),
       "avg": ("eidl_covid_avg_loan_usd", "Average COVID-19 EIDL loan size, April to November 2020 approvals (SBA, nominal dollars)", "usd")}

def f(x):
    try: return float(x)
    except (TypeError, ValueError): return 0.0

d = json.loads((CACHE / "sba_ne" / "eidl_covid_ne.json").read_text(encoding="utf-8"))["ne"]
loans = {}
for r in d:
    k = r["FAIN"]; L = loans.setdefault(k, {"net": 0.0, "first": r, "county": None})
    L["net"] += f(r["FACEVALUEOFDIRECTLOANORLOANGUARANTEE"])
    if r["ACTIONTYPE"] == "A": L["first"] = r
audit = collections.Counter()
agg = collections.defaultdict(lambda: {"n": 0, "usd": 0.0}); names = {}
for fain, L in loans.items():
    r = L["first"]
    if L["net"] <= 0: audit["net_zero_or_negative_loans_excluded"] += 1; continue
    if r["LEGALENTITYSTATECD"].strip().upper() != "NE" and not r["PRIMPLACEOFPERFORMANCECD"].upper().startswith("NE"): audit["not_ne"] += 1; continue
    # Nebraska = place of performance in NE (recipient state is NE for 15,090 of 15,095 action rows)
    if not r["PRIMPLACEOFPERFORMANCECD"].upper().startswith("NE**"): audit["pop_not_ne_county"] += 1; continue
    audit["loans"] += 1
    keys = [("state", "31", "Nebraska", None)]
    cid = "31" + r["PRIMPLACEOFPERFORMANCECD"][4:7]
    if cid in G.COUNTY_NAME: keys.append(("county", cid, G.COUNTY_NAME[cid], None))
    else: audit["no_county"] += 1
    if r["LEGALENTITYSTATECD"].strip().upper() == "NE":
        b = G.place_of(r["LEGALENTITYCITYNAME"])
        if b: keys.append(("place", b["city_id"], b["name"], b["place_fips"]))
        else: audit["no_place"] += 1
        z = G.zcta_of(r["LEGALENTITYZIP5"])
        if z: keys.append(("zcta", z, G.ZCTA[z], None))
        else: audit["no_zcta"] += 1
    else: audit["recipient_not_ne_no_place_zip"] += 1
    for lv, gid, gname, pf in keys:
        names[(lv, gid)] = (gname, pf); a = agg[(lv, gid)]; a["n"] += 1; a["usd"] += L["net"]
out = []
geo_list = [("state", "31")] + [("county", c) for c in G.COUNTY_NAME] + sorted((lv, gid) for (lv, gid) in agg if lv in ("place", "zcta"))
for lv, gid in geo_list:
    gname, pf = ("Nebraska", None) if lv == "state" else ((G.COUNTY_NAME[gid], None) if lv == "county" else names[(lv, gid)])
    a = agg.get((lv, gid), {"n": 0, "usd": 0.0}); n = a["n"]
    if n == 0 and lv in ("place", "zcta"): continue
    q = "small_n_1_to_4_loans" if 1 <= n < 5 else "exact_administrative_count"
    def row(k, v, num=None, den=None, sup=False, reason=None):
        ind, label, unit = IDS[k]
        return mk(ind, label, lv, gid, gname, "all", "All", 2020, v, unit, SRC, "COVID-19 EIDL loan actions", "data as of 2020-12-01, delivered 2021-04", num=num, den=den, suppressed=sup,
                  reason=reason, quality=q, period="loans approved 2020-04-02 to 2020-11-14 (not the full EIDL program: later approvals are not in this file)", place_fips=pf)
    out += [row("loans", n), row("usd", a["usd"])]
    if n >= 5: out.append(row("avg", a["usd"] / n, num=round(a["usd"], 2), den=n))
    else: out.append(row("avg", None, num=round(a["usd"], 2) if n else None, den=n, sup=True, reason="small_n_lt5" if n else "no_loans"))
written = {}
for lvgrp, levels in (("state_county", ("state", "county")), ("place", ("place",)), ("zcta", ("zcta",))):
    part = [r for r in out if r["geo_type"] in levels]
    fn = f"geo_indicators_econdev_credit_eidl_covid_{lvgrp}_2020.json"; written[fn] = (len(part), write_rows(DATA / fn, part))
print(written, dict(audit))
agg_dump = {"|".join(k): v for k, v in agg.items()}
(CACHE / "eidl_aggregates.json").write_text(json.dumps({"audit": dict(audit), "agg": agg_dump, "n_fain_total": len(loans)}), encoding="utf-8")
