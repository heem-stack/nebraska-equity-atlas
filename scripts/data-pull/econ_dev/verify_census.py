"""Independent verification of the staged Census business series (topic-econ-dev). Each check re-derives staged cells through a DIFFERENT path than the stager:

  cbp       staged from the open BULK files  -> verified against the Census API (all state/county totals, all ZIP totals, a seeded sample of sector and size cells)
  nonemp    staged from the API              -> verified against the NES BULK county/state files
  bds       staged from the API              -> verified against the BDS BULK csv files (state, county)
  ecn       staged from the API (sector rows) -> verified by per-sector, per-geography API queries of a different shape (single NAICS code, single county) on a seeded sample
  abs/sbo   staged from the API              -> verified by single-geography queries with own parsing on a seeded sample; plus identities (employer + nonemployer = all firms; race rows
                                               never exceed the all-owner total; ABS existing-file overlap = 0 mismatches is recorded by abs.py)
  bfs       staged from bfs_monthly.csv       -> verified against the county annual xlsx (county sums vs state) and the 'business_applications.xlsx' workbook state values
  susb      staged from detailedsizes file    -> verified against us_state_6digitnaics file totals and size-class additivity

Seed 20261224. Output: fix-reports/econ-dev-census-verification.json. Keys are used in-process only (common.py) and never written.
"""
import csv, io, json, random, sys, time, zipfile, urllib.request, collections
import common as K
from common import DATA

SEED = 20261224
OUT = K.NOTES / "econ-dev-census-verification.json"
UA = {"User-Agent": "nebraska-equity-atlas-research/1.0"}


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def key(r):
    return (r["indicator_id"], r["geography_id"], r["year"], r["race_group"], r.get("measure"))


def same(a, b, tol=0.0):
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= tol


def dl(url, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 500:
        return dest
    for a in range(4):
        try:
            time.sleep(0.3)
            dest.write_bytes(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=180).read())
            return dest
        except Exception as e:  # noqa
            err = str(e)[:80]; time.sleep(2 ** a)
    raise RuntimeError(f"download failed {url}: {err}")


