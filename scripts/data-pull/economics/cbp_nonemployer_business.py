"""County Business Patterns (employer establishments/employment/annual payroll) and Nonemployer Statistics (nonemployer
establishments, receipts), state + county, total all NAICS. No race detail exists in either source (race of owner: see ABS script).
Payroll/receipts are in $1,000 as published. CBP withholds some cells (flags) -> null + suppressed."""
import argparse
import acs_race_core as C
import _lib as L

def run(y0, y1):
    rows = []
    def add(ind, gid, name, gt, y, v, unit, src, tbl):
        rows.append({"indicator_id": ind, "domain": "economics", "geography_id": gid, "geography_name": name, "geo_type": gt,
                     "race_group": "all", "value": v, "year": y, "source": src, "raceth_label": "All", "unit": unit,
                     "moe": None, "numerator": None, "denominator": None, "suppressed": v is None, "reliability": None, "table": tbl})
    for y in range(y0, y1 + 1):
        for gf, gi, gt in (("state:31", None, "state"), ("county:*", "state:31", "county")):
            for ds, naics, vars_, defs in (
                ("cbp", "NAICS2017" if y >= 2017 else "NAICS2012", "NAME,ESTAB,EMP,PAYANN", [("cbp_establishments", "ESTAB", "count"), ("cbp_employment", "EMP", "count"), ("cbp_annual_payroll", "PAYANN", "usd")]),
                ("nonemp", ("NAICS2012" if y <= 2016 else "NAICS2017" if y <= 2021 else "NAICS2022"), "NAME,NESTAB,NRCPTOT", [("nonemployer_establishments", "NESTAB", "count"), ("nonemployer_receipts", "NRCPTOT", "usd")])):
                p = {"get": vars_, "for": gf, naics: "00"}
                if gi: p["in"] = gi
                try:
                    d = L.fetch_json(f"https://api.census.gov/data/{y}/{ds}", p, f"{ds}")
                except RuntimeError:
                    d = None
                for r in L.rows(d):
                    gid = "NE" if gt == "state" else "31" + r["county"]
                    nm = "Nebraska" if gt == "state" else r["NAME"]
                    for ind, var, unit in defs:
                        v = L.num(r.get(var))
                        if v is not None and unit == "usd":
                            v = v * 1000   # published in $1,000
                        add(ind, gid, nm, gt, y, v, unit, f"{ds.upper()}-{y}", ds.upper())
    return rows

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2015-2023"); a = ap.parse_args()
    y0, _, y1 = a.years.partition("-")
    rows = run(int(y0), int(y1))
    yrs = sorted({r["year"] for r in rows})
    out = f"geo_indicators_economics_cbp_nonemployer_state_county_{yrs[0]}_{yrs[-1]}.json"
    C.write_output(L.DATA_DIR / out, rows, {"output_file": out, "source": "Census CBP (/<yr>/cbp) and Nonemployer Statistics (/<yr>/nonemp)",
        "tables": "CBP, NES (all NAICS)", "vintages": yrs, "geo_levels": ["state", "county"],
        "indicators": sorted({r["indicator_id"] for r in rows}), "scale": "counts; usd",
        "script": "scripts/data-pull/economics/cbp_nonemployer_business.py", "note": "no race detail in source"})
