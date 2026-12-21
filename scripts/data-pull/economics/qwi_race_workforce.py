"""Quarterly Workforce Indicators (LEHD) by race x ethnicity, state + county, all industries, all ownership (A05).
Dataset timeseries/qwi/rh. Race groups other than white/black/... are NON-Hispanic race alone (QWI crosses race x ethnicity);
hispanic = any race. Annual values are computed only when all 4 quarters are published and non-suppressed:
  qwi_avg_employment (mean of quarterly Emp, count), qwi_avg_monthly_earnings (mean of quarterly EarnS, usd/month),
  qwi_hires (sum HirA), qwi_separations (sum Sep), qwi_turnover_rate (mean TurnOvrS x100, percent).
Usage: python qwi_race_workforce.py [--years 2015-2025]"""
import argparse, collections
import acs_race_core as C
import _lib as L

COMBOS = {"all": ("A0", "A0"), "white": ("A1", "A1"), "black": ("A2", "A1"), "aian": ("A3", "A1"),
          "asian": ("A4", "A1"), "nhpi": ("A5", "A1"), "multiracial": ("A7", "A1"), "hispanic": ("A0", "A2")}
VARS = "Emp,EarnS,HirA,Sep,TurnOvrS"

def run(years):
    acc = collections.defaultdict(lambda: collections.defaultdict(dict))   # (gt,gid,race,year)[var][q]=val
    for y in years:
        for q in (1, 2, 3, 4):
            for race, (rc, ec) in COMBOS.items():
                for gf, gi, gt in (("state:31", None, "state"), ("county:*", "state:31", "county")):
                    p = {"get": VARS, "for": gf, "year": str(y), "quarter": str(q), "race": rc, "ethnicity": ec,
                         "industry": "00", "ownercode": "A05"}
                    if gi: p["in"] = gi
                    try:
                        d = L.fetch_json("https://api.census.gov/data/timeseries/qwi/rh", p, "qwi")
                    except RuntimeError:
                        d = None
                    for r in L.rows(d):
                        gid = "NE" if gt == "state" else "31" + r["county"]
                        k = (gt, gid, race, y)
                        for v in VARS.split(","):
                            acc[k][v][q] = L.num(r.get(v))
        print("  qwi", y, file=__import__("sys").stderr)
    rows = []
    names = {"31" + r["county"]: r["NAME"] for r in L.acs5(2023, ["NAME"], "county:*", "state:31", cache_name="names")}
    for (gt, gid, race, y), vv in acc.items():
        def full(v):
            qs = [vv[v].get(q) for q in (1, 2, 3, 4)]
            return qs if all(x is not None for x in qs) else None
        out = {}
        e = full("Emp"); out["qwi_avg_employment"] = (None if e is None else sum(e) / 4, "count")
        s = full("EarnS"); out["qwi_avg_monthly_earnings"] = (None if s is None else sum(s) / 4, "usd")
        h = full("HirA"); out["qwi_hires"] = (None if h is None else sum(h), "count")
        sp = full("Sep"); out["qwi_separations"] = (None if sp is None else sum(sp), "count")
        t = full("TurnOvrS"); out["qwi_turnover_rate"] = (None if t is None else 100 * sum(t) / 4, "percent")
        if all(v is None for v, _ in out.values()):
            continue
        for ind, (v, unit) in out.items():
            rows.append({"indicator_id": ind, "domain": "workforce", "geography_id": gid,
                         "geography_name": "Nebraska" if gt == "state" else names.get(gid, f"County {gid}"), "geo_type": gt,
                         "race_group": race, "value": None if v is None else (float(round(v)) if unit in ("usd", "count") else round(v, 2)),
                         "year": y, "source": f"QWI-{y}", "raceth_label": C.LABEL[race], "unit": unit, "moe": None,
                         "numerator": None, "denominator": None, "suppressed": v is None, "reliability": None, "table": "QWI-RH"})
    return rows

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2015-2025"); a = ap.parse_args()
    y0, _, y1 = a.years.partition("-")
    rows = run(list(range(int(y0), int(y1) + 1)))
    yrs = sorted({r["year"] for r in rows})
    out = f"geo_indicators_workforce_qwi_state_county_{yrs[0]}_{yrs[-1]}.json"
    C.write_output(L.DATA_DIR / out, rows, {"output_file": out, "source": "Census LEHD QWI (api.census.gov/data/timeseries/qwi/rh)",
        "tables": "QWI rh, industry 00, ownercode A05", "vintages": yrs, "geo_levels": ["state", "county"],
        "indicators": sorted({r["indicator_id"] for r in rows}), "scale": "count; usd/month; percent 0-100",
        "script": "scripts/data-pull/economics/qwi_race_workforce.py",
        "note": "race groups except hispanic are non-Hispanic; annual only when 4 quarters present"})