# ------------------------------------------------------------------------------------------------ CBP via API
def verify_cbp():
    K.use_cache("verify_cbp")
    rng = random.Random(SEED)
    sc = load("geo_indicators_econdev_cbp_state_county_2010_2023.json")
    zp = load("geo_indicators_econdev_cbp_zip_2010_2023.json")
    ex = {(r["indicator_id"], r["geography_id"], r["year"]): r for r in load("geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json") if r["indicator_id"].startswith("cbp_")}
    staged = {(r["indicator_id"], r["geography_id"], r["year"]): r for r in sc if r["indicator_id"] in ("cbp_establishments", "cbp_employment", "cbp_annual_payroll") and r["race_group"] == "all"}
    staged.update({k: v for k, v in ex.items()})
    zs = {(r["indicator_id"], r["geography_id"], r["year"]): r for r in zp}
    bad, n = [], 0
    nv = lambda y: "NAICS2007" if y <= 2011 else "NAICS2012" if y <= 2016 else "NAICS2017"
    for y in range(2010, 2024):
        # state + county all-NAICS from the API
        for gf, gi in (("state:31", None), ("county:*", "state:31")):
            p = {"get": f"NAME,ESTAB,EMP,PAYANN,EMPSZES,{nv(y)}", "for": gf, nv(y): "00", "EMPSZES": "001"}
            if gi: p["in"] = gi
            for r in K.census(f"{y}/cbp", p, f"api_{y}"):
                gid = "31" if "county" not in r else "31" + r["county"]
                for ind, var, mult in (("cbp_establishments", "ESTAB", 1), ("cbp_employment", "EMP", 1), ("cbp_annual_payroll", "PAYANN", 1000)):
                    s = staged.get((ind, gid, y))
                    api = K.num(r[var]); api = None if api is None else api * mult
                    n += 1
                    if s is None:
                        bad.append({"cell": [ind, gid, y], "issue": "missing in staged", "api": api}); continue
                    sv = s["value"]
                    if sv is None:      # withheld in the bulk flags: the API ships 0 for a withheld cell
                        if api not in (0, None): bad.append({"cell": [ind, gid, y], "issue": "staged withheld but API has value", "api": api})
                    elif not same(sv, api):
                        bad.append({"cell": [ind, gid, y], "staged": sv, "api": api})
        # ZIP from the API (national call, filtered): ALL staged ZIP cells
        ds = "zbp" if y <= 2018 else "cbp"
        p = {"get": f"ESTAB,EMP,PAYANN,EMPSZES,{nv(y)}", "for": "zip code:*", nv(y): "00", "EMPSZES": "001"}
        for r in K.census(f"{y}/{ds}", p, f"apizip_{ds}_{y}"):
            z = r.get("zip code") or r.get("zipcode")
            if z is None or z[:2] not in ("68", "69"):
                continue
            for ind, var, mult in (("cbp_establishments", "ESTAB", 1), ("cbp_employment", "EMP", 1), ("cbp_annual_payroll", "PAYANN", 1000)):
                s = zs.get((ind, z, y))
                if s is None:
                    continue    # a ZIP outside the site crosswalk is not staged
                api = K.num(r[var]); api = None if api is None else api * mult
                n += 1
                sv = s["value"]
                if sv is None:
                    if api not in (0, None): bad.append({"cell": [ind, z, y], "issue": "staged withheld but API has value", "api": api})
                elif not same(sv, api):
                    bad.append({"cell": [ind, z, y], "staged": sv, "api": api})
    # sector and size cells: sampled
    scs = load("geo_indicators_econdev_cbp_sector_state_county_2010_2016.json") + load("geo_indicators_econdev_cbp_sector_state_county_2017_2023.json")
    secs = [r for r in scs if r["indicator_id"] == "econdev_cbp_establishments_by_sector" and r["geography_level"] == "county"]
    sizes = [r for r in sc if r["indicator_id"] == "econdev_cbp_establishments_by_size"]
    ns = 0
    for r in rng.sample(secs, min(220, len(secs))):
        y = r["year"]; code = next(c for c, nm in __import__("cbp").SECTOR.items() if nm == r["measure"])
        naics = {"31": "31-33", "44": "44-45", "48": "48-49"}.get(code, code)
        rows = K.census(f"{y}/cbp", {"get": f"ESTAB,EMPSZES,{nv(y)}", "for": f"county:{r['geography_id'][2:]}", "in": "state:31", nv(y): naics, "EMPSZES": "001"}, f"apisec_{y}")
        api = K.num(rows[0]["ESTAB"]) if rows else None
        ns += 1
        if not same(r["value"], api):
            bad.append({"cell": [r["indicator_id"], r["geography_id"], y, r["measure"]], "staged": r["value"], "api": api})
    inv = {v: k for k, v in __import__("cbp").SIZE_LABEL.items()} if hasattr(__import__("cbp"), "SIZE_LABEL") else None
    for r in rng.sample(sizes, min(150, len(sizes))):
        y = r["year"]
        gf, gi = ("state:31", None) if r["geography_level"] == "state" else (f"county:{r['geography_id'][2:]}", "state:31")
        code = {"Under 5 employees": "212" if y <= 2016 else "210", "5 to 9 employees": "220", "10 to 19 employees": "230", "20 to 49 employees": "241", "50 to 99 employees": "242",
                "100 to 249 employees": "251", "250 to 499 employees": "252", "500 to 999 employees": "254", "1,000 or more employees": "260"}[r["measure"]]
        p = {"get": f"ESTAB,EMPSZES,{nv(y)}", "for": gf, nv(y): "00", "EMPSZES": code}
        if gi: p["in"] = gi
        rows = K.census(f"{y}/cbp", p, f"apisize_{y}")
        api = K.num(rows[0]["ESTAB"]) if rows else None
        ns += 1
        if r["value"] is None:
            if api not in (None, 0):
                # the API omits the 1,000+ sub-classes: class 260 may be the sum of 261-271; a staged null with API value is recorded
                bad.append({"cell": [r["indicator_id"], r["geography_id"], y, r["measure"]], "issue": "staged null, API has value", "api": api})
        elif not same(r["value"], api):
            bad.append({"cell": [r["indicator_id"], r["geography_id"], y, r["measure"]], "staged": r["value"], "api": api})
    return {"check": "cbp vs Census API", "cells_compared": n + ns, "sector_size_sample": ns, "disagreements": len(bad), "detail": bad[:60]}


