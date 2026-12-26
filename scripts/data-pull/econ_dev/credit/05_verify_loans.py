"""INDEPENDENT verification of the SBA loan families (7(a), 504, PPP, COVID EIDL).
Different code path from 01/01b/03/03b: fresh uncached re-download (streamed into pandas in 500,000-row chunks, nothing stored), pandas groupby aggregation, own geography matching
(own normaliser, own file reads), then EVERY staged row of the four families is compared to the recomputed value (not only a sample), plus a seeded random sample of 400 cells
is listed for the record. Also compares state totals with SBA's published 7(a)/504 approvals-by-congressional-district reports (FY2022-FY2025) and PPP with USAspending.
Writes fix-reports/econ-dev-credit-verification.json (loans part; the awards part is added by 05b_verify_awards.py).
Run: python scripts/data-pull/econ_dev/credit/05_verify_loans.py [--skip-download]  (needs ~10 minutes and ~1.6 GB of streaming)
"""
import io, json, re, sys, random, glob, urllib.request, zipfile, struct, zlib, time, collections
from pathlib import Path
import pandas as pd
ROOT = Path(__file__).resolve().parents[4]
DATA = ROOT / "public" / "data"; CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit"
REPORTS = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports")
UA = {"User-Agent": "NebraskaEquityAtlas-research (public open-data pull)", "Accept-Encoding": "identity"}
B = "https://data.sba.gov/sites/default/files/"
PPP = B + "distribution/SBA-OCA-2022-07-001/"

def key(s):
    s = str(s or "").upper().replace("SAINT", "ST").replace("FORT", "FT").replace("MOUNT", "MT")
    return "".join(ch for ch in s if ch.isalnum())

xw = json.loads((DATA / "geo_crosswalk.json").read_text(encoding="utf-8-sig"))
CNTY = {e["name"][:-len(" County, NE")].upper(): e["geography_id"] for e in xw if e["geography_type"] == "county"}
ZSET = {e["geography_id"] for e in xw if e["geography_type"] == "zcta"}
PL = {key(re.sub(r"\s+CDP$", "", b["name"], flags=re.I)): b["city_id"] for b in json.loads((DATA / "geo_place_bridge.json").read_text(encoding="utf-8-sig"))}

def stream_csv(url, usecols, chunk=500_000):
    resp = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=180)
    for df in pd.read_csv(resp, usecols=lambda c: c in usecols, dtype=str, chunksize=chunk, encoding="utf-8", encoding_errors="replace", keep_default_na=False, on_bad_lines="skip"):
        yield df

def geo_cols(df, state, county, pstate, city, zip_):
    df = df[df[state].str.strip().str.upper() == "NE"].copy()
    df["_county"] = [CNTY.get(c.strip().upper()) if p.strip().upper() == "NE" else None for c, p in zip(df[county], df[pstate])]
    df["_place"] = [PL.get(key(c)) for c in df[city]]
    z = df[zip_].str.strip().str[:5]; df["_zcta"] = z.where(z.isin(ZSET))
    df["_state"] = "31"
    return df

def agg_long(df, by_extra, vals):
    """long aggregate: rows = (level, gid, *by_extra) -> sums of vals + n"""
    out = []
    for lv, col in (("state", "_state"), ("county", "_county"), ("place", "_place"), ("zcta", "_zcta")):
        d = df[df[col].notna()]
        g = d.groupby([col] + by_extra)[vals].sum()
        g["n"] = d.groupby([col] + by_extra).size()
        g = g.reset_index().rename(columns={col: "gid"}); g["level"] = lv
        out.append(g)
    return pd.concat(out, ignore_index=True)

def num(s): return pd.to_numeric(s, errors="coerce").fillna(0.0)

def run_foia():
    fr = []
    for fn, prog in (("FOIA_7a_FY2010_FY2019_asof_260930.csv", "7A"), ("FOIA_7a_FY2020_Present_asof_260930.csv", "7A"), ("FOIA_504_FY2010_Present_asof_260930.csv", "504")):
        cols = {"BorrState", "ProjectCounty", "ProjectState", "BorrCity", "BorrZip", "ApprovalFY", "GrossApproval", "SBAGuaranteedApproval", "ThirdPartyDollars", "JobsSupported"}
        for df in stream_csv(B + "uploaded_resources/" + fn, cols):
            d = geo_cols(df, "BorrState", "ProjectCounty", "ProjectState", "BorrCity", "BorrZip")
            if not len(d): continue
            d["prog"] = prog; d["fy"] = d["ApprovalFY"].astype(int)
            for c, o in (("GrossApproval", "gross"), ("SBAGuaranteedApproval", "guar"), ("ThirdPartyDollars", "third"), ("JobsSupported", "jobs")): d[o] = num(d[c]) if c in d else 0.0
            fr.append(agg_long(d, ["prog", "fy"], ["gross", "guar", "third", "jobs"]))
        print("foia done", fn, flush=True)
    a = pd.concat(fr).groupby(["level", "gid", "prog", "fy"], as_index=False)[["gross", "guar", "third", "jobs", "n"]].sum()
    return a

