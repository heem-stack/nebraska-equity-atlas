"""Business ownership by race/ethnicity of owner: Annual Business Survey company summary (employer firms, ABSCS) and
Nonemployer Statistics by Demographics (NES-D, ABSNESD), Nebraska state (2018-2024 vintages) and county (2022-2024 vintages).
Indicators: abs_employer_firms / _employment / _payroll_k / _receipts_k / _share ; abs_nonemployer_firms / _receipts_k / _share.
Mapping: ABS RACE_GROUP 30 white, 40 black, 50 aian, 60 asian, 70 nhpi; hispanic = ETH_GROUP 020 (RACE 00); all = 00/001.
Race is race OF OWNER, any ethnicity; a firm can have owners of several races so race groups do not sum to total.
SEX/VET 001 (all owners). Suppressed census cells (S, D, X, N) kept as rows with suppression_reason 'not_published'."""
import acs_race_core as C
import _lib as L

MAP = {"all": ("00", "001"), "white": ("30", "001"), "black": ("40", "001"), "aian": ("50", "001"),
       "asian": ("60", "001"), "nhpi": ("70", "001"), "hispanic": ("00", "020")}


def V(r, var):
    """Value of ABS variable `var` for row r: None when Census flagged the cell (`<var>_F` non-empty). A flagged cell carries 0 in the value column,
    which is a suppression marker, never a measured zero (stat-apidata ledger: state aian/nhpi/black cells read as 0 firms)."""
    if r.get(var + "_F") not in (None, "", " "):
        return None
    return L.num(r[var])


def K(v):
    """Census publishes ABS dollars in $1,000; the site vocabulary is plain dollars."""
    return None if v is None else v * 1000


def fetch(ds, vint, geo_for, geo_in):
    naics = "NAICS2017" if vint < 2022 else "NAICS2022"
    base = "NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,"
    # every measure is requested WITH its *_F flag column: Census ships a withheld cell as value 0 + flag (D = withheld to avoid disclosing a firm,
    # S = does not meet publication standards, X/N/W/O/T = not applicable/available; EMP_F a-h = employment-size band instead of a count).
    var = "FIRMPDEMP,FIRMPDEMP_F,EMP,EMP_F,PAYANN,PAYANN_F,RCPPDEMP,RCPPDEMP_F," if ds == "abscs" else "FIRMNOPD,FIRMNOPD_F,RCPNOPD,RCPNOPD_F,"
    p = {"get": base + var + naics, "for": geo_for, naics: "00"}
    if geo_in:
        p["in"] = geo_in
    try:
        d = L.fetch_json(f"https://api.census.gov/data/{vint}/{ds}", p, "abs")
    except RuntimeError:
        d = None
    return [r for r in L.rows(d) if r["SEX"] == "001" and r["VET_GROUP"] == "001"]


def run():
    rows = []
    for vint in range(2018, 2025):
        for gt, gf, gi in (("state", "state:31", None), ("county", "county:*", "state:31")):
            if gt == "county" and vint < 2022:
                continue
            emp = fetch("abscs", vint, gf, gi)
            non = fetch("absnesd", vint, gf, gi)
            for ds, rs in (("abscs", emp), ("absnesd", non)):
                by = {}
                for r in rs:
                    gid = "31" if gt == "state" else "31" + r["county"]
                    by[(gid, r["RACE_GROUP"], r["ETH_GROUP"])] = r
                gids = sorted({k[0] for k in by})
                for gid in gids:
                    tot_row = by.get((gid, "00", "001"))
                    for race, (rg, eg) in MAP.items():
                        r = by.get((gid, rg, eg))
                        if not r:
                            continue
                        yr = int(r["YEAR"])
                        name = "Nebraska" if gt == "state" else r["NAME"]
                        if ds == "abscs":
                            vals = {"abs_employer_firms": (V(r, "FIRMPDEMP"), "count"), "abs_employer_firm_employment": (V(r, "EMP"), "count"),
                                    "abs_employer_firm_payroll": (K(V(r, "PAYANN")), "usd"), "abs_employer_firm_receipts": (None if vint < 2022 else K(V(r, "RCPPDEMP")), "usd")}   # RCPPDEMP is a placeholder 0 in the 2018-2021 vintages (receipts not published)
                            n, tot, shid = vals["abs_employer_firms"][0], V(tot_row, "FIRMPDEMP") if tot_row else None, "abs_employer_firm_share"
                        else:
                            vals = {"abs_nonemployer_firms": (V(r, "FIRMNOPD"), "count"), "abs_nonemployer_receipts": (K(V(r, "RCPNOPD")), "usd")}
                            n, tot, shid = vals["abs_nonemployer_firms"][0], V(tot_row, "FIRMNOPD") if tot_row else None, "abs_nonemployer_firm_share"
                        vals[shid] = (None if n is None or not tot else round(100 * n / tot, 2), "percent")
                        for ind, (v, unit) in vals.items():
                            if gt == "county" and vint in (2022, 2023) and v == 0:
                                v = None    # 2022/2023 vintages code undisclosed county cells as 0 (2024 uses null)
                            row = {"indicator_id": ind, "domain": "economics", "geography_id": gid, "geography_name": name,
                                   "geo_type": gt, "race_group": race, "value": v, "year": yr, "source": f"{ds.upper()}-{vint}",
                                   "raceth_label": C.LABEL[race], "unit": unit, "moe": None,
                                   "numerator": n if ind == shid else None, "denominator": tot if ind == shid else None,
                                   "suppressed": v is None, "reliability": None, "table": ds.upper()}
                            rows.append(row)
    return rows


if __name__ == "__main__":
    rows = run()
    yrs = sorted({r["year"] for r in rows})
    out = f"geo_indicators_economics_abs_state_county_{yrs[0]}_{yrs[-1]}.json"
    C.write_output(L.DATA_DIR / out, rows, {"output_file": out,
        "source": "Census Annual Business Survey company summary (abscs) + Nonemployer Statistics by Demographics (absnesd)",
        "tables": "ABSCS, ABSNESD", "vintages": yrs, "geo_levels": ["state", "county"],
        "indicators": sorted({r["indicator_id"] for r in rows}), "scale": "counts; usd; percent 0-100",
        "script": "scripts/data-pull/economics/abs_business_ownership.py",
        "note": "year = ABS YEAR field (reference year of the vintage); county only from the 2022 vintage"})
