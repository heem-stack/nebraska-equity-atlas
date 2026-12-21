"""QWI employment and earnings by NAICS sector x race/ethnicity, Nebraska state (all-ACS tables publish no industry by race).
indicator qwi_avg_employment_by_industry / qwi_avg_monthly_earnings_by_industry, `measure` = sector name, annual from 4 quarters.
Race groups other than hispanic are non-Hispanic. Usage: python qwi_industry_race.py [--years 2015-2025]"""
import argparse, collections, sys
import acs_race_core as C
import _lib as L
import qwi_race_workforce as Q

SECTORS = {"11": "Agriculture, forestry, fishing", "21": "Mining and extraction", "22": "Utilities", "23": "Construction", "31-33": "Manufacturing",
           "42": "Wholesale trade", "44-45": "Retail trade", "48-49": "Transportation and warehousing", "51": "Information", "52": "Finance and insurance",
           "53": "Real estate", "54": "Professional, scientific, technical services", "55": "Management of companies", "56": "Administrative and waste services",
           "61": "Educational services", "62": "Health care and social assistance", "71": "Arts, entertainment, recreation", "72": "Accommodation and food services",
           "81": "Other services", "92": "Public administration"}

def run(years, level="state"):
    names = {"31" + r["county"]: r["NAME"] for r in L.acs5(2023, ["NAME"], "county:*", "state:31", cache_name="names")}
    acc = collections.defaultdict(lambda: collections.defaultdict(dict))
    for y in years:
        for q in (1, 2, 3, 4):
            for race, (rc, ec) in Q.COMBOS.items():
                for sec in SECTORS:
                    p = {"get": "Emp,EarnS", "for": "state:31" if level == "state" else "county:*", "year": str(y), "quarter": str(q), "race": rc, "ethnicity": ec, "industry": sec, "ownercode": "A05"}
                    if level == "county": p["in"] = "state:31"
                    try:
                        d = L.fetch_json("https://api.census.gov/data/timeseries/qwi/rh", p, "qwiind")
                    except RuntimeError:
                        d = None
                    for r in L.rows(d):
                        gid = "31" if level == "state" else "31" + r["county"]
                        for v in ("Emp", "EarnS"):
                            acc[(gid, race, sec, y)][v][q] = L.num(r.get(v))
        print("  qwi industry", y, file=sys.stderr, flush=True)
    rows = []
    for (gid, race, sec, y), vv in acc.items():
        if level == "county" and all(x is None for v in vv.values() for x in v.values()):
            continue    # the API returned only nulls for this cell: not published, not enumerated (see audit denominators)
        for ind, var, unit in (("qwi_avg_employment_by_industry", "Emp", "count"), ("qwi_avg_monthly_earnings_by_industry", "EarnS", "usd")):
            qs = [vv[var].get(q) for q in (1, 2, 3, 4)]
            v = None if any(x is None for x in qs) else sum(qs) / 4
            if v is None and all(x is None for x in vv[var].values()) and not vv[var]:
                continue
            rows.append({"indicator_id": ind, "domain": "workforce", "geography_id": gid, "geography_name": "Nebraska" if level == "state" else names.get(gid, gid), "geo_type": level,
                         "race_group": race, "measure": SECTORS[sec], "value": None if v is None else float(round(v)), "year": y,
                         "source": f"QWI-{y}", "raceth_label": C.LABEL[race], "unit": unit, "suppressed": v is None, "table": "QWI-RH-NAICS"} | ({"suppression_reason": "incomplete_year"} if v is None else {}))
    return rows

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2015-2025"); ap.add_argument("--level", default="state"); a = ap.parse_args()
    y0, _, y1 = a.years.partition("-")
    rows = run(list(range(int(y0), int(y1) + 1)), a.level)
    groups = [(None, rows)] if a.level == "state" else [(y, [r for r in rows if r["year"] == y]) for y in sorted({r["year"] for r in rows})]   # <25 MiB per file
    for y, part in groups:
        yrs = sorted({r["year"] for r in part})
        span = f"{yrs[0]}_{yrs[-1]}" if y is None else str(y)
        out = f"geo_indicators_workforce_qwi_industry_{a.level}_{span}.json"
        C.write_output(L.DATA_DIR / out, part, {"output_file": out, "source": "Census LEHD QWI (timeseries/qwi/rh)",
            "tables": "QWI rh x NAICS sector", "vintages": yrs, "geo_levels": [a.level], "indicators": sorted({r["indicator_id"] for r in part}),
            "scale": "count; usd/month", "script": "scripts/data-pull/economics/qwi_industry_race.py",
            "note": "county rows enumerate only cells where the API returned at least one non-null quarter (others are not published)"})