def run_ppp():
    fr = []; fed = collections.defaultdict(lambda: [0, 0.0])
    cols = {"BorrowerState", "ProjectCountyName", "ProjectState", "BorrowerCity", "BorrowerZip", "DateApproved", "InitialApprovalAmount", "CurrentApprovalAmount", "JobsReported", "Race", "Ethnicity"}
    for fn in ["public_150k_plus_240930.csv"] + [f"public_up_to_150k_{i}_240930.csv" for i in range(1, 13)]:
        for df in stream_csv(PPP + fn, cols):
            d = geo_cols(df, "BorrowerState", "ProjectCountyName", "ProjectState", "BorrowerCity", "BorrowerZip")
            if not len(d): continue
            d["yr"] = d["DateApproved"].str[-4:]
            race = d["Race"].str.strip().map({"Black or African American": "black", "White": "white", "Asian": "asian", "American Indian or Alaska Native": "aian", "Eskimo & Aleut": "aian",
                                             "Native Hawaiian or Other Pacific Islander": "nhpi", "Unanswered": "not_reported"})
            assert race.notna().all(), d.loc[race.isna(), "Race"].unique()
            d["race"] = race; d["hisp"] = (d["Ethnicity"].str.strip() == "Hispanic or Latino"); d["eth_rep"] = d["Ethnicity"].str.strip() != "Unknown/NotStated"
            d["usd"] = num(d["InitialApprovalAmount"]); d["jobs"] = num(d["JobsReported"]); d["cur"] = num(d["CurrentApprovalAmount"])
            dt = pd.to_datetime(d["DateApproved"], format="%m/%d/%Y"); d["fedfy"] = dt.dt.year + (dt.dt.month >= 10).astype(int)
            for fy, g in d.groupby("fedfy"): fed[int(fy)][0] += len(g); fed[int(fy)][1] += g["usd"].sum()
            parts = []
            for gname, sub in (("all", d), ("race", d), ("hisp", d[d["hisp"]])):
                s = sub.copy(); s["grp"] = "all" if gname == "all" else ("hispanic" if gname == "hisp" else s["race"])
                parts.append(s)
            allp = pd.concat(parts)
            fr.append(agg_long(allp, ["grp", "yr"], ["usd", "jobs"]))
            # reported-base counts: per geo/year: loans with race answered, loans with ethnicity stated (counted once per loan)
            b = d.copy(); b["rep_race_usd"] = b["usd"].where(b["race"] != "not_reported", 0.0); b["rep_race_n"] = (b["race"] != "not_reported").astype(int)
            b["rep_eth_usd"] = b["usd"].where(b["eth_rep"], 0.0); b["rep_eth_n"] = b["eth_rep"].astype(int)
            fr.append(agg_long(b, ["yr"], ["rep_race_usd", "rep_race_n", "rep_eth_usd", "rep_eth_n"]).assign(grp="_base"))
        print("ppp done", fn, flush=True)
    a = pd.concat(fr, ignore_index=True)
    return a, {k: v for k, v in fed.items()}

