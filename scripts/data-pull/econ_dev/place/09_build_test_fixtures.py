"""Step 9: small known-cell fixtures for __tests__/econ-dev-place.test.ts (jest never touches the network).

Each fixture cell carries the RAW source values (as the source publishes them) plus the staged row's value, so the test re-derives the staged number with its own TypeScript
implementation of the rule (FCC share, ACS proportion and MOE, designation population share and composition).
Run: python -I scripts/data-pull/econ_dev/place/09_build_test_fixtures.py
"""
import json, random, sys, urllib.parse
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C

rnd = random.Random(20261224)
OUT = C.ROOT / "__tests__" / "fixtures" / "econ-dev-place-known-cells.json"
fx = {"built_at": C.now_iso(), "note": "raw source values + staged values for deterministic re-derivation in jest (no network)"}

# --- designation populations: all designated tracts of two counties, raw tract counts and the staged county rows
P = json.loads((C.CACHE / "populations.json").read_text(encoding="utf-8"))
D = json.loads((C.CACHE / "designations_raw.json").read_text(encoding="utf-8"))
rows = json.loads((C.DATA / "geo_indicators_econdev_place_designations_2018_2027.json").read_text(encoding="utf-8"))
idx = {(r["indicator_id"], r["geography_id"], r["race_group"], r["year"]): r for r in rows}
cases = []
for prog, yr, vint, tracts in (("oz", 2018, "2010", D["oz2018"]["cdfi_dbf_ne"]), ("qct", 2025, "2020", list(D["qct"]["B"]["ne"])), ("nmtc_lic", 2020, "2020", [g for g, v in D["nmtc_lic"].items() if v["NMTC_LIC_INC"] == 1])):
    for county in ("31055", "31109", "31157"):
        tl = [g for g in tracts if g[:5] == county]
        cases.append({"programme": prog, "year": yr, "vintage": vint, "county": county, "designated_tracts": tl,
                      "tract_pop": {g: {s: P[vint]["tract"][g][s] for s in ("all", "black", "white", "hispanic")} for g in tl},
                      "county_pop": {s: P[vint]["county"][county][s] for s in ("all", "black", "white", "hispanic")},
                      "staged": {f"{suf}:{s}": (idx.get((f"econdev_{prog}_{suf}", county, s, yr)) or {}).get("value") for suf in ("pop", "pop_share", "pop_composition") for s in ("all", "black", "white", "hispanic")},
                      "staged_count": (idx.get((f"econdev_{prog}_tract_count", county, "all", yr)) or {}).get("value")})
fx["designation_cases"] = cases
fx["designation_totals"] = {"oz_2018": len(D["oz2018"]["cdfi_dbf_ne"]), "oz_2027": len(D["oz2027"]["treasury_ne"]), "qct_2024": len(D["qct"]["A"]["ne"]), "qct_2025": len(D["qct"]["B"]["ne"]),
                            "qct_2027": len(D["qct"]["C"]["ne"]), "nmtc_lic": sum(1 for v in D["nmtc_lic"].values() if v["NMTC_LIC_INC"] == 1), "persistent_poverty": len(D["persistent_poverty"]),
                            "oz_eligible_2027": sum(1 for v in D["oz2027"]["eligible_ne_treasury"].values() if v["eligible_lic"] == "1"), "cdfi_ne": len(D["cdfi"]["ne"]),
                            "oz_national_cdfi_shapefile": 8764}
fx["state_pop_2020"] = P["2020"]["state"]["31"]

# --- FCC cells: raw rows from the cached per-cell SoQL pages (verification step) for sampled staged cells
fr = json.loads((C.DATA / "geo_indicators_econdev_place_fcc477_county_place_2016_2021.json").read_text(encoding="utf-8"))
PER = {2016: "xv2f-wqqz", 2017: "fnid-qg8r", 2018: "wucg-w9k9", 2019: "ws2a-amik", 2020: "ymd4-xaiz", 2021: "xvwq-qtaj"}
TEXTS = {"xv2f-wqqz", "fnid-qg8r"}
MEAS = {"fcc477_fixed_any_25_3": ("acfosw", 25, "any"), "fcc477_terrestrial_any_25_3": ("acfow", 25, "any"), "fcc477_terrestrial_any_100_10": ("acfow", 100, "any"),
        "fcc477_terrestrial_any_1000_100": ("acfow", 1000, "any"), "fcc477_terrestrial_2plus_25_3": ("acfow", 25, "two"), "fcc477_fiber_any_25_3": ("f", 25, "any")}
