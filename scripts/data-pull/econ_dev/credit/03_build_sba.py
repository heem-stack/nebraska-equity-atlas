"""Build staged rows from the Nebraska-only SBA loan rows written by 01_stream_sba.py.

Outputs (public/data, written only by this script):
  geo_indicators_econdev_credit_sba_loans_state_county_place_zcta_2010_2026.json   SBA 7(a) and 504 loans, federal fiscal years 2010-2026 (race 'all' only: the FOIA files carry no borrower race)
  geo_indicators_econdev_credit_ppp_state_county_place_zcta_2020_2021.json         Paycheck Protection Program loans by borrower race, approval years 2020 and 2021 (+ pooled)
Plus scripts/data-pull/.cache/econ_dev/credit/sba_aggregates.json (the unrounded aggregates the verifier compares) and the placement audit.

Placement rule (same for both programs): a loan is a Nebraska loan when the BORROWER address state is NE. County = the project county reported by SBA when the
project state is NE (PPP: ProjectCountyName). Place = borrower city matched exactly (normalised) to a site place; ZIP = first 5 digits of the borrower ZIP matched to a site ZCTA id.
Loans whose borrower city / ZIP do not match a site geography are counted at state (and county) level only and listed in the placement audit.
Disclosure and reliability rule: loan-level records are public, so counts, dollars and jobs are published for every cell with at least 1 loan (flag small_n for 1-4 loans).
Means (average loan) need at least 5 loans; shares need a base of at least 100 loans (project standard, docs/data-standard.md section 6); otherwise value null + reason.
"""
import json, sys, glob, collections
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import _geo as G
from _rows import mk, write_rows, now_iso

ROOT = G.ROOT
SRC = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit" / "sba_ne"
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit"
DATA = ROOT / "public" / "data"
SBA_YEARS = list(range(2010, 2027))
SRC_SBA = "U.S. Small Business Administration, 7(a) and 504 FOIA loan data (data.sba.gov), as of 2026-09-30"
SRC_PPP = "U.S. Small Business Administration, Paycheck Protection Program (PPP) FOIA loan data (data.sba.gov), as of 2024-09-30"

def f(x):
    try: return float(x)
    except (TypeError, ValueError): return 0.0

def geos(r, state_key="BorrowerState"):
    return None

def place_keys(state, county_name, proj_state, city, zip_):
    out = [("state", "31", "Nebraska", None)]
    cid = G.county_of(county_name) if proj_state == "NE" else None
    if cid: out.append(("county", cid, G.COUNTY_NAME[cid], None))
    b = G.place_of(city)
    if b: out.append(("place", b["city_id"], b["name"], b["place_fips"]))
    z = G.zcta_of(zip_)
    if z: out.append(("zcta", z, G.ZCTA[z], None))
    return out

# ---------------------------------------------------------------- 7(a) / 504
def load_foia():
    rows = []
    for fn in ("foia7a_fy2010_2019", "foia7a_fy2020_present", "foia504_fy2010_present"):
        rows += json.loads((SRC / f"{fn}.ne.json").read_text(encoding="utf-8"))["ne"]
    return [r for r in rows if r["BorrState"].strip().upper() == "NE"]

SBA_IDS = {
 "7A": {"loans": ("sba7a_loans", "SBA 7(a) loans approved (federal fiscal year)", "count"),
        "gross": ("sba7a_gross_approval_usd", "SBA 7(a) loan dollars approved (gross approval, nominal dollars, federal fiscal year)", "usd"),
        "guar": ("sba7a_guaranteed_usd", "SBA 7(a) guaranteed dollars approved (SBA guaranty, nominal dollars, federal fiscal year)", "usd"),
        "jobs": ("sba7a_jobs_supported", "Jobs supported by SBA 7(a) loans (created plus retained, lender-reported)", "count"),
        "avg": ("sba7a_avg_loan_usd", "Average SBA 7(a) loan size (gross approval per loan, nominal dollars)", "usd")},
 "504": {"loans": ("sba504_loans", "SBA 504 loans approved (federal fiscal year)", "count"),
         "gross": ("sba504_gross_approval_usd", "SBA 504 loan dollars approved (SBA/CDC debenture share, nominal dollars, federal fiscal year)", "usd"),
         "third": ("sba504_third_party_usd", "SBA 504 third-party lender dollars (private lender share of 504 projects, nominal dollars)", "usd"),
         "jobs": ("sba504_jobs_supported", "Jobs supported by SBA 504 loans (created plus retained, lender-reported)", "count"),
         "avg": ("sba504_avg_loan_usd", "Average SBA 504 loan size (SBA/CDC debenture per loan, nominal dollars)", "usd")},
}

