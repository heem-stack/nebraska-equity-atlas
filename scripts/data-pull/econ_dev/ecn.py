"""Economic Census core business statistics (ecnbasic) 2012, 2017, 2022: establishments, paid employees, annual payroll and sales by NAICS sector,
Nebraska state, county and place (city/village/town; 2022 'economic place').

Every 5 years only (2012, 2017, 2022; the 2007 and earlier censuses are before 2010 and not in the Census API). No race detail: the Economic Census does
not classify establishments by owner race (owner race is in abs.py / sbo.py). Coverage excludes crop and animal production, railroads, government, etc.
(sector 11 is only partly covered), so these are NOT comparable to CBP totals.
Rows: the 30 INDLEVEL=2 industry aggregates the Census publishes (sectors and combined sectors), all tax status (TAXSTAT 00) and all types of operation (TYPOP 00).
Dollars NOMINAL (published in $1,000, converted). Cells the Census does not return are NOT zero: a county x sector missing from the response is 'not published'.
"""
import collections, json, sys
import common as K

SRC = "U.S. Census Bureau, Economic Census of the United States, Core Statistics (ecnbasic)"
SECT = {"11": "Agriculture, forestry, fishing and hunting", "21": "Mining, quarrying, and oil and gas extraction", "22": "Utilities", "23": "Construction",
        "31-33": "Manufacturing", "42": "Wholesale trade", "44-45": "Retail trade", "48-49": "Transportation and warehousing", "51": "Information",
        "52": "Finance and insurance", "53": "Real estate and rental and leasing", "54": "Professional, scientific, and technical services",
        "55": "Management of companies and enterprises", "56": "Administrative and support and waste management and remediation services",
        "61": "Educational services", "62": "Health care and social assistance", "71": "Arts, entertainment, and recreation",
        "72": "Accommodation and food services", "81": "Other services (except public administration)"}
YEARS = {2012: "NAICS2012", 2017: "NAICS2017", 2022: "NAICS2022"}


def declare(st):
    d = "Economic Census 5-year census of establishments with paid employees (non-employer businesses and some sectors are excluded)."
    st.declare("econdev_ecn_establishments_by_sector", "Establishments by industry sector (Economic Census)", "count", 0, "neutral", "Economic Census number of establishments by NAICS sector (measure field). " + d,
               SRC, "none", "No race detail in the source.", False, "n/a", "business_by_industry")
    st.declare("econdev_ecn_employment_by_sector", "Paid employees by industry sector (Economic Census)", "count", 0, "neutral", "Economic Census paid employees for the pay period including March 12, by NAICS sector. " + d,
               SRC, "none", "No race detail in the source.", False, "n/a", "business_by_industry")
    st.declare("econdev_ecn_annual_payroll_by_sector", "Annual payroll by industry sector (Economic Census)", "usd", 0, "neutral", "Economic Census annual payroll by NAICS sector, NOMINAL dollars of the census year (published in $1,000). " + d,
               SRC, "none", "No race detail in the source.", False, "nominal", "business_by_industry")
    st.declare("econdev_ecn_sales_by_sector", "Sales, value of shipments or revenue by industry sector (Economic Census)", "usd", 0, "neutral", "Economic Census sales, value of shipments or revenue by NAICS sector, NOMINAL dollars of the census year (published in $1,000). " + d,
               SRC, "none", "No race detail in the source.", False, "nominal", "business_by_industry")


def run():
    K.use_cache("ecn")
    st = K.Stage("ecn"); declare(st)
    bridge = K.ne_places()
    notes = collections.Counter()
    for y, nv in YEARS.items():
        nmv = "GEO_TTL" if y == 2012 else "NAME"
        for gt, gf, gi in (("state", "state:31", None), ("county", "county:*", "state:31"), ("place", "economic place:*" if y == 2022 else "place:*", "state:31")):
            p = {"get": f"{nmv},ESTAB,EMP,PAYANN,RCPTOT,{nv},TAXSTAT,TYPOP,INDLEVEL", "for": gf, "INDLEVEL": "2", "TAXSTAT": "00", "TYPOP": "00"}
            if gi: p["in"] = gi
            rows = K.census(f"{y}/ecnbasic", p, f"ecn{gt}")
            for r in rows:
                code = r[nv]
                if code not in SECT:
                    notes[("code_not_in_site_sector_list", code)] += 1
                    continue
                if gt == "state":
                    gid, nm = "31", "Nebraska"
                elif gt == "county":
                    gid, nm = "31" + r["county"], r[nmv]
                else:
                    pl = r.get("economic place") or r.get("place") or ""
                    n = r[nmv]
                    if n.startswith("Balance of") or n.split(",")[0].endswith(" County"):
                        continue
                    gid = "31" + pl[-5:]
                    if gid not in bridge:
                        notes[("place_not_in_bridge", y)] += 1
                        continue
                    nm = bridge[gid]["name"]
                for ind, var, mult, unit in (("econdev_ecn_establishments_by_sector", "ESTAB", None, "count"), ("econdev_ecn_employment_by_sector", "EMP", None, "count"),
                                             ("econdev_ecn_annual_payroll_by_sector", "PAYANN", 1000, "usd"), ("econdev_ecn_sales_by_sector", "RCPTOT", 1000, "usd")):
                    raw = r.get(var)
                    v = K.num(raw)
                    v = v * mult if (v is not None and mult) else v
                    inferred = False
                    if v == 0:
                        # The Census API ships a withheld Economic Census cell as 0 WITHOUT a flag column (verified for NES where the bulk file shows D). A returned row whose establishments,
                        # employees, payroll or sales is 0 cannot be a measured zero (a row exists only for an industry with establishments), so the cell is null, marked inferred.
                        v, inferred = None, True
                    rse = K.num(r.get(var + "_S")) if var + "_S" in r else None
                    st.add(ind, st.meta[ind]["label"], gt, gid, nm, y, v, unit, f"ECN-{y}", "ECNBASIC", "all", measure=SECT[code], vintage=str(y),
                           reason=None if v is not None else ("api_zero_treated_as_withheld_inferred" if inferred else "not_published"), flag=("inferred_D" if inferred else (raw if (v is None and raw not in (None, "")) else None)))
            print("ecn", y, gt, len(rows), flush=True)
    print("notes", dict(notes))
    return st, notes


if __name__ == "__main__":
    st, notes = run()
    st.write("geo_indicators_econdev_ecn_state_county_place_2012_2022.json", "scripts/data-pull/econ_dev/ecn.py", SRC, "ecnbasic INDLEVEL 2 (sectors), TAXSTAT 00, TYPOP 00",
             "Economic Census years 2012, 2017, 2022 only; no owner race; not comparable to CBP totals")
    st.ledger(K.NOTES / "coverage-ledger-econ-dev-ecn.csv")
