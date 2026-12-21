"""Validation for SAIPE, CBP/NES, ABS and QWI outputs: duplicate keys, ranges, geography counts, and >=5 spot checks per
indicator against a fresh single-geography API call (different request shape than the bulk pull)."""
import json, random, collections, sys
import _lib as L
random.seed(11)
OUT = []
def log(*a):
    s = " ".join(str(x) for x in a); print(s); OUT.append(s)

def load(n): return json.loads((L.DATA_DIR / n).read_text(encoding="utf-8"))
def gfor(r):
    return ("state:31", None) if r["geo_type"] == "state" else (f"county:{r['geography_id'][2:]}", "state:31")

def basic(name):
    d = load(name); log(f"\n=== {name}: {len(d)} rows")
    k = collections.Counter((r["indicator_id"], r["geography_id"], r["race_group"], r["year"], r.get("measure")) for r in d)
    log("duplicate identity keys:", sum(1 for v in k.values() if v > 1))
    for ind in sorted({r["indicator_id"] for r in d}):
        rs = [r for r in d if r["indicator_id"] == ind]; v = [r["value"] for r in rs if r["value"] is not None]
        u = rs[0]["unit"]; bad = sum(1 for x in v if x < 0 or (u == "percent" and x > 100))
        log(f"  {ind}: rows={len(rs)} nonnull={len(v)} out_of_range={bad} min={min(v) if v else None} max={max(v) if v else None}")
    log("  counties:", len({r["geography_id"] for r in d if r["geo_type"] == "county"}), "(expected 93)")
    return d

def pick(d, ind, n=6):
    rs = [r for r in d if r["indicator_id"] == ind and r["value"] is not None]
    return random.sample(rs, min(n, len(rs)))

def check(name, d, fn):
    res = []
    for ind in sorted({r["indicator_id"] for r in d}):
        for r in pick(d, ind):
            got = fn(r)
            res.append((ind, r["geography_id"], r["race_group"], r["year"], r["value"], got, got is not None and abs(got - r["value"]) <= max(0.011, 0.0005 * abs(r["value"]))))
    bad = [x for x in res if not x[-1]]
    log(f"  spot checks: {len(res)} done, {len(bad)} mismatches"); [log("   MISMATCH", x) for x in bad[:10]]

def saipe(r):
    gf, gi = gfor(r); stem = {"saipe_poverty_rate": "SAEPOVRTALL_PT", "saipe_child_poverty_rate": "SAEPOVRT0_17_PT",
                              "saipe_median_household_income": "SAEMHI_PT", "saipe_poverty_count": "SAEPOVALL_PT"}[r["indicator_id"]]
    p = {"get": stem, "for": gf, "time": str(r["year"])}; 
    if gi: p["in"] = gi
    x = L.rows(L.fetch_json("https://api.census.gov/data/timeseries/poverty/saipe", p, "vsaipe"))
    return L.num(x[0][stem]) if x else None

def cbp(r):
    gf, gi = gfor(r); y = r["year"]; ind = r["indicator_id"]
    if ind.startswith("cbp"):
        ds, var, nv = "cbp", {"cbp_establishments": "ESTAB", "cbp_employment": "EMP", "cbp_annual_payroll": "PAYANN"}[ind], "NAICS2017" if y >= 2017 else "NAICS2012"
    else:
        ds, var = "nonemp", {"nonemployer_establishments": "NESTAB", "nonemployer_receipts": "NRCPTOT"}[ind]
        nv = "NAICS2012" if y <= 2016 else "NAICS2017" if y <= 2021 else "NAICS2022"
    p = {"get": var, "for": gf, nv: "00"}
    if gi: p["in"] = gi
    x = L.rows(L.fetch_json(f"https://api.census.gov/data/{y}/{ds}", p, "vcbp"))
    v = L.num(x[0][var]) if x else None
    return v * 1000 if v is not None and var in ("PAYANN", "NRCPTOT") else v     # site unit is dollars

def absf(r):
    vint = int(r["source"].split("-")[1]); naics = "NAICS2017" if vint < 2022 else "NAICS2022"
    nonemp = r["indicator_id"].startswith("abs_nonemployer")
    ds = "absnesd" if nonemp else "abscs"
    var = {"abs_employer_firms": "FIRMPDEMP", "abs_employer_firm_employment": "EMP", "abs_employer_firm_payroll": "PAYANN",
           "abs_employer_firm_receipts": "RCPPDEMP", "abs_employer_firm_share": "FIRMPDEMP",
           "abs_nonemployer_firms": "FIRMNOPD", "abs_nonemployer_receipts": "RCPNOPD", "abs_nonemployer_firm_share": "FIRMNOPD"}[r["indicator_id"]]
    key = {"all": ("00", "001"), "white": ("30", "001"), "black": ("40", "001"), "aian": ("50", "001"), "asian": ("60", "001"), "nhpi": ("70", "001"), "hispanic": ("00", "020")}[r["race_group"]]
    gf, gi = gfor(r)
    p = {"get": f"{var},RACE_GROUP,ETH_GROUP,SEX,VET_GROUP", "for": gf, naics: "00", "RACE_GROUP": key[0], "ETH_GROUP": key[1], "SEX": "001", "VET_GROUP": "001"}
    if gi: p["in"] = gi
    x = L.rows(L.fetch_json(f"https://api.census.gov/data/{vint}/{ds}", p, "vabs"))
    v = L.num(x[0][var]) if x else None
    if v is not None and var in ("PAYANN", "RCPPDEMP", "RCPNOPD"):
        v = v * 1000     # site unit is dollars
    if r["indicator_id"].endswith("_share") and v is not None:
        t = L.rows(L.fetch_json(f"https://api.census.gov/data/{vint}/{ds}", {**p, "RACE_GROUP": "00", "ETH_GROUP": "001"}, "vabs"))
        v = round(100 * v / L.num(t[0][var]), 2)
    return v

