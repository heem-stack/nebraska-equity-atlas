"""Every current Nebraska ZCTA x every race group x every ACS vintage 2015-2024 for the economics/workforce ACS indicators.
Suppressed / unpublished cells are KEPT as rows (value null, suppressed true, suppression_reason) so coverage is auditable.
Writes per-year files:
  geo_indicators_economics_acs5_labor_zcta_<yr>.json     labor force (3)\n  geo_indicators_economics_acs5_poverty_income_zcta_<yr>.json  poverty, child poverty, median hh / per capita / family income
  geo_indicators_economics_acs5_earnings_zcta_<yr>.json   B20017 earnings (4)
  geo_indicators_workforce_acs5_occupation_zcta_<yr>.json C24010 occupation mix (5), 2019+ only
(SNAP B22005 and commute B08105 are owned by the health/social/infra session; not pulled here.)
Usage: python zcta_all.py [--years 2015-2024]"""
import argparse
import acs_race_core as C
import _cli, _lib as L
import b19001_income_distribution, b19083_gini, c23002_labor_force, b17001_poverty, b17001_poverty_child, b19_income, b20017_earnings, c24010_occupation

GROUPS = [
    ("geo_indicators_economics_acs5_labor_zcta_{y}.json", "ACS 5-year labor force (B23025 all races, C23002A-I)",
     [("c23002", c23002_labor_force.SPEC)], 2010),
    ("geo_indicators_economics_acs5_poverty_income_zcta_{y}.json", "ACS 5-year poverty and income (B17001, B17020, B19013, B19301, B19113; A-I)",
     [("b17001", b17001_poverty.SPEC), ("b17020", b17001_poverty_child.SPEC),
      ("b19013", b19_income.SPECS["B19013"]), ("b19301", b19_income.SPECS["B19301"]), ("b19113", b19_income.SPECS["B19113"])], 2010),
    ("geo_indicators_economics_acs5_earnings_zcta_{y}.json", "ACS 5-year earnings by sex (B20017A-I)",
     [("b20017", b20017_earnings.SPEC)], 2010),
    ("geo_indicators_economics_acs5_income_distribution_zcta_{y}.json", "ACS 5-year household income distribution (B19001A-I) and Gini (B19083, all races)",
     [("b19001", b19001_income_distribution.SPEC), ("b19083", b19083_gini.SPEC)], 2010),
    ("geo_indicators_workforce_acs5_occupation_zcta_{y}.json", "ACS 5-year occupation mix (C24010A-I)",
     [("c24010", c24010_occupation.SPEC)], 2010),
]

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2015-2024"); ap.add_argument("--only", default="")
    a = ap.parse_args(); y0, _, y1 = a.years.partition("-")
    zl = _cli.zcta_list()
    for y in range(int(y0), int(y1) + 1):
        for fname, desc, specs, first in GROUPS:
            if y < first or (a.only and a.only not in fname):
                continue
            rows = []
            for tag, spec in specs:
                rows += C.run(spec, ["zcta"], [y], tag=tag, zcta_list=zl)
            out = fname.format(y=y)
            C.write_output(L.DATA_DIR / out, rows, {
                "output_file": out, "source": "Census ACS 5-year (api.census.gov/data/<yr>/acs/acs5), zip code tabulation area",
                "tables": desc, "vintages": [y], "geo_levels": ["zcta"],
                "indicators": sorted({r["indicator_id"] for r in rows}), "scale": "percent 0-100; usd",
                "script": "scripts/data-pull/economics/zcta_all.py",
                "note": "586 current NE ZCTAs; null cells kept as suppressed rows with suppression_reason"})