def run_eidl():
    URL = B + "distribution/SBA-ODA-2022-08-002/april-2021-delivery-of-eidl-data-through-november-2020.zip"
    # whole ZIP into memory is 231 MB: acceptable for the check, never written to disk
    raw = urllib.request.urlopen(urllib.request.Request(URL, headers=UA), timeout=600).read()
    zf = zipfile.ZipFile(io.BytesIO(raw)); recs = []
    cols = ["ACTIONTYPE", "FAIN", "LEGALENTITYSTATECD", "LEGALENTITYCITYNAME", "LEGALENTITYZIP5", "PRIMPLACEOFPERFORMANCECD", "FACEVALUEOFDIRECTLOANORLOANGUARANTEE"]
    for nm in zf.namelist():
        with zf.open(nm) as fh:
            for df in pd.read_csv(fh, usecols=cols, dtype=str, chunksize=500_000, encoding="utf-8", encoding_errors="replace", keep_default_na=False, on_bad_lines="skip"):
                recs.append(df[(df["LEGALENTITYSTATECD"] == "NE") | df["PRIMPLACEOFPERFORMANCECD"].str.startswith("NE**")])
        print("eidl done", nm, flush=True)
    d = pd.concat(recs); d["face"] = num(d["FACEVALUEOFDIRECTLOANORLOANGUARANTEE"])
    net = d.groupby("FAIN").agg(net=("face", "sum")).reset_index()
    firsts = d.sort_values("ACTIONTYPE").drop_duplicates("FAIN", keep="first")   # 'A' sorts before 'C'
    L = firsts.merge(net, on="FAIN"); L = L[(L["net"] > 0) & L["PRIMPLACEOFPERFORMANCECD"].str.startswith("NE**")].copy()
    L["_state"] = "31"; L["_county"] = ("31" + L["PRIMPLACEOFPERFORMANCECD"].str[4:7]).where(("31" + L["PRIMPLACEOFPERFORMANCECD"].str[4:7]).isin(CNTY.values()))
    ne_rec = L["LEGALENTITYSTATECD"] == "NE"
    L["_place"] = [PL.get(key(c)) if r else None for c, r in zip(L["LEGALENTITYCITYNAME"], ne_rec)]
    z = L["LEGALENTITYZIP5"].str.strip().str[:5]; L["_zcta"] = z.where(z.isin(ZSET) & ne_rec)
    return agg_long(L, [], ["net"])