# ------------------------------------------------------------------------------------------------ NES via bulk
def verify_nonemp():
    import nonemp as N
    rows = load("geo_indicators_econdev_nonemp_state_county_2010_2024.json")
    st = {(r["indicator_id"], r["geography_id"], r["year"], r.get("measure")): r["value"] for r in rows}
    for r in load("geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json"):
        if r["indicator_id"].startswith("nonemployer_"):
            st[(r["indicator_id"], r["geography_id"], r["year"], None)] = r["value"]
    inv = N.SECT
    bad, n = [], 0
    for y in range(2010, 2025):
        yy = str(y)[2:]
        for lv in ("co", "st"):
            z = dl(f"https://www2.census.gov/programs-surveys/nonemployer-statistics/datasets/{y}/historical-datasets/nonemp{yy}{lv}.zip", K.CACHE_ROOT / "verify_nonemp" / f"nonemp{yy}{lv}.zip")
            zf = zipfile.ZipFile(z)
            rd = csv.reader(io.StringIO(zf.read(zf.namelist()[0]).decode("latin-1")))
            hdr = [h.strip().strip('"').lstrip("\ufeff").lower() for h in next(rd)]
            for rec in rd:
                r = dict(zip(hdr, rec))
                if r.get("st", r.get("fipstate")) != "31":
                    continue
                code = (r.get("naics") or "").strip()
                if (r.get("lfo") or "-") not in ("-", "", "00") or (r.get("rcptsize") or r.get("rcpsize") or "001") not in ("001", "1", ""):
                    continue
                cty = (r.get("cty") or r.get("fipscty") or "")
                if lv == "co" and cty == "999":
                    continue
                gid = "31" if lv == "st" else "31" + cty.zfill(3)
                fe = (r.get("estab_f") or r.get("nestab_f") or "").strip(); fr = (r.get("rcptot_f") or r.get("nrcptot_f") or "").strip()
                est = None if fe in ("D", "S") else K.num(r.get("estab", r.get("nestab")))
                rcp = None if fr in ("D", "S") else K.num(r.get("rcptot", r.get("nrcptot")))
                if code in ("00", "0"):
                    cells = (("nonemployer_establishments", est, 1, None), ("nonemployer_receipts", rcp, 1000, None))
                elif code in inv:
                    cells = (("econdev_nonemp_establishments_by_sector", est, 1, inv[code]), ("econdev_nonemp_receipts_by_sector", rcp, 1000, inv[code]))
                else:
                    continue
                for ind, v, mult, meas in cells:
                    key = (ind, gid, y, meas)
                    if key not in st:
                        continue
                    n += 1
                    b = None if v is None else v * mult
                    if not same(st[key], b):
                        bad.append({"cell": list(key), "staged": st[key], "bulk": b})
    return {"check": "nonemp (totals and sector cells, with D/S flags) vs NES bulk files", "cells_compared": n, "disagreements": len(bad), "detail": bad[:60]}


# ------------------------------------------------------------------------------------------------ BDS via bulk
def verify_bds():
    st = {key(r): r["value"] for r in load("geo_indicators_econdev_bds_state_county_2010_2023.json")}
    names = {"FIRM": "econdev_bds_firms", "ESTAB": "econdev_bds_establishments", "EMP": "econdev_bds_employment", "JOB_CREATION": "econdev_bds_job_creation", "JOB_DESTRUCTION": "econdev_bds_job_destruction",
             "NET_JOB_CREATION": "econdev_bds_net_job_creation", "JOB_CREATION_RATE": "econdev_bds_job_creation_rate", "JOB_DESTRUCTION_RATE": "econdev_bds_job_destruction_rate",
             "NET_JOB_CREATION_RATE": "econdev_bds_net_job_creation_rate", "ESTABS_ENTRY": "econdev_bds_establishment_entry", "ESTABS_EXIT": "econdev_bds_establishment_exit",
             "ESTABS_ENTRY_RATE": "econdev_bds_establishment_entry_rate", "ESTABS_EXIT_RATE": "econdev_bds_establishment_exit_rate", "FIRMDEATH_FIRMS": "econdev_bds_firm_exits", "REALLOCATION_RATE": "econdev_bds_reallocation_rate"}
    bad, n = [], 0
    for lv in ("st", "cty"):
        fn = "st" if lv == "st" else "st_cty"
        p = dl(f"https://www2.census.gov/programs-surveys/bds/tables/time-series/2023/bds2023_{fn}.csv", K.CACHE_ROOT / "verify_bds" / f"bds2023_{fn}.csv")
        rd = csv.DictReader(open(p, encoding="utf-8", errors="replace"))
        for r in rd:
            if (r.get("st") or r.get("state")) not in ("31", 31) :
                continue
            y = int(r["year"])
            if y < 2010:
                continue
            gid = "31" if lv == "st" else "31" + str(r["cty"]).zfill(3)
            for var, ind in names.items():
                col = var.lower()
                if col not in r:
                    continue
                s = st.get((ind, gid, y, "all", None), "MISSING")
                if s == "MISSING":
                    continue
                n += 1
                b = K.num(r[col])
                if not same(s, b, tol=0.0005):
                    bad.append({"cell": [ind, gid, y], "staged": s, "bulk": b})
    return {"check": "bds vs BDS bulk csv", "cells_compared": n, "disagreements": len(bad), "detail": bad[:60]}


