"""ZCTA 68969 is a 2010-geography ZCTA retired in the 2020 ZCTA set (public/data/geo_zip_crosswalk.json status zcta_retired_2010_only,
in_geo_crosswalk true). The ACS 5-year vintages 2015-2020 still publish it; the main per-year ZCTA files are restricted to the 586 current
ZCTAs, so those cells were never served. This pulls every economics/workforce ZCTA table for the retired ZCTA(s) only, vintages 2015-2020,
into two NEW files (staged first): economics and workforce. Cells the Census leaves null are kept as explicit suppressed rows.
Usage: python zcta_retired.py"""
import json
import acs_race_core as C
import _lib as L
import zcta_all

STAGE = L.DATA_DIR.parent.parent / "scripts" / "data-pull" / ".stage" / "economics"


def main():
    cw = json.loads((L.DATA_DIR / "geo_zip_crosswalk.json").read_text(encoding="utf-8-sig"))
    retired = sorted(z["zip"] for z in cw["zips"] if z["status"] == "zcta_retired_2010_only")
    print("retired ZCTAs:", retired)
    eco, wf = [], []
    for y in range(2015, 2021):
        for fname, desc, specs, first in zcta_all.GROUPS:
            for tag, spec in specs:
                rows = C.run(spec, ["zcta"], [y], tag=tag + "_ret", zcta_list=retired)
                (wf if "workforce" in fname else eco).extend(rows)
    STAGE.mkdir(parents=True, exist_ok=True)
    for rows, name, dom in ((eco, "geo_indicators_economics_acs5_zcta_retired_2015_2020.json", "economics"),
                            (wf, "geo_indicators_workforce_acs5_occupation_zcta_retired_2015_2020.json", "workforce")):
        C.write_output(STAGE / name, rows, {
            "output_file": name, "source": "Census ACS 5-year (api.census.gov/data/<yr>/acs/acs5), zip code tabulation area",
            "tables": "same tables as the per-year ZCTA files", "vintages": list(range(2015, 2021)), "geo_levels": ["zcta"],
            "indicators": sorted({r["indicator_id"] for r in rows}), "scale": "percent 0-100; usd", "script": "scripts/data-pull/economics/zcta_retired.py",
            "note": f"retired 2010 ZCTA(s) {retired}: published in ACS vintages 2015-2020, absent from the 2020 ZCTA set"})


if __name__ == "__main__":
    main()
