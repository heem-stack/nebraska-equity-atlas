"""Census SAIPE (Small Area Income and Poverty Estimates), state + county, all races only (SAIPE has no race detail).
Model-based: more reliable than ACS 5-year for small counties' total poverty. Indicators: saipe_poverty_rate (all ages),
saipe_child_poverty_rate (0-17), saipe_median_household_income (usd), saipe_poverty_count. 90% CI as lb/ub fields.
Usage: python saipe_poverty_income.py [--years 2015-2024]"""
import argparse
import acs_race_core as C
import _lib as L

VARS = "NAME,SAEPOVALL_PT,SAEPOVRTALL_PT,SAEPOVRTALL_LB90,SAEPOVRTALL_UB90,SAEPOVRT0_17_PT,SAEPOVRT0_17_LB90,SAEPOVRT0_17_UB90,SAEMHI_PT,SAEMHI_LB90,SAEMHI_UB90"
DEFS = [("saipe_poverty_rate", "SAEPOVRTALL", "percent"), ("saipe_child_poverty_rate", "SAEPOVRT0_17", "percent"),
        ("saipe_median_household_income", "SAEMHI", "usd")]

def run(years):
    rows = []
    for y in years:
        for gf, gi, gt in (("state:31", None, "state"), ("county:*", "state:31", "county")):
            p = {"get": VARS, "for": gf, "time": str(y)}
            if gi: p["in"] = gi
            d = L.fetch_json("https://api.census.gov/data/timeseries/poverty/saipe", p, "saipe")
            for r in L.rows(d):
                gid = "NE" if gt == "state" else "31" + r["county"]
                for ind, stem, unit in DEFS:
                    v, lb, ub = (L.num(r[f"{stem}_{s}"]) for s in ("PT", "LB90", "UB90"))
                    moe = None if lb is None or ub is None else (ub - lb) / 2
                    rows.append({"indicator_id": ind, "domain": "economics", "geography_id": gid,
                                 "geography_name": "Nebraska" if gt == "state" else r["NAME"] + ", Nebraska",
                                 "geo_type": gt, "race_group": "all", "value": None if v is None else (round(v, 2) if unit == "percent" else float(round(v))),
                                 "year": y, "source": f"SAIPE-{y}", "raceth_label": "All", "unit": unit,
                                 "moe": None if moe is None else round(moe, 2), "numerator": None, "denominator": None,
                                 "suppressed": v is None, "reliability": None, "table": "SAIPE"})
                v = L.num(r["SAEPOVALL_PT"])
                rows.append({"indicator_id": "saipe_poverty_count", "domain": "economics", "geography_id": gid,
                             "geography_name": "Nebraska" if gt == "state" else r["NAME"] + ", Nebraska", "geo_type": gt,
                             "race_group": "all", "value": v, "year": y, "source": f"SAIPE-{y}", "raceth_label": "All",
                             "unit": "count", "moe": None, "numerator": None, "denominator": None, "suppressed": v is None,
                             "reliability": None, "table": "SAIPE"})
    return rows

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2015-2024"); a = ap.parse_args()
    y0, _, y1 = a.years.partition("-"); years = list(range(int(y0), int(y1) + 1))
    rows = run(years)
    avail = sorted({r["year"] for r in rows if r["value"] is not None})
    out = f"geo_indicators_economics_saipe_state_county_{avail[0]}_{avail[-1]}.json"
    rows = [r for r in rows if r["year"] in avail]
    C.write_output(L.DATA_DIR / out, rows, {"output_file": out, "source": "Census SAIPE timeseries/poverty/saipe",
        "tables": "SAIPE", "vintages": avail, "geo_levels": ["state", "county"], "indicators": sorted({r["indicator_id"] for r in rows}),
        "scale": "percent 0-100; usd; count", "script": "scripts/data-pull/economics/saipe_poverty_income.py",
        "note": "all-races only; model-based; MOE = half the 90% CI width"})
