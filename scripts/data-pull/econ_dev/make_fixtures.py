"""Builds __tests__/fixtures/econ-dev-known-cells.json: anchor cells fetched FRESH from the Census API (not from the staged files), so the jest tests compare the
staged data with values read by a different path. No keys are written. Re-run only to refresh anchors."""
import json
import common as K

OUT = K.ROOT / "__tests__" / "fixtures" / "econ-dev-known-cells.json"


def one(path, params, tag):
    rows = K.census(path, params, tag)
    return rows[0] if rows else None


def run():
    K.use_cache("fixtures")
    fx = {"note": "Anchor values fetched live from api.census.gov by make_fixtures.py (key-free). Dollars below are already converted from $1,000 to dollars.", "cells": []}
    add = lambda **k: fx["cells"].append(k)
    # CBP state 2012 and 2010 (API), county Douglas 2013
    for y, nv in ((2012, "NAICS2012"), (2010, "NAICS2007")):
        r = one(f"{y}/cbp", {"get": f"ESTAB,EMP,PAYANN,EMPSZES,{nv}", "for": "state:31", nv: "00", "EMPSZES": "001"}, "fx")
        for ind, var, m in (("cbp_establishments", "ESTAB", 1), ("cbp_employment", "EMP", 1), ("cbp_annual_payroll", "PAYANN", 1000)):
            add(file="geo_indicators_econdev_cbp_state_county_2010_2023.json", indicator_id=ind, geography_id="31", year=y, race_group="all", measure=None, value=K.num(r[var]) * m)
    r = one("2013/cbp", {"get": "ESTAB,EMP,PAYANN,EMPSZES,NAICS2012", "for": "county:055", "in": "state:31", "NAICS2012": "00", "EMPSZES": "001"}, "fx")
    for ind, var, m in (("cbp_establishments", "ESTAB", 1), ("cbp_employment", "EMP", 1), ("cbp_annual_payroll", "PAYANN", 1000)):
        add(file="geo_indicators_econdev_cbp_state_county_2010_2023.json", indicator_id=ind, geography_id="31055", year=2013, race_group="all", measure=None, value=K.num(r[var]) * m)
    # CBP ZIP 2019 (API) for the Omaha ZIP 68102
    r = one("2019/cbp", {"get": "ESTAB,EMP,PAYANN,EMPSZES,NAICS2017", "for": "zip code:68102", "NAICS2017": "00", "EMPSZES": "001"}, "fx")
    for ind, var, m in (("cbp_establishments", "ESTAB", 1), ("cbp_employment", "EMP", 1), ("cbp_annual_payroll", "PAYANN", 1000)):
        add(file="geo_indicators_econdev_cbp_zip_2010_2023.json", indicator_id=ind, geography_id="68102", year=2019, race_group="all", measure=None, value=K.num(r[var]) * m)
    # NES state 2010 and Douglas 2012
    r = one("2010/nonemp", {"get": "NESTAB,NRCPTOT,RCPSZES,NAICS2007", "for": "state:31", "NAICS2007": "00", "RCPSZES": "001"}, "fx")
    add(file="geo_indicators_econdev_nonemp_state_county_2010_2024.json", indicator_id="nonemployer_establishments", geography_id="31", year=2010, race_group="all", measure=None, value=K.num(r["NESTAB"]))
    add(file="geo_indicators_econdev_nonemp_state_county_2010_2024.json", indicator_id="nonemployer_receipts", geography_id="31", year=2010, race_group="all", measure=None, value=K.num(r["NRCPTOT"]) * 1000)
    r = one("2012/nonemp", {"get": "NESTAB,NRCPTOT,RCPSZES,NAICS2012", "for": "county:055", "in": "state:31", "NAICS2012": "00", "RCPSZES": "001"}, "fx")
    add(file="geo_indicators_econdev_nonemp_state_county_2010_2024.json", indicator_id="nonemployer_establishments", geography_id="31055", year=2012, race_group="all", measure=None, value=K.num(r["NESTAB"]))
    # BDS state 2022 and Douglas 2015
    r = one("timeseries/bds", {"get": "YEAR,FIRM,ESTAB,EMP,NET_JOB_CREATION", "for": "state:31", "YEAR": "2022"}, "fx")
    for ind, var in (("econdev_bds_firms", "FIRM"), ("econdev_bds_establishments", "ESTAB"), ("econdev_bds_employment", "EMP"), ("econdev_bds_net_job_creation", "NET_JOB_CREATION")):
        add(file="geo_indicators_econdev_bds_state_county_2010_2023.json", indicator_id=ind, geography_id="31", year=2022, race_group="all", measure=None, value=K.num(r[var]))
    r = one("timeseries/bds", {"get": "YEAR,FIRM,EMP", "for": "county:055", "in": "state:31", "YEAR": "2015"}, "fx")
    add(file="geo_indicators_econdev_bds_state_county_2010_2023.json", indicator_id="econdev_bds_firms", geography_id="31055", year=2015, race_group="all", measure=None, value=K.num(r["FIRM"]))
    # SBO 2012 state, all owners and Black owners
    for race, (rg, eg) in (("all", ("00", "001")), ("black", ("40", "001"))):
        r = one("2012/sbo/cs", {"get": "FIRMALL,FIRMPDEMP,FIRMNOPD,RCPALL,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,NAICS2012", "for": "state:31", "NAICS2012": "00", "RACE_GROUP": rg, "ETH_GROUP": eg,
                                      "SEX": "001", "VET_GROUP": "001", "EMPSZFI": "001", "RCPSZFI": "001"}, "fx")
        for ind, var, m in (("econdev_sbo_all_firms", "FIRMALL", 1), ("econdev_sbo_employer_firms", "FIRMPDEMP", 1), ("econdev_sbo_nonemployer_firms", "FIRMNOPD", 1), ("econdev_sbo_all_firm_receipts", "RCPALL", 1000)):
            v = K.num(r[var])
            add(file="geo_indicators_econdev_sbo_ase_state_county_place_2012_2016.json", indicator_id=ind, geography_id="31", year=2012, race_group=race, measure=None, value=None if v is None else v * m)
    # ABS 2017 vintage state employer firms, Black owners
    r = one("2017/abscs", {"get": "FIRMPDEMP,FIRMPDEMP_F,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,NAICS2017", "for": "state:31", "NAICS2017": "00", "RACE_GROUP": "40", "ETH_GROUP": "001", "SEX": "001", "VET_GROUP": "001"}, "fx")
    add(file="geo_indicators_econdev_abs_state_county_place_2017_2024.json", indicator_id="abs_employer_firms", geography_id="31", year=2017, race_group="black",
        measure=None, value=None if r.get("FIRMPDEMP_F") else K.num(r["FIRMPDEMP"]))
    # ECN 2012 state sector 21 and 2022 retail
    r = one("2012/ecnbasic", {"get": "ESTAB,EMP,PAYANN,RCPTOT,NAICS2012,TAXSTAT,TYPOP", "for": "state:31", "NAICS2012": "21", "TAXSTAT": "00", "TYPOP": "00"}, "fx")
    for ind, var, m in (("econdev_ecn_establishments_by_sector", "ESTAB", 1), ("econdev_ecn_employment_by_sector", "EMP", 1), ("econdev_ecn_annual_payroll_by_sector", "PAYANN", 1000), ("econdev_ecn_sales_by_sector", "RCPTOT", 1000)):
        add(file="geo_indicators_econdev_ecn_state_county_place_2012_2022.json", indicator_id=ind, geography_id="31", year=2012, race_group="all", measure="Mining, quarrying, and oil and gas extraction", value=K.num(r[var]) * m)
    r = one("2022/ecnbasic", {"get": "ESTAB,EMP,NAICS2022,TAXSTAT,TYPOP", "for": "state:31", "NAICS2022": "44-45", "TAXSTAT": "00", "TYPOP": "00"}, "fx")
    add(file="geo_indicators_econdev_ecn_state_county_place_2012_2022.json", indicator_id="econdev_ecn_establishments_by_sector", geography_id="31", year=2022, race_group="all", measure="Retail trade", value=K.num(r["ESTAB"]))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(fx, indent=1), encoding="utf-8")
    print("fixture cells", len(fx["cells"]))


if __name__ == "__main__":
    run()
