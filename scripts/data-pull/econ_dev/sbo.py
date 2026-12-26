"""Survey of Business Owners 2012 (SBO; state, county, place) and Annual Survey of Entrepreneurs 2014-2016 (ASE; state), by race of OWNER.

These are the pre-2017 predecessors of the Annual Business Survey (ABS, abs.py). They are kept as SEPARATE indicator ids (econdev_sbo_*, econdev_ase_*)
because the surveys differ in design (SBO is a 5-year sample of all firms incl. nonemployers; ASE is an annual sample of employer firms; ABS employer
estimates come from a different frame), and Census does not publish them as one comparable series. The 2007 SBO and earlier are before 2010 and are
not pulled (the 2007 SBO is not in the Census API). SBO 2012 is the ONLY source of owner-race business counts for places before 2017.
Race = race of OWNER(S), groups overlap (never summed), Hispanic any race. Dollars NOMINAL (published in $1,000).
A cell the Census flags (*_F) is null (never 0): SBO flags N = not available, S = does not meet publication standards, D = withheld, a-m = employment size range.
"""
import json, collections, sys
import common as K

SRC_SBO = "U.S. Census Bureau, Survey of Business Owners (SBO) 2012, Company Summary"
SRC_ASE = "U.S. Census Bureau, Annual Survey of Entrepreneurs (ASE), Company Summary"
MAP = {"all": ("00", "001"), "white": ("30", "001"), "black": ("40", "001"), "aian": ("50", "001"),
       "asian": ("60", "001"), "nhpi": ("70", "001"), "hispanic": ("00", "020")}
EMPBAND = {"a": "0-19 employees", "b": "20-99 employees", "c": "100-249 employees", "e": "250-499 employees", "f": "500-999 employees", "g": "1,000-2,499 employees",
           "h": "2,500-4,999 employees", "i": "5,000-9,999 employees", "j": "10,000-24,999 employees", "k": "25,000-49,999 employees", "l": "50,000-99,999 employees", "m": "100,000 or more employees"}
FLAGWHY = {"D": "withheld_to_avoid_disclosing_a_firm", "S": "does_not_meet_publication_standards", "X": "not_applicable", "N": "not_available", "A": "not_available", "W": "withheld", "O": "not_available"}
RACE_NOTE = ("Race and ethnicity of the business OWNER(S), not of workers. A firm is counted in each race group represented among its owners, so groups overlap and must not be summed; "
             "Hispanic is any race; White is not limited to non-Hispanic.")
SECT = {"11": "Agriculture, forestry, fishing and hunting", "21": "Mining, quarrying, and oil and gas extraction", "22": "Utilities", "23": "Construction",
        "31-33": "Manufacturing", "42": "Wholesale trade", "44-45": "Retail trade", "48-49": "Transportation and warehousing", "51": "Information",
        "52": "Finance and insurance", "53": "Real estate and rental and leasing", "54": "Professional, scientific, and technical services",
        "55": "Management of companies and enterprises", "56": "Administrative and support and waste management and remediation services",
        "61": "Educational services", "62": "Health care and social assistance", "71": "Arts, entertainment, and recreation",
        "72": "Accommodation and food services", "81": "Other services (except public administration)"}