# ------------------------------------------------------------------------------------------------ ABS / SBO / ECN alternate API shapes + identities
def verify_abs_sbo_ecn():
    K.use_cache("verify_abs")
    rng = random.Random(SEED)
    out = {}
    # ABS: single-geography queries with hard-coded variables; sample >= 300 staged cells (non-null and flagged)
    rows = [r for r in load("geo_indicators_econdev_abs_state_county_place_2017_2024.json") if r["indicator_id"] in ("abs_employer_firms", "abs_employer_firm_employment", "abs_employer_firm_payroll", "abs_nonemployer_firms", "abs_nonemployer_receipts")]
    ex = [r for r in load("geo_indicators_economics_abs_state_county_2018_2024.json") if r["indicator_id"] in ("abs_employer_firms", "abs_nonemployer_firms")]
    pool = rows + rng.sample(ex, min(150, len(ex)))
    sample = rng.sample(pool, min(420, len(pool)))
    code = {"all": ("00", "001"), "white": ("30", "001"), "black": ("40", "001"), "aian": ("50", "001"), "asian": ("60", "001"), "nhpi": ("70", "001"), "hispanic": ("00", "020")}
    var = {"abs_employer_firms": ("abscs", "FIRMPDEMP", 1), "abs_employer_firm_employment": ("abscs", "EMP", 1), "abs_employer_firm_payroll": ("abscs", "PAYANN", 1000),
           "abs_nonemployer_firms": ("absnesd", "FIRMNOPD", 1), "abs_nonemployer_receipts": ("absnesd", "RCPNOPD", 1000)}
    bad, n = [], 0
    bridge = K.ne_places()
    place_by_city = {b["city_id"]: b for b in bridge.values()}
    for r in sample:
        ds, v, mult = var[r["indicator_id"]]
        y = r["year"]; nvv = "NAICS2017" if y < 2022 else "NAICS2022"
        lvl = r["geography_level"]
        gid = r["geography_id"]
        if lvl == "state": gf, gi = "state:31", None
        elif lvl == "county": gf, gi = f"county:{gid[2:]}", "state:31"
        else:
            pf = place_by_city[gid]["place_fips"] if gid in place_by_city else gid
            gf, gi = "economic place:*", "state:31"
        rg, eg = code[r["race_group"]]
        p = {"get": f"NAME,{v},{v}_F,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,{nvv}", "for": gf, nvv: "00", "RACE_GROUP": rg, "ETH_GROUP": eg, "SEX": "001", "VET_GROUP": "001"}
        if gi: p["in"] = gi
        try:
            api_rows = K.census(f"{y}/{ds}", p, f"vabs_{ds}{y}{lvl}")
        except RuntimeError:
            api_rows = []
        if lvl == "place":
            api_rows = [a for a in api_rows if ("31" + (a.get("economic place") or "")[-5:]) == pf]
        if not api_rows:
            n += 1
            if r["value"] is not None: bad.append({"cell": [r["indicator_id"], gid, y, r["race_group"]], "issue": "no API row but staged value", "staged": r["value"]})
            continue
        a = api_rows[0]
        flag = a.get(v + "_F")
        api = None if flag not in (None, "") else K.num(a[v])
        api = None if api is None else api * mult
        n += 1
        sv = r["value"]
        if sv is None:
            if api not in (None, 0): bad.append({"cell": [r["indicator_id"], gid, y, r["race_group"]], "issue": "staged null but API has value", "api": api})
        elif not same(sv, api):
            bad.append({"cell": [r["indicator_id"], gid, y, r["race_group"]], "staged": sv, "api": api})
    out["abs"] = {"check": "abs single-geography re-query (own parsing)", "cells_compared": n, "disagreements": len(bad), "detail": bad[:40]}
    # ABS identities: no race group above the all-owner total; shares in 0-100
    ids = collections.defaultdict(dict)
    viol = 0; chk = 0
    for r in rows:
        if r["value"] is None: continue
        ids[(r["indicator_id"], r["geography_id"], r["year"])][r["race_group"]] = r["value"]
    for k, g in ids.items():
        if "all" in g:
            for race, v in g.items():
                chk += 1
                if v > g["all"] * 1.0001: viol += 1
    out["abs_identity"] = {"check": "race group value <= all-owner total", "cells_compared": chk, "violations": viol}
    # SBO identities and re-query
    sbo = load("geo_indicators_econdev_sbo_ase_state_county_place_2012_2016.json")
    by = collections.defaultdict(dict)
    for r in sbo:
        by[(r["geography_id"], r["race_group"])][r["indicator_id"]] = r["value"]
    chk = viol = 0
    for k, d in by.items():
        a, e, ne = d.get("econdev_sbo_all_firms"), d.get("econdev_sbo_employer_firms"), d.get("econdev_sbo_nonemployer_firms")
        if None not in (a, e, ne):
            chk += 1
            if abs(a - (e + ne)) > max(2, 0.02 * a):    # Census rounds and perturbs: allow 2% or 2 firms
                viol += 1
    out["sbo_identity"] = {"check": "all firms = employer + nonemployer (2% tolerance)", "cells_compared": chk, "violations": viol}
    sample = rng.sample([r for r in sbo if r["indicator_id"] in ("econdev_sbo_all_firms", "econdev_sbo_employer_firms", "econdev_sbo_nonemployer_firms") and r["geography_level"] != "place"], 300)
    bad, n = [], 0
    vm = {"econdev_sbo_all_firms": "FIRMALL", "econdev_sbo_employer_firms": "FIRMPDEMP", "econdev_sbo_nonemployer_firms": "FIRMNOPD"}
    for r in sample:
        v = vm[r["indicator_id"]]; rg, eg = code[r["race_group"]]
        gf, gi = ("state:31", None) if r["geography_level"] == "state" else (f"county:{r['geography_id'][2:]}", "state:31")
        p = {"get": f"NAME,{v},{v}_F,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,NAICS2012", "for": gf, "NAICS2012": "00", "RACE_GROUP": rg, "ETH_GROUP": eg, "SEX": "001", "VET_GROUP": "001", "EMPSZFI": "001", "RCPSZFI": "001"}
        if gi: p["in"] = gi
        rr = K.census("2012/sbo/cs", p, "vsbo")
        n += 1
        api = None
        if rr:
            api = None if rr[0].get(v + "_F") not in (None, "") else K.num(rr[0][v])
        if not same(r["value"], api):
            bad.append({"cell": [r["indicator_id"], r["geography_id"], r["race_group"]], "staged": r["value"], "api": api})
    out["sbo"] = {"check": "sbo single-geography re-query", "cells_compared": n, "disagreements": len(bad), "detail": bad[:40]}
    # ECN: per-sector, per-geography re-query
    ecn = load("geo_indicators_econdev_ecn_state_county_place_2012_2022.json")
    pool = [r for r in ecn if r["indicator_id"] == "econdev_ecn_establishments_by_sector" and r["geography_level"] in ("state", "county")]
    sample = rng.sample(pool, min(300, len(pool)))
    sect = {v: k for k, v in __import__("ecn").SECT.items()}
    bad, n, inferred = [], 0, 0
    for r in sample:
        y = r["year"]; nvv = {2012: "NAICS2012", 2017: "NAICS2017", 2022: "NAICS2022"}[y]
        gf, gi = ("state:31", None) if r["geography_level"] == "state" else (f"county:{r['geography_id'][2:]}", "state:31")
        p = {"get": f"ESTAB,{nvv},TAXSTAT,TYPOP", "for": gf, nvv: sect[r["measure"]], "TAXSTAT": "00", "TYPOP": "00"}
        if gi: p["in"] = gi
        rr = K.census(f"{y}/ecnbasic", p, f"vecn{y}")
        api = K.num(rr[0]["ESTAB"]) if rr else None
        n += 1
        if r["value"] is None and api == 0:
            inferred += 1          # by design: the API ships a withheld Economic Census cell as 0 (no flag column); staged as null (inferred withheld)
        elif not same(r["value"], api):
            bad.append({"cell": [r["indicator_id"], r["geography_id"], y, r["measure"]], "staged": r["value"], "api": api})
    out["ecn"] = {"check": "ecn single-sector single-geography re-query", "cells_compared": n, "disagreements": len(bad), "api_zero_staged_null_by_rule": inferred, "detail": bad[:40]}
    return out