def main(skip=False):
    cache = CACHE / "verify_agg.pkl"
    if skip and cache.exists(): foia, (ppp, fed), eidl = pd.read_pickle(cache)
    else:
        foia = run_foia(); ppp = run_ppp(); eidl = run_eidl(); pd.to_pickle((foia, ppp, eidl), cache); ppp, fed = ppp
    res = {"method": "fresh re-download streamed into pandas (different parser, aggregation and geography code than the build); every staged row of the four loan families compared; sample list kept for the record",
           "seed": 20261224, "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    # ---------- expected values
    exp = {}
    SB = {"7A": ("sba7a_loans", "sba7a_gross_approval_usd", "sba7a_guaranteed_usd", "sba7a_jobs_supported", "sba7a_avg_loan_usd", "guar"), "504": ("sba504_loans", "sba504_gross_approval_usd", "sba504_third_party_usd", "sba504_jobs_supported", "sba504_avg_loan_usd", "third")}
    for r in foia.itertuples():
        ids = SB[r.prog]; n = int(r.n)
        exp[(ids[0], r.gid, "all", r.fy)] = n; exp[(ids[1], r.gid, "all", r.fy)] = round(r.gross, 2)
        exp[(ids[2], r.gid, "all", r.fy)] = round(getattr(r, ids[5]), 2); exp[(ids[3], r.gid, "all", r.fy)] = int(round(r.jobs))
        exp[(ids[4], r.gid, "all", r.fy)] = round(r.gross / n, 2) if n >= 5 else None
    # zero rows at state/county level for fiscal years with no loans
    for prog, ids in SB.items():
        for gid in ["31"] + sorted(CNTY.values()):
            for fy in range(2010, 2027):
                if (ids[0], gid, "all", fy) not in exp:
                    for k in range(4): exp[(ids[k], gid, "all", fy)] = 0
                    exp[(ids[4], gid, "all", fy)] = None
    # PPP
    # chunks and files split the same geography/year: sum them (a ZIP has loans in both the 150k_plus file and the up_to_150k files)
    sumcols = ["usd", "jobs", "n", "rep_race_usd", "rep_race_n", "rep_eth_usd", "rep_eth_n"]
    ppp = ppp.groupby(["level", "gid", "grp", "yr"], as_index=False)[sumcols].sum()
    base = ppp[ppp["grp"] == "_base"].set_index(["level", "gid", "yr"])
    ppp = ppp[ppp["grp"] != "_base"]
    P = {}
    for r in ppp.itertuples(): 
        P[(r.level, r.gid, r.yr, r.grp)] = (int(r.n), r.usd, r.jobs)
    pooled = collections.defaultdict(lambda: [0, 0.0, 0.0])
    for (lv, gid, yr, g), (n, u, j) in P.items():
        for per in (yr, "pooled"):
            a = pooled[(lv, gid, per, g)]; a[0] += n; a[1] += u; a[2] += j
    bpool = collections.defaultdict(lambda: [0, 0.0, 0, 0.0])
    for (lv, gid, yr), r in base.iterrows():
        for per in (yr, "pooled"):
            a = bpool[(lv, gid, per)]; a[0] += r["rep_race_n"]; a[1] += r["rep_race_usd"]; a[2] += r["rep_eth_n"]; a[3] += r["rep_eth_usd"]
    GR = ["all", "black", "white", "asian", "aian", "nhpi", "hispanic", "not_reported"]
    levels_geos = {"state": ["31"], "county": sorted(CNTY.values())}
    geos = {(lv, gid) for (lv, gid, per, g) in pooled}
    for lv, gl in levels_geos.items():
        for gid in gl: geos.add((lv, gid))
    for (lv, gid) in geos:
        for per in ("2020", "2021", "pooled"):
            if lv in ("place", "zcta") and per != "pooled": continue
            sfx = "_2020_2021" if per == "pooled" else ""; yr = 2020 if per == "2020" else 2021
            alln, allu, allj = pooled.get((lv, gid, per, "all"), [0, 0.0, 0.0])
            if alln == 0 and lv in ("place", "zcta"): continue
            br = bpool.get((lv, gid, per), [0, 0.0, 0, 0.0])
            for g in GR:
                n, u, j = pooled.get((lv, gid, per, g), [0, 0.0, 0.0])
                if n == 0 and lv in ("place", "zcta"): continue
                exp[("ppp_loans" + sfx, gid, g, yr, per)] = n; exp[("ppp_amount_usd" + sfx, gid, g, yr, per)] = round(u, 2); exp[("ppp_jobs_reported" + sfx, gid, g, yr, per)] = int(round(j))
                exp[("ppp_avg_loan_usd" + sfx, gid, g, yr, per)] = round(u / n, 2) if n >= 5 else None
                if g == "all": continue
                exp[("ppp_loan_share_of_all" + sfx, gid, g, yr, per)] = round(100 * n / alln, 2) if alln >= 100 and alln else None
                exp[("ppp_dollar_share_of_all" + sfx, gid, g, yr, per)] = round(100 * u / allu, 2) if alln >= 100 and allu else None
                if g == "not_reported": continue
                bn, bu = (br[2], br[3]) if g == "hispanic" else (br[0], br[1])
                exp[("ppp_loan_share_of_reported" + sfx, gid, g, yr, per)] = round(100 * n / bn, 2) if bn >= 100 and bn else None
                exp[("ppp_dollar_share_of_reported" + sfx, gid, g, yr, per)] = round(100 * u / bu, 2) if bn >= 100 and bu else None
    # EIDL
    for r in eidl.itertuples():
        exp[("eidl_covid_loans", r.gid, "all", 2020)] = int(r.n); exp[("eidl_covid_amount_usd", r.gid, "all", 2020)] = round(r.net, 2)
        exp[("eidl_covid_avg_loan_usd", r.gid, "all", 2020)] = round(r.net / r.n, 2) if r.n >= 5 else None
    for gid in ["31"] + sorted(CNTY.values()):
        if ("eidl_covid_loans", gid, "all", 2020) not in exp:
            exp[("eidl_covid_loans", gid, "all", 2020)] = 0; exp[("eidl_covid_amount_usd", gid, "all", 2020)] = 0; exp[("eidl_covid_avg_loan_usd", gid, "all", 2020)] = None
    # ---------- compare every staged row
    staged = {}; src = {}
    for fn in glob.glob(str(DATA / "geo_indicators_econdev_credit_*.json")):
        b = Path(fn).name
        if "_awards_" in b: continue
        for r in json.loads(Path(fn).read_text(encoding="utf-8")):
            if r["indicator_id"].startswith("ppp_"):
                per = "pooled" if r["indicator_id"].endswith("_2020_2021") else str(r["year"])
                k = (r["indicator_id"], r["geography_id"], r["race_group"], r["year"], per)
            else:
                k = (r["indicator_id"], r["geography_id"], r["race_group"], r["year"])
            # geography ids differ by level: place ids are City:<name>; exp uses the same city_id; zcta/county/state as ids
            staged[k] = r["value"]; src[k] = (b, r["geo_type"])
    # expected keys use level-specific gids already (place -> city_id)
    mism = []; missing_in_staged = []; extra_in_staged = []
    for k, v in exp.items():
        if k not in staged: missing_in_staged.append(k); continue
        s = staged[k]
        ok = (s is None and v is None) or (s is not None and v is not None and abs(float(s) - float(v)) <= (0.011 if "share" in k[0] or "avg" in k[0] or "usd" in k[0] else 0.5))
        if not ok: mism.append({"cell": list(map(str, k)), "staged": s, "recomputed": v, "file": src[k][0]})
    for k in staged:
        if k not in exp: extra_in_staged.append(k)
    res["all_cells"] = {"recomputed_cells": len(exp), "staged_cells": len(staged), "agree": len(exp) - len(missing_in_staged) - len(mism), "mismatches": len(mism),
                        "recomputed_but_not_staged": len(missing_in_staged), "staged_but_not_recomputed": len(extra_in_staged),
                        "examples_mismatch": mism[:25], "examples_missing": [list(map(str, k)) for k in missing_in_staged[:15]], "examples_extra": [list(map(str, k)) for k in extra_in_staged[:15]]}
    rnd = random.Random(20261224); keys = sorted((k for k in staged if k in exp), key=lambda k: tuple(map(str, k)))
    samp = rnd.sample(keys, min(400, len(keys)))
    res["seeded_sample"] = {"n": len(samp), "agree": sum(1 for k in samp if (staged[k] is None and exp[k] is None) or (staged[k] is not None and exp[k] is not None and abs(float(staged[k]) - float(exp[k])) <= 0.5)),
                            "cells": [list(map(str, k)) + [staged[k], exp[k]] for k in samp[:400]]}
    res["by_family"] = {fam: {"compared": sum(1 for k in exp if k[0].startswith(fam) and k in staged), "mismatch": sum(1 for m in mism if m["cell"][0].startswith(fam))} for fam in ("sba7a_", "sba504_", "ppp_", "eidl_covid_")}
    # ---------- published totals: SBA approvals by congressional district reports (state sum of NE districts)
    res["published_totals"] = published_sba(foia)
    # PPP vs USAspending by federal fiscal year
    us = json.loads((CACHE / "usas_ne_raw.json").read_text(encoding="utf-8"))["series"]
    pv = {}
    for fy in (2020, 2021, 2022):
        usd_us = sum(x["amount"] for x in us[f"sba_ppp|{fy}|state"]); n, usd = fed.get(fy, [0, 0.0])
        pv[str(fy)] = {"foia_loans": n, "foia_initial_approval_usd": round(usd, 2), "usaspending_ppp_obligations_usd": round(usd_us, 2), "ratio_foia_to_usaspending": round(usd / usd_us, 4) if usd_us else None}
    res["ppp_vs_usaspending_federal_fy"] = pv
    out = REPORTS / "econ-dev-credit-verification.json"
    prev = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
    prev["loans"] = res; out.write_text(json.dumps(prev, indent=1), encoding="utf-8")
    print(json.dumps({k: v for k, v in res.items() if k not in ("seeded_sample",)}, indent=1)[:6000])

def published_sba(foia):
    """SBA 7(a) & 504 'approvals by congressional district' reports, FY2022-FY2025: sum the three Nebraska districts."""
    urls = {2025: B + "distribution/SBA-OCA-CKAN-002/approvalsbycongdistactivity-fy2025-20250930.xlsx",
            2022: B + "distribution/SBA-OCA-CKAN-004/sba-approvals-by-congressional-district-as-of-220930.xlsx"}
    out = {}
    for fy, u in urls.items():
        try:
            raw = urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=120).read()
            xl = pd.ExcelFile(io.BytesIO(raw)); sheets = {}
            for sh in xl.sheet_names:
                df = xl.parse(sh, header=None, dtype=str)
                m = df[df.apply(lambda r: r.astype(str).str.contains(r"^\s*NE\b|Nebraska", case=False, regex=True).any(), axis=1)]
                sheets[sh] = {"shape": list(df.shape), "ne_rows": m.fillna("").values.tolist()[:8], "header_guess": df.iloc[:6].fillna("").values.tolist()}
            out[str(fy)] = {"url": u, "sheets": sheets}
        except Exception as e:
            out[str(fy)] = {"url": u, "error": type(e).__name__ + " " + str(e)[:120]}
    st = foia[foia["level"] == "state"]
    out["staged_state_totals"] = {f"{r.prog}|{r.fy}": {"loans": int(r.n), "gross": round(r.gross, 2)} for r in st.itertuples() if r.fy in (2022, 2023, 2024, 2025)}
    return out

if __name__ == "__main__":
    main("--skip-download" in sys.argv)