SBO_IDS = [("econdev_sbo_all_firms", "Firms (with or without paid employees) by owner race, 2012", "count", 0, "FIRMALL", None, "All firms: employer plus nonemployer firms."),
           ("econdev_sbo_employer_firms", "Employer firms by owner race, 2012", "count", 0, "FIRMPDEMP", None, "Firms with paid employees."),
           ("econdev_sbo_nonemployer_firms", "Nonemployer firms by owner race, 2012", "count", 0, "FIRMNOPD", None, "Firms without paid employees."),
           ("econdev_sbo_all_firm_receipts", "Sales/receipts of all firms by owner race, 2012", "usd", 0, "RCPALL", 1000, "Sales, receipts or value of shipments of all firms, NOMINAL 2012 dollars (published in $1,000)."),
           ("econdev_sbo_employer_firm_receipts", "Sales/receipts of employer firms by owner race, 2012", "usd", 0, "RCPPDEMP", 1000, "NOMINAL 2012 dollars (published in $1,000)."),
           ("econdev_sbo_nonemployer_firm_receipts", "Receipts of nonemployer firms by owner race, 2012", "usd", 0, "RCPNOPD", 1000, "NOMINAL 2012 dollars (published in $1,000)."),
           ("econdev_sbo_employer_firm_employment", "Employees of employer firms by owner race, 2012", "count", 0, "EMP", None, "Paid employees for the pay period including March 12, 2012."),
           ("econdev_sbo_employer_firm_payroll", "Annual payroll of employer firms by owner race, 2012", "usd", 0, "PAYANN", 1000, "NOMINAL 2012 dollars (published in $1,000).")]


def declare(st):
    for ind, lab, unit, dec, var, mult, d in SBO_IDS:
        st.declare(ind, lab, unit, dec, "higher_better", "Survey of Business Owners 2012: " + d, SRC_SBO, "owner_race_any_ethnicity", RACE_NOTE, False,
                   "nominal" if unit == "usd" else "n/a", "business_ownership")
    st.declare("econdev_sbo_all_firm_share", "Share of all firms by owner race, 2012", "percent", 1, "higher_better",
               "Survey of Business Owners 2012: firms (employer plus nonemployer) owned by this race group as a percent of all firms in the area; groups overlap. Numerator and denominator are firm counts.",
               SRC_SBO, "owner_race_any_ethnicity", RACE_NOTE, False, "n/a", "business_ownership")
    for i, nm, u in (("all_firms", "Firms (with or without paid employees)", "count"), ("all_firm_receipts", "Sales/receipts of all firms", "usd")):
        st.declare(f"econdev_sbo_{i}_by_sector", f"{nm} by owner race and industry sector, 2012", u, 0, "higher_better",
                   "Survey of Business Owners 2012 by NAICS 2-digit sector (measure field) and owner race." + (" NOMINAL 2012 dollars (published in $1,000)." if u == "usd" else ""),
                   SRC_SBO, "owner_race_any_ethnicity", RACE_NOTE, False, "nominal" if u == "usd" else "n/a", "business_ownership_by_industry")
    for ind, lab, unit, var in (("econdev_ase_employer_firms", "Employer firms by owner race (ASE)", "count", "FIRMPDEMP"), ("econdev_ase_employer_firm_employment", "Employees of employer firms by owner race (ASE)", "count", "EMP"),
                                ("econdev_ase_employer_firm_payroll", "Annual payroll of employer firms by owner race (ASE)", "usd", "PAYANN"), ("econdev_ase_employer_firm_receipts", "Sales/receipts of employer firms by owner race (ASE)", "usd", "RCPPDEMP")):
        st.declare(ind, lab, unit, 0, "higher_better", "Annual Survey of Entrepreneurs (employer firms only; state level; 2014-2016 vintages)." + (" NOMINAL dollars (published in $1,000)." if unit == "usd" else ""),
                   SRC_ASE, "owner_race_any_ethnicity", RACE_NOTE, False, "nominal" if unit == "usd" else "n/a", "business_ownership")


def V(r, var):
    f = r.get(var + "_F")
    if f not in (None, "", " "):
        return None, f
    return K.num(r.get(var)), None