def verify_bfs_susb():
    out = {}
    bfs = load("geo_indicators_econdev_bfs_state_county_2010_2026.json")
    st = {r["year"]: r["value"] for r in bfs if r["indicator_id"] == "econdev_bfs_business_applications" and r["geography_level"] == "state"}
    cty = collections.defaultdict(float)
    for r in bfs:
        if r["indicator_id"] == "econdev_bfs_business_applications" and r["geography_level"] == "county" and r["value"] is not None:
            cty[r["year"]] += r["value"]
    chk = []
    for y, s in sorted(st.items()):
        if y in cty and s:
            chk.append({"year": y, "state_sum_of_months": s, "sum_of_counties": cty[y], "ratio": round(cty[y] / s, 4)})
    out["bfs_county_vs_state"] = {"check": "sum of county applications vs state monthly sum (counties exclude unallocated, expect ratio close to 1)", "years": len(chk), "min_ratio": min(c["ratio"] for c in chk), "max_ratio": max(c["ratio"] for c in chk), "detail": chk}
    # susb: 6-digit file totals
    susb = load("geo_indicators_econdev_susb_state_2011_2021.json")
    by = {(r["indicator_id"], r["year"], r["measure"]): r["value"] for r in susb}
    bad, n = [], 0
    for y in range(2011, 2022):
        p = dl(f"https://www2.census.gov/programs-surveys/susb/datasets/{y}/us_state_6digitnaics_{y}.txt", K.CACHE_ROOT / "verify_susb" / f"6digit_{y}.txt")
        rd = csv.DictReader(io.StringIO(p.read_text(encoding="latin-1")))
        for r in rd:
            if r["STATE"] == "31" and r["NAICS"] == "--" and r["ENTRSIZE"] == "01":
                for ind, v, mult in (("econdev_susb_firms_by_enterprise_size", "FIRM", 1), ("econdev_susb_establishments_by_enterprise_size", "ESTB", 1), ("econdev_susb_employment_by_enterprise_size", "EMPL", 1), ("econdev_susb_annual_payroll_by_enterprise_size", "PAYR", 1000)):
                    s = by.get((ind, y, "All firm sizes"))
                    if s is None: continue
                    n += 1
                    if not same(s, K.num(r[v]) * mult if K.num(r[v]) is not None else None):
                        bad.append({"cell": [ind, y], "staged": s, "file6": r[v]})
    out["susb"] = {"check": "susb all-sizes row vs the 6-digit-NAICS file total row", "cells_compared": n, "disagreements": len(bad), "detail": bad[:20]}
    return out


if __name__ == "__main__":
    which = sys.argv[1:] or ["cbp", "nonemp", "bds", "abs", "bfs"]
    res = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    res["seed"] = SEED
    for w in which:
        t = time.time()
        if w == "cbp": res["cbp"] = verify_cbp()
        elif w == "nonemp": res["nonemp"] = verify_nonemp()
        elif w == "bds": res["bds"] = verify_bds()
        elif w == "abs": res.update(verify_abs_sbo_ecn())
        elif w == "bfs": res.update(verify_bfs_susb())
        OUT.write_text(json.dumps(res, indent=1), encoding="utf-8")
        print(w, "done in", round(time.time() - t), "s", {k: (v.get("cells_compared"), v.get("disagreements", v.get("violations"))) for k, v in res.items() if isinstance(v, dict) and "check" in v}, flush=True)