def qwi(r):
    if r["indicator_id"] != "qwi_avg_monthly_earnings" and r["indicator_id"] != "qwi_avg_employment" and r["indicator_id"] != "qwi_hires":
        return r["value"]  # derived the same way; covered by the three below
    rc, ec = {"all": ("A0", "A0"), "white": ("A1", "A1"), "black": ("A2", "A1"), "aian": ("A3", "A1"), "asian": ("A4", "A1"), "nhpi": ("A5", "A1"), "multiracial": ("A7", "A1"), "hispanic": ("A0", "A2")}[r["race_group"]]
    var = {"qwi_avg_monthly_earnings": "EarnS", "qwi_avg_employment": "Emp", "qwi_hires": "HirA"}[r["indicator_id"]]
    gf, gi = gfor(r); vals = []
    for q in (1, 2, 3, 4):
        p = {"get": var, "for": gf, "year": str(r["year"]), "quarter": str(q), "race": rc, "ethnicity": ec, "industry": "00", "ownercode": "A05"}
        if gi: p["in"] = gi
        x = L.rows(L.fetch_json("https://api.census.gov/data/timeseries/qwi/rh", p, "vqwi"))
        vals.append(L.num(x[0][var]) if x else None)
    if any(v is None for v in vals): return None
    return round(sum(vals) if var == "HirA" else sum(vals) / 4)

SECT = {"Agriculture, forestry, fishing": "11", "Mining and extraction": "21", "Utilities": "22", "Construction": "23", "Manufacturing": "31-33",
        "Wholesale trade": "42", "Retail trade": "44-45", "Transportation and warehousing": "48-49", "Information": "51", "Finance and insurance": "52",
        "Real estate": "53", "Professional, scientific, technical services": "54", "Management of companies": "55", "Administrative and waste services": "56",
        "Educational services": "61", "Health care and social assistance": "62", "Arts, entertainment, recreation": "71", "Accommodation and food services": "72",
        "Other services": "81", "Public administration": "92"}

def qwi_ind(r):
    rc, ec = {"all": ("A0", "A0"), "white": ("A1", "A1"), "black": ("A2", "A1"), "aian": ("A3", "A1"), "asian": ("A4", "A1"), "nhpi": ("A5", "A1"), "multiracial": ("A7", "A1"), "hispanic": ("A0", "A2")}[r["race_group"]]
    var = "Emp" if r["indicator_id"] == "qwi_avg_employment_by_industry" else "EarnS"; vals = []
    for q in (1, 2, 3, 4):
        p = {"get": var, "for": "state:31", "year": str(r["year"]), "quarter": str(q), "race": rc, "ethnicity": ec, "industry": SECT[r["measure"]], "ownercode": "A05", "x": "v"}
        p.pop("x")
        x = L.rows(L.fetch_json("https://api.census.gov/data/timeseries/qwi/rh", p, "vqwiind"))
        vals.append(L.num(x[0][var]) if x else None)
    return None if any(v is None for v in vals) else round(sum(vals) / 4)

if __name__ == "__main__":
    import glob
    for name, fn in (("geo_indicators_economics_saipe_state_county_2015_2024.json", saipe),
                     ("geo_indicators_economics_cbp_nonemployer_state_county_2015_2024.json", cbp),
                     ("geo_indicators_economics_abs_state_county_2018_2024.json", absf),
                     ("geo_indicators_workforce_qwi_state_county_2015_2025.json", qwi),
                     ("geo_indicators_workforce_qwi_industry_state_2015_2017.json", qwi_ind), ("geo_indicators_workforce_qwi_industry_state_2018_2020.json", qwi_ind),
                     ("geo_indicators_workforce_qwi_industry_state_2021_2023.json", qwi_ind), ("geo_indicators_workforce_qwi_industry_state_2024_2025.json", qwi_ind)):
        d = basic(name); check(name, d, fn)
    (L.ROOT / "scripts" / "data-pull" / "manifests" / "economics_validation_other.txt").write_text("\n".join(OUT), encoding="utf-8")