def run():
    K.use_cache("sbo")
    st = K.Stage("sbo"); declare(st)
    hv = K.Stage("sbo_detail"); declare(hv)
    bridge = K.ne_places()
    drop = collections.Counter(); flags = collections.Counter()
    vars_ = "NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,NUMSEC,NUMSTE," + ",".join(
        f"{v},{v}_F,{v}_S" for v in ("FIRMALL", "FIRMPDEMP", "FIRMNOPD", "RCPALL", "RCPPDEMP", "RCPNOPD", "EMP", "PAYANN")) + ",NAICS2012"
    for gt, gf, gi in (("state", "state:31", None), ("county", "county:*", "state:31"), ("place", "place:*", "state:31")):
        p = {"get": vars_, "for": gf, "NAICS2012": "00"}
        if gi: p["in"] = gi
        rows = [r for r in K.census("2012/sbo/cs", p, f"sbo_{gt}") if r["SEX"] == "001" and r["VET_GROUP"] == "001" and r["EMPSZFI"] == "001" and r["RCPSZFI"] == "001"]
        by = {}
        for r in rows:
            gid = "31" if gt == "state" else ("31" + r["county"] if gt == "county" else "31" + r["place"])
            by[(gid, r["RACE_GROUP"], r["ETH_GROUP"])] = r
        for gid in sorted({k[0] for k in by}):
            if gt == "place" and gid not in bridge:
                drop[gid] += 1; continue
            tot = by.get((gid, "00", "001"))
            for race, (rg, eg) in MAP.items():
                r = by.get((gid, rg, eg))
                if not r:
                    continue
                name = "Nebraska" if gt == "state" else (r["NAME"] if gt == "county" else bridge[gid]["name"])
                for ind, lab, unit, dec, var, mult, d in SBO_IDS:
                    v, f = V(r, var)
                    if v is not None and mult:
                        v = v * mult
                    if f: flags[f] += 1
                    rse = K.num(r.get(var + "_S"))
                    moe = None if (rse is None or v is None) else round(1.645 * v * rse / 100, 2)
                    st.add(ind, lab, gt, gid, name, 2012, v, unit, "SBO-2012", "SBO", race, flag=f, band=(EMPBAND.get(f) if var == "EMP" and f else None),
                           moe=moe, rse=rse, reason=(FLAGWHY.get(f, f"source_flag_{f}") if (v is None and f) else ("not_published" if v is None else None)), vintage="2012",
                           extra={"moe_level": 0.9} if moe is not None else None)
                n, _ = V(r, "FIRMALL"); t = V(tot, "FIRMALL")[0] if tot else None
                st.add("econdev_sbo_all_firm_share", "Share of all firms by owner race, 2012", gt, gid, name, 2012,
                       None if (n is None or not t) else round(100 * n / t, 2), "percent", "SBO-2012", "SBO", race, num_=n, den_=t, vintage="2012",
                       reason=None if (n is not None and t) else "not_published")
        print("SBO", gt, len({k[0] for k in by}), "geographies", flush=True)
    # state sector detail
    vs = ",".join(("NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,NUMSEC,NUMSTE", "FIRMALL,FIRMALL_F,FIRMALL_S,RCPALL,RCPALL_F,RCPALL_S,NAICS2012"))
    rs = [r for r in K.census("2012/sbo/cs", {"get": vs, "for": "state:31", "NAICS2012": "*", "INDLEVEL": "2"}, "sbo_sec")
          if r["SEX"] == "001" and r["VET_GROUP"] == "001" and r["EMPSZFI"] == "001" and r["RCPSZFI"] == "001"]
    for r in rs:
        code = r["NAICS2012"]
        race = next((k for k, v in MAP.items() if v == (r["RACE_GROUP"], r["ETH_GROUP"])), None)
        if code not in SECT or race is None:
            continue
        for ind, var, mult, unit in (("econdev_sbo_all_firms_by_sector", "FIRMALL", None, "count"), ("econdev_sbo_all_firm_receipts_by_sector", "RCPALL", 1000, "usd")):
            v, f = V(r, var)
            v = v * mult if (v is not None and mult) else v
            rse = K.num(r.get(var + "_S")); moe = None if (rse is None or v is None) else round(1.645 * v * rse / 100, 2)
            hv.add(ind, hv.meta[ind]["label"], "state", "31", "Nebraska", 2012, v, unit, "SBO-2012", "SBO", race, measure=SECT[code], flag=f, moe=moe, rse=rse,
                   reason=(FLAGWHY.get(f, f"source_flag_{f}") if (v is None and f) else ("not_published" if v is None else None)), vintage="2012",
                   extra={"moe_level": 0.9} if moe is not None else None)
    # ASE 2014-2016 state
    for y in (2014, 2015, 2016):
        p = {"get": "NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,YIBSZFI,FIRMPDEMP,FIRMPDEMP_S,EMP,EMP_S,PAYANN,PAYANN_S,RCPPDEMP,RCPPDEMP_S,NAICS2012", "for": "state:31", "NAICS2012": "00"}
        try:
            rows = K.census(f"{y}/ase/csa", p, f"ase{y}")
        except RuntimeError as e:
            print("ASE", y, "fail", str(e)[:80], file=sys.stderr); rows = []
        rows = [r for r in rows if r["SEX"] == "001" and r["VET_GROUP"] == "001" and r.get("EMPSZFI", "001") == "001" and r.get("RCPSZFI", "001") == "001" and r.get("YIBSZFI", "001") == "001"]
        for r in rows:
            race = next((k for k, v in MAP.items() if v == (r["RACE_GROUP"], r["ETH_GROUP"])), None)
            if race is None:
                continue
            zero_all = all(K.num(r.get(x)) == 0 for x in ("FIRMPDEMP", "EMP", "PAYANN", "RCPPDEMP"))
            for ind, var, mult, unit in (("econdev_ase_employer_firms", "FIRMPDEMP", None, "count"), ("econdev_ase_employer_firm_employment", "EMP", None, "count"),
                                         ("econdev_ase_employer_firm_payroll", "PAYANN", 1000, "usd"), ("econdev_ase_employer_firm_receipts", "RCPPDEMP", 1000, "usd")):
                v = K.num(r.get(var)); v = v * mult if (v is not None and mult) else v
                inferred = False
                if v == 0 and (zero_all or var != "FIRMPDEMP"):
                    v, inferred = None, True      # ASE has no flag columns; a 0 payroll/receipts/employment for a group with firms (or an all-zero row) is an unpublished cell
                rse = K.num(r.get(var + "_S")); moe = None if (rse is None or v is None) else round(1.645 * v * rse / 100, 2)
                # ASE ships no *_F column: a 0 with an RSE of 0/None for a race group is treated as unpublished only when the all-race row is positive
                st.add(ind, st.meta[ind]["label"], "state", "31", "Nebraska", int(r["YEAR"]), v, unit, f"ASE-{y}", "ASE", race, moe=moe, rse=rse, vintage=str(y),
                       reason=None if v is not None else ("api_zero_treated_as_unpublished_inferred" if inferred else "not_published"), flag="inferred_D" if inferred else None,
                       extra={"moe_level": 0.9} if moe is not None else None)
        print("ASE", y, len(rows), "rows", flush=True)
    print("flags", dict(flags), "places not in bridge", len(drop))
    return st, hv


if __name__ == "__main__":
    st, hv = run()
    st.write("geo_indicators_econdev_sbo_ase_state_county_place_2012_2016.json", "scripts/data-pull/econ_dev/sbo.py", SRC_SBO + "; " + SRC_ASE, "SBO 2012 cs (state, county, place), ASE csa 2014-2016 (state)",
             "SBO 2012 and ASE 2014-2016 are separate ids from the ABS ids on purpose (different survey designs)")
    hv.write("geo_indicators_econdev_sbo_state_detail_2012.json", "scripts/data-pull/econ_dev/sbo.py", SRC_SBO, "SBO 2012 cs sector detail (state)", "State-only sector x owner race, separate file for state shard budget")
    led = K.NOTES / "coverage-ledger-econ-dev-sbo.csv"
    st.ledger(led); hv.ledger(led)
