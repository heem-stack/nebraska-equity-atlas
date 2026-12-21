"""Shared CLI runner for the per-table scripts."""
import argparse
import acs_race_core as C
import _lib as L


def main(spec, tag, prefix, indicators, tables, scale, script, default_levels="state,county", default_years="2015-2024"):
    ap = argparse.ArgumentParser()
    ap.add_argument("--levels", default=default_levels)
    ap.add_argument("--years", default=default_years)
    ap.add_argument("--out", default=None)
    ap.add_argument("--dataset", default="acs5", choices=["acs5", "acs1"])
    a = ap.parse_args()
    if a.dataset != "acs5":
        L.DATASET = a.dataset
        prefix = prefix.replace("_acs5_", f"_{a.dataset}_")
    y0, _, y1 = a.years.partition("-")
    years = list(range(int(y0), int(y1 or y0) + 1))
    levels = a.levels.split(",")
    zl = None
    if "zcta" in levels:
        zl = zcta_list()
    rows = C.run(spec, levels, years, tag=tag, zcta_list=zl)
    span = f"{years[0]}" if len(years) == 1 else f"{years[0]}_{years[-1]}"
    out = a.out or f"{prefix}_{'_'.join(levels)}_{span}.json"
    C.write_output(L.DATA_DIR / out, rows, {
        "output_file": out, "source": f"Census ACS {L.DATASET} (api.census.gov/data/<yr>/acs/{L.DATASET})",
        "tables": tables, "vintages": years, "geo_levels": levels, "indicators": indicators,
        "scale": scale, "script": script})


def zcta_list():
    """Current Nebraska ZCTAs (586) from public/data/geo_zip_crosswalk.json (status zcta_current)."""
    import json
    cw = json.loads((L.DATA_DIR / "geo_zip_crosswalk.json").read_text(encoding="utf-8-sig"))
    return sorted(z["zip"] for z in cw["zips"] if z["status"] == "zcta_current")