fcc = []
cands = [r for r in fr if r["geography_level"] in ("county", "state") and r["year"] in (2016, 2020, 2021)] + [r for r in fr if r["geography_level"] == "place" and r["suppressed"]][:2]
for r in rnd.sample(cands, 12):
    ds = PER[r["year"]]
    tech, spd, mode = MEAS[r["indicator_id"]]
    pid = r["geography_id"] if r["geography_level"] != "place" else r["place_fips"]
    spv = f"'{spd}'" if ds in TEXTS else str(spd)
    q = {"$where": f"id='{pid}' AND tech='{tech}' AND speed={spv}", "$select": "urban_rural,tribal_non,has_0,has_1,has_2,has_3more", "$limit": 50}
    page = C.http_json(f"https://opendata.fcc.gov/resource/{ds}.json?" + urllib.parse.urlencode(q), f"fx_fcc_{ds}_{pid}_{tech}_{spd}.json")
    fcc.append({"indicator_id": r["indicator_id"], "geography_id": r["geography_id"], "year": r["year"], "mode": mode, "raw_rows": page, "staged_value": r["value"], "staged_numerator": r["numerator"],
                "staged_denominator": r["denominator"], "suppressed": r["suppressed"]})
fx["fcc_cells"] = fcc

# --- ACS cells: raw E/M for the cells used, from the Census API (cached), plus staged value and MOE
sys.path.insert(0, str(C.ROOT / "scripts" / "data-pull" / "economics"))
SPECS = {"econdev_acs5_b28002_fixed_broadband_pct": ("B28002", [7], [1]), "econdev_acs5_b28005_seniors65_no_broadband_pct": ("B28005", [16, 18, 19], [14]),
         "econdev_acs5_b28005_adults18_64_no_computer_pct": ("B28005", [13], [8]), "econdev_acs1_b28002_broadband_any_pct": ("B28002", [4], [1]),
         "econdev_acs1_b28009_persons_no_computer_pct": ("B28009", [6], [1])}
acs = []
for f, ds in (("statecounty_2017_2024", "acs5"), ("acs1_2013_2024", "acs1")):
    pool = [r for r in json.loads((C.DATA / f"geo_indicators_econdev_place_acs_broadband_{f}.json").read_text(encoding="utf-8")) if r["indicator_id"] in SPECS and r["geography_level"] in ("county", "state")]
    for r in rnd.sample([x for x in pool if not x["suppressed"]], 5) + [x for x in pool if x["suppressed"]][:1]:
        table, nc, dc = SPECS[r["indicator_id"]]
        tab = table if table != "B28009" else ("B28009(A-G)")
        letters = [""] if table != "B28009" else (["B"] if r["race_group"] == "black" else (list("ABCDEFG") if r["race_group"] == "all" else [{"white": "H", "aian": "C", "asian": "D", "nhpi": "E", "multiracial": "G", "hispanic": "I", "other": "F"}[r["race_group"]]]))
        cells = sorted(set(nc + dc))
        vs = ",".join(f"{table}{l}_{c:03d}{s}" for l in letters[:1] for c in cells for s in ("E", "M"))
        raw = []
        for l in letters:
            vs = ",".join(f"{table}{l}_{c:03d}{s}" for c in cells for s in ("E", "M"))
            geo = {"for": "state:31"} if r["geography_level"] == "state" else {"for": f"county:{r['geography_id'][2:]}", "in": "state:31"}
            d = C.L.fetch_json(f"https://api.census.gov/data/{r['year']}/acs/{ds}", dict({"get": vs}, **geo), "fx_acs")
            hdr, vals = d[0], d[1]
            rec = dict(zip(hdr, vals))
            raw.append({str(c): [rec[f"{table}{l}_{c:03d}E"], rec[f"{table}{l}_{c:03d}M"]] for c in cells})
        acs.append({"indicator_id": r["indicator_id"], "geography_id": r["geography_id"], "geography_level": r["geography_level"], "race_group": r["race_group"], "year": r["year"],
                    "num_cells": nc, "den_cells": dc, "raw_tables": raw, "staged_value": r["value"], "staged_moe": r["moe"], "staged_numerator": r["numerator"], "staged_denominator": r["denominator"],
                    "suppressed": r["suppressed"], "suppression_reason": r["suppression_reason"]})
fx["acs_cells"] = acs
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(json.dumps(fx, indent=1), encoding="utf-8")
print("fixtures:", len(cases), "designation cases,", len(fcc), "fcc cells,", len(acs), "acs cells ->", OUT)