def build_sba():
    loans = load_foia()
    agg = collections.defaultdict(lambda: collections.defaultdict(lambda: {"n": 0, "gross": 0.0, "guar": 0.0, "third": 0.0, "jobs": 0.0}))
    names = {}
    audit = collections.Counter(); unmatched_city = collections.Counter(); unmatched_zip = collections.Counter()
    for r in loans:
        prog = "504" if r["Program"].strip() == "504" else "7A"
        fy = int(r["ApprovalFY"])
        if fy not in SBA_YEARS: audit["fy_out_of_range"] += 1; continue
        ks = place_keys(r["BorrState"], r["ProjectCounty"], r["ProjectState"].strip().upper(), r["BorrCity"], r["BorrZip"])
        audit["loans"] += 1
        levels = {k[0] for k in ks}
        if "place" not in levels: audit["no_place"] += 1; unmatched_city[r["BorrCity"].strip().upper()] += 1
        if "zcta" not in levels: audit["no_zcta"] += 1; unmatched_zip[r["BorrZip"][:5]] += 1
        if "county" not in levels: audit["no_county"] += 1
        for lv, gid, gname, pf in ks:
            names[(lv, gid)] = (gname, pf)
            a = agg[(prog, lv, gid)][fy]
            a["n"] += 1; a["gross"] += f(r["GrossApproval"]); a["guar"] += f(r["SBAGuaranteedApproval"]); a["third"] += f(r["ThirdPartyDollars"]); a["jobs"] += f(r["JobsSupported"])
    out = []
    xw_counties = list(G.COUNTY_NAME.items())
    for prog, ids in SBA_IDS.items():
        geo_list = [("state", "31")] + [("county", c) for c, _ in xw_counties]
        placed = sorted({(lv, gid) for (p, lv, gid) in agg if p == prog and lv in ("place", "zcta")})
        for lv, gid in geo_list + placed:
            if lv == "state": gname, pf = "Nebraska", None
            elif lv == "county": gname, pf = G.COUNTY_NAME[gid], None
            else: gname, pf = names[(lv, gid)]
            for fy in SBA_YEARS:
                a = agg.get((prog, lv, gid), {}).get(fy, {"n": 0, "gross": 0.0, "guar": 0.0, "third": 0.0, "jobs": 0.0})
                n = a["n"]
                if n == 0 and lv in ("place", "zcta"): continue     # below county only cells with at least 1 loan are emitted (no row = no loan recorded; see ledger)
                q = "small_n_1_to_4_loans" if 1 <= n < 5 else "exact_administrative_count"
                def row(key, value, num=None, den=None, suppressed=False, reason=None, quality=None):
                    ind, label, unit = ids[key]
                    return mk(ind, label, lv, gid, gname, "all", "All", fy, value, unit, SRC_SBA, "FOIA " + prog, "FY" + str(fy) + " approvals, file as of 2026-09-30",
                              num=num, den=den, suppressed=suppressed, reason=reason, quality=quality or q, period=f"federal fiscal year {fy - 1}-10-01 to {fy}-09-30", place_fips=pf)
                out.append(row("loans", n))
                out.append(row("gross", a["gross"]))
                if prog == "7A": out.append(row("guar", a["guar"]))
                else: out.append(row("third", a["third"]))
                out.append(row("jobs", a["jobs"], quality="lender_reported_jobs_not_audited_by_SBA"))
                if n >= 5: out.append(row("avg", a["gross"] / n, num=round(a["gross"], 2), den=n))
                elif n >= 1 or lv in ("state", "county"):
                    out.append(row("avg", None, num=round(a["gross"], 2) if n else None, den=n, suppressed=True, reason="small_n_lt5" if n else "no_loans"))
    return out, agg, audit, unmatched_city, unmatched_zip

# ---------------------------------------------------------------- PPP
RACE_MAP = {"Black or African American": "black", "White": "white", "Asian": "asian", "American Indian or Alaska Native": "aian", "Eskimo & Aleut": "aian",
            "Native Hawaiian or Other Pacific Islander": "nhpi", "Unanswered": "not_reported"}
RLABEL = {"all": "All", "black": "Black", "white": "White", "asian": "Asian", "aian": "AIAN", "nhpi": "NHPI", "hispanic": "Hispanic/Latino", "not_reported": "Unreported"}
GROUPS = ["all", "black", "white", "asian", "aian", "nhpi", "hispanic", "not_reported"]
PERIODS = [("2020", 2020), ("2021", 2021), ("pooled", 2021)]

