"""LEHD LODES8 (OnTheMap) jobs by race/ethnicity of the WORKER, Nebraska, aggregated from 2020 census blocks to county, tract, place, ZCTA
using the LODES block crosswalk (ne_xwalk.csv.gz). Public domain files from lehd.ces.census.gov (keyless).
  lodes_jobs_by_residence  (RAC)  jobs held by workers who LIVE in the area, by worker race
  lodes_jobs_by_workplace  (WAC)  jobs located in the area, by worker race
Segment S000 (all jobs), JT00 (all job types). Race groups: all C000, white CR01 (White ALONE, any ethnicity - NOT the non-Hispanic
convention used elsewhere), black CR02, aian CR03, asian CR04, nhpi CR05, multiracial CR07, hispanic CT02 (any race). 'other' is not tabulated.
Counts are integers (LODES applies synthetic-data noise; there is no suppression). Zero = no jobs.
Usage: python lodes_jobs_by_race.py [--years 2015-2024]"""
import argparse, gzip, io, json, sys, urllib.request
from pathlib import Path
import pandas as pd
import acs_race_core as C
import _lib as L

BASE = "https://lehd.ces.census.gov/data/lodes/LODES8/ne"
DIR = L.CACHE / "lodes"; DIR.mkdir(exist_ok=True)
RACES = {"all": "C000", "white": "CR01", "black": "CR02", "aian": "CR03", "asian": "CR04", "nhpi": "CR05", "multiracial": "CR07", "hispanic": "CT02"}


def get(url, name):
    p = DIR / name
    if not p.exists():
        data = urllib.request.urlopen(url, timeout=180).read()
        p.write_bytes(data)
        L._log(url, {}, 200, None, False, name)
    else:
        L._log(url, {}, 200, None, True, name)
    return p


def load_xwalk():
    x = pd.read_csv(get(f"{BASE}/ne_xwalk.csv.gz", "ne_xwalk.csv.gz"), dtype=str, compression="gzip")
    return x


def main(y0, y1):
    xw = load_xwalk()
    xw["blk"] = xw["tabblk2020"]
    bridge = {b["place_fips"]: b for b in json.loads((L.DATA_DIR / "geo_place_bridge.json").read_text(encoding="utf-8-sig"))}
    geos = {"county": ("cty", lambda v: v, lambda v: xw.drop_duplicates("cty").set_index("cty")["ctyname"].get(v, v)),
            "tract": ("trct", lambda v: v, None), "zcta": ("zcta", lambda v: v, None), "place": ("stplc", lambda v: v, None)}
    out = {k: [] for k in geos}
    for y in range(y0, y1 + 1):
        for kind, ind in (("rac", "lodes_jobs_by_residence"), ("wac", "lodes_jobs_by_workplace")):
            try:
                p = get(f"{BASE}/{kind}/ne_{kind}_S000_JT00_{y}.csv.gz", f"ne_{kind}_S000_JT00_{y}.csv.gz")
            except Exception as e:
                print("skip", kind, y, e, file=sys.stderr); continue
            df = pd.read_csv(p, dtype={"w_geocode": str, "h_geocode": str}, compression="gzip")
            key = "h_geocode" if kind == "rac" else "w_geocode"
            df = df.rename(columns={key: "blk"}).merge(xw[["blk", "cty", "trct", "zcta", "stplc"]], on="blk", how="left")
            for lvl, (col, _, _) in geos.items():
                sub = df.dropna(subset=[col])
                agg = sub.groupby(col)[list(RACES.values())].sum()
                universe = xw[col].dropna().unique()
                if lvl == "zcta":   # blocks in NE map to ZCTAs that cross the state line (e.g. 51557 IA): keep the 586 current Nebraska ZCTAs only
                    import _cli
                    keepz = set(_cli.zcta_list()); universe = [u for u in universe if u in keepz]; agg = agg[agg.index.isin(keepz)]
                agg = agg.reindex(universe, fill_value=0)
                for gid, rowv in agg.iterrows():
                    for race, c in RACES.items():
                        g = str(gid); nm = g
                        if lvl == "county": nm = f"County {g}"; g_out = g
                        elif lvl == "place":
                            b = bridge.get(g)
                            if not b: continue
                            g_out = b["city_id"]; nm = b["name"]
                        elif lvl == "zcta": g_out = g; nm = f"ZCTA5 {g}"
                        else: g_out = g; nm = f"Census Tract {g}"
                        row = {"indicator_id": ind, "domain": "workforce", "geography_id": g_out, "geography_name": nm, "geo_type": lvl,
                               "race_group": race, "value": float(int(rowv[c])), "year": y, "source": f"LODES8-{y}", "raceth_label": C.LABEL[race],
                               "unit": "count", "suppressed": False, "table": f"LODES8-{kind.upper()}-S000-JT00"}
                        if lvl == "place": row["place_fips"] = g
                        out[lvl].append(row)
            print("  lodes", kind, y, file=sys.stderr, flush=True)
    names = {"31" + r["county"]: r["NAME"] for r in L.acs5(2023, ["NAME"], "county:*", "state:31", cache_name="names")}
    for r in out["county"]: r["geography_name"] = names.get(r["geography_id"], r["geography_name"])
    for lvl, rows in out.items():
        chunks = [(f"{y0}_{y1}", rows)] if lvl == "county" else [(str(y), [r for r in rows if r["year"] == y]) for y in range(y0, y1 + 1)]   # <25 MiB per file
        for span, part in chunks:
            if not part: continue
            out_name = f"geo_indicators_workforce_lodes_{lvl}_{span}.json"
            yrs = sorted({r["year"] for r in part})
            C.write_output(L.DATA_DIR / out_name, part, {"output_file": out_name, "source": "LEHD LODES8 (lehd.ces.census.gov)", "tables": "LODES8 RAC+WAC S000 JT00 aggregated from blocks",
                "vintages": yrs, "geo_levels": [lvl], "indicators": ["lodes_jobs_by_residence", "lodes_jobs_by_workplace"], "scale": "count",
                "script": "scripts/data-pull/economics/lodes_jobs_by_race.py", "note": "white = White alone any ethnicity; counts are noise-infused synthetic LODES; zero = no jobs"})


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2015-2024"); a = ap.parse_args()
    y0, _, y1 = a.years.partition("-"); main(int(y0), int(y1))