def ppp_ids(pooled):
    sfx = "_2020_2021" if pooled else ""
    per = "2020-2021 combined" if pooled else "approval year"
    return {
     "loans": ("ppp_loans" + sfx, f"PPP loans approved by borrower race (SBA, {per})", "count"),
     "usd": ("ppp_amount_usd" + sfx, f"PPP loan dollars approved by borrower race (SBA, nominal dollars, {per})", "usd"),
     "jobs": ("ppp_jobs_reported" + sfx, f"Jobs reported on PPP loans by borrower race (SBA, {per})", "count"),
     "avg": ("ppp_avg_loan_usd" + sfx, f"Average PPP loan size by borrower race (SBA, nominal dollars, {per})", "usd"),
     "lshare": ("ppp_loan_share_of_all" + sfx, f"Share of all PPP loans by borrower race, race not reported kept in the base (SBA, {per})", "percent_0_100"),
     "dshare": ("ppp_dollar_share_of_all" + sfx, f"Share of all PPP dollars by borrower race, race not reported kept in the base (SBA, {per})", "percent_0_100"),
     "lshare_rep": ("ppp_loan_share_of_reported" + sfx, f"Share of PPP loans by borrower race among loans with race or ethnicity reported (SBA, {per})", "percent_0_100"),
     "dshare_rep": ("ppp_dollar_share_of_reported" + sfx, f"Share of PPP dollars by borrower race among loans with race or ethnicity reported (SBA, {per})", "percent_0_100"),
    }

def build_ppp():
    loans = []
    for fn in sorted(glob.glob(str(SRC / "ppp_*.ne.json"))):
        loans += json.loads(Path(fn).read_text(encoding="utf-8"))["ne"]
    loans = [r for r in loans if r["BorrowerState"].strip().upper() == "NE"]
    # agg[(lv,gid)][period][group] = {n, usd, jobs, rep_n, rep_usd}; rep_* = loans/dollars where race (or ethnicity for hispanic) is reported
    agg = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(lambda: {"n": 0, "usd": 0.0, "jobs": 0.0})))
    tot_rep = collections.defaultdict(lambda: collections.defaultdict(lambda: {"race_n": 0, "race_usd": 0.0, "eth_n": 0, "eth_usd": 0.0}))
    names = {}; audit = collections.Counter(); unmatched_city = collections.Counter(); unmatched_zip = collections.Counter(); unknown_race = collections.Counter()
    for r in loans:
        yr = r["DateApproved"][-4:]
        if yr not in ("2020", "2021"): audit["year_out_of_range"] += 1; continue
        race = RACE_MAP.get(r["Race"].strip())
        if race is None: unknown_race[r["Race"]] += 1; race = "other"
        hisp = r["Ethnicity"].strip() == "Hispanic or Latino"
        eth_rep = r["Ethnicity"].strip() != "Unknown/NotStated"
        usd = f(r["InitialApprovalAmount"]); jobs = f(r["JobsReported"])
        ks = place_keys(r["BorrowerState"], r["ProjectCountyName"], r["ProjectState"].strip().upper(), r["BorrowerCity"], r["BorrowerZip"])
        audit["loans"] += 1
        lvset = {k[0] for k in ks}
        if "place" not in lvset: audit["no_place"] += 1; unmatched_city[r["BorrowerCity"].strip().upper()] += 1
        if "zcta" not in lvset: audit["no_zcta"] += 1; unmatched_zip[r["BorrowerZip"][:5]] += 1
        if "county" not in lvset: audit["no_county"] += 1
        groups = ["all", race] + (["hispanic"] if hisp else [])
        for lv, gid, gname, pf in ks:
            names[(lv, gid)] = (gname, pf)
            for per in (yr, "pooled"):
                for g in groups:
                    a = agg[(lv, gid)][per][g]; a["n"] += 1; a["usd"] += usd; a["jobs"] += jobs
                t = tot_rep[(lv, gid)][per]
                if race != "not_reported": t["race_n"] += 1; t["race_usd"] += usd
                if eth_rep: t["eth_n"] += 1; t["eth_usd"] += usd
    out = []
    SRCT = "FOIA PPP"
    geo_list = [("state", "31")] + [("county", c) for c in G.COUNTY_NAME] + sorted(k for k in agg if k[0] in ("place", "zcta"))
    geo_list = [("state", "31")] + [("county", c) for c in G.COUNTY_NAME] + sorted((lv, gid) for (lv, gid) in agg if lv in ("place", "zcta"))
    for lv, gid in geo_list:
        if lv == "state": gname, pf = "Nebraska", None
        elif lv == "county": gname, pf = G.COUNTY_NAME[gid], None
        else: gname, pf = names[(lv, gid)]
        for per, year in PERIODS:
            pooled = per == "pooled"
            if lv in ("place", "zcta") and not pooled: continue      # per-year cells are too thin below county: pooled series only
            ids = ppp_ids(pooled)
            period = "2020-04-03 to 2021-12-31 (all PPP draws approved 2020-2021)" if pooled else f"calendar year {per} (loan approval date)"
            vint = "file as of 2024-09-30"
            A = agg.get((lv, gid), {}).get(per, {})
            allg = A.get("all", {"n": 0, "usd": 0.0, "jobs": 0.0})
            T = tot_rep.get((lv, gid), {}).get(per, {"race_n": 0, "race_usd": 0.0, "eth_n": 0, "eth_usd": 0.0})
            if allg["n"] == 0 and lv in ("place", "zcta"): continue
            for g in GROUPS:
                a = A.get(g, {"n": 0, "usd": 0.0, "jobs": 0.0}); n = a["n"]
                if n == 0 and lv in ("place", "zcta"): continue
                rl = RLABEL[g]
                q = ("small_n_1_to_4_loans" if 1 <= n < 5 else "exact_administrative_count") if g in ("all",) else \
                    ("small_n_1_to_4_loans;race_self_reported_optional_lower_bound" if 1 <= n < 5 else "race_self_reported_optional_lower_bound")
                def row(k, value, num=None, den=None, suppressed=False, reason=None, quality=None):
                    ind, label, unit = ids[k]
                    return mk(ind, label, lv, gid, gname, g, rl, year, value, unit, SRC_PPP, SRCT, vint, num=num, den=den, suppressed=suppressed, reason=reason,
                              quality=quality or q, period=period, place_fips=pf)
                out.append(row("loans", n)); out.append(row("usd", a["usd"])); out.append(row("jobs", a["jobs"], quality=(q + ";jobs_self_reported_by_lender")))
                if n >= 5: out.append(row("avg", a["usd"] / n, num=round(a["usd"], 2), den=n))
                else: out.append(row("avg", None, num=round(a["usd"], 2) if n else None, den=n, suppressed=True, reason="small_n_lt5" if n else "no_loans"))
                if g == "all": continue
                N = allg["n"]
                for kind, (num, den_) in (("lshare", (n, N)), ("dshare", (a["usd"], allg["usd"]))):
                    if N >= 100 and den_: out.append(row(kind, 100.0 * num / den_, num=round(num, 2), den=round(den_, 2)))
                    else: out.append(row(kind, None, num=round(num, 2), den=round(den_, 2), suppressed=True, reason="small_denominator" if N else "no_loans"))
                if g == "not_reported": continue
                base_n = T["eth_n"] if g == "hispanic" else T["race_n"]
                base_usd = T["eth_usd"] if g == "hispanic" else T["race_usd"]
                for kind, (num, den_) in (("lshare_rep", (n, base_n)), ("dshare_rep", (a["usd"], base_usd))):
                    if base_n >= 100 and den_: out.append(row(kind, 100.0 * num / den_, num=round(num, 2), den=round(den_, 2)))
                    else: out.append(row(kind, None, num=round(num, 2), den=round(den_, 2), suppressed=True, reason="small_denominator"))
    return out, agg, audit, unmatched_city, unmatched_zip, unknown_race

if __name__ == "__main__":
    sba_rows, sba_agg, a1, c1, z1 = build_sba()
    ppp_rows, ppp_agg, a2, c2, z2, ur = build_ppp()
    written = {}
    for tag, rows, yrs in (("sba_loans", sba_rows, "2010_2026"), ("ppp", ppp_rows, "2020_2021")):
        for lvgrp, levels in (("state_county", ("state", "county")), ("place", ("place",)), ("zcta", ("zcta",))):
            part = [r for r in rows if r["geo_type"] in levels]
            if not part: continue
            fn = f"geo_indicators_econdev_credit_{tag}_{lvgrp}_{yrs}.json"
            written[fn] = (len(part), write_rows(DATA / fn, part))
    print("written", written)
    print("sba audit", dict(a1), "ppp audit", dict(a2), "unknown race labels", dict(ur))
    aud = {"built_at": now_iso(), "sba": {"counts": dict(a1), "unmatched_city_top": c1.most_common(40), "unmatched_zip": z1.most_common(30)},
           "ppp": {"counts": dict(a2), "unmatched_city_top": c2.most_common(60), "unmatched_zip": z2.most_common(30), "unknown_race_labels": dict(ur)}}
    (CACHE / "placement_audit.json").write_text(json.dumps(aud, indent=1), encoding="utf-8")
    # unrounded aggregates for the verifier
    def dump(agg, keyf):
        return {"|".join(map(str, keyf(k, per, g))): v for k, d in agg.items() for per, gs in d.items() for g, v in (gs.items() if isinstance(gs, dict) and gs and isinstance(next(iter(gs.values())), dict) else [("", gs)])}
    ids1 = {"|".join(map(str, k)): {str(fy): v for fy, v in d.items()} for k, d in sba_agg.items()}
    ids2 = {"|".join(k): {per: {g: v for g, v in gs.items()} for per, gs in d.items()} for k, d in ppp_agg.items()}
    (CACHE / "sba_aggregates.json").write_text(json.dumps({"sba": ids1, "ppp": ids2}), encoding="utf-8")
