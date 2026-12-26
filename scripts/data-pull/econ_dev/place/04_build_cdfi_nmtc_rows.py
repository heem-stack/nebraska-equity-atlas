"""Step 4: CDFI-certified institutions (headquarters counts) and New Markets Tax Credit investments (QLICI dollars, project counts) for Nebraska.

CDFI Fund list of currently certified CDFIs (as of 2026-11-16): counts by HEADQUARTERS location (state, county via headquarters city, ZCTA of the headquarters ZIP when it is a current
Census ZCTA). The list gives no service area, so counts say where an institution is based, not where it lends. 'Native CDFI' is the list's own Y/N flag.
CDFI Fund NMTC Public Data Release FY2025 (2003-2023): the Projects sheet gives each project's QLICI amount (nominal dollars, as published, origination year) in one
2020 census tract; multi-tract projects are carried at the tract the release lists (flag multi_tract in the tract rows). Dollars are nominal and are not inflation-adjusted.
Output: public/data/geo_indicators_econdev_place_cdfi_nmtc_2003_2026.json
"""
import json, re, sys
from collections import defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C

D = json.loads((C.CACHE / "designations_raw.json").read_text(encoding="utf-8"))
tr_cw, co_cw, zc_cw, pl_cw = C.geo_maps()
COUNTY_IDS = sorted(co_cw)
rows = []

# ---- CDFI
city_county = {}
_rc = json.loads((C.DATA / "geo_rural_classification.json").read_text(encoding="utf-8-sig"))["places"]   # primary_county per place (topic-rural-data, Census 2020 place-county parts)
for g, r in _rc.items():
    nm = r["name"].replace(", NE", "").strip().lower()
    r.get("primary_county") and city_county.setdefault(nm, set()).add(r["primary_county"])
cd = D["cdfi"]
unmapped = []
by_county, by_zcta, by_county_native, by_zcta_native = defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int)
for c in cd["ne"]:
    cc = city_county.get((c["city"] or "").strip().lower(), set())
    cid = next(iter(cc)) if len(cc) == 1 else None
    if not cid:
        unmapped.append(c["name"])
    z = c["zip"] if c["zip"] in zc_cw else None
    nat = c["native"] == "Y"
    if cid:
        by_county[cid] += 1
        by_county_native[cid] += nat
    if z:
        by_zcta[z] += 1
        by_zcta_native[z] += nat
common = dict(source="CDFI Fund, List of Currently Certified CDFIs (as of 2026-11-16)", table="CDFI certified list", vintage="headquarters address", period="as of 2026-11-16", year=2026, quality_flag="official_list")
for iid, lab, cnt_c, cnt_z, native in [("econdev_cdfi_certified_count", "Certified CDFIs headquartered in the area", by_county, by_zcta, False),
                                       ("econdev_cdfi_native_certified_count", "Certified Native CDFIs headquartered in the area", by_county_native, by_zcta_native, True)]:
    state_n = sum(1 for c in cd["ne"] if (c["native"] == "Y") or not native)
    rows.append(C.row(indicator_id=iid, indicator=lab, geography_id="31", geography_name="Nebraska", geography_level="state", value=state_n, unit="count", **common))
    for cid in COUNTY_IDS:
        rows.append(C.row(indicator_id=iid, indicator=lab, geography_id=cid, geography_name=co_cw[cid], geography_level="county", value=int(cnt_c.get(cid, 0)), unit="count", **common))
    for z, n in sorted(cnt_z.items()):
        rows.append(C.row(indicator_id=iid, indicator=lab, geography_id=z, geography_name=zc_cw[z]["name"], geography_level="zcta", value=int(n), unit="count", **common))

# ---- NMTC projects
proj = D["nmtc_projects_ne"]
tp = defaultdict(lambda: [0.0, 0, False])
cp = defaultdict(lambda: [0.0, 0])
sp = defaultdict(lambda: [0.0, 0])
for p in proj:
    yr = int(p["Origination Year"])
    amt = float(p["Project QLICI Amount"])
    g = p["2020 Census Tract"]
    k = (g, yr)
    tp[k][0] += amt; tp[k][1] += 1; tp[k][2] = tp[k][2] or p["Multi-Tract Project"] == "YES"
    cp[(g[:5], yr)][0] += amt; cp[(g[:5], yr)][1] += 1
    sp[yr][0] += amt; sp[yr][1] += 1
years = list(range(2003, 2024))
ncommon = dict(source="CDFI Fund, FY2025 NMTC Public Data Release (2003-2023), Projects sheet", table="NMTC projects", vintage="2020 census tract of project", quality_flag="official_release")
A_ID, A_LAB = "econdev_nmtc_qlici_dollars", "NMTC qualified low-income community investment (QLICI) dollars, nominal"
N_ID, N_LAB = "econdev_nmtc_project_count", "NMTC projects financed (count)"
for yr in years:
    for iid, lab, unit, idx in ((A_ID, A_LAB, "usd", 0), (N_ID, N_LAB, "count", 1)):
        rows.append(C.row(indicator_id=iid, indicator=lab, geography_id="31", geography_name="Nebraska", geography_level="state", value=sp[yr][idx] if yr in sp else 0, year=yr, unit=unit,
                          period=f"origination year {yr}", **ncommon))
        for cid in COUNTY_IDS:
            v = cp[(cid, yr)][idx] if (cid, yr) in cp else 0
            rows.append(C.row(indicator_id=iid, indicator=lab, geography_id=cid, geography_name=co_cw[cid], geography_level="county", value=v, year=yr, unit=unit,
                              period=f"origination year {yr}", **ncommon))
for (g, yr), (amt, n, multi) in sorted(tp.items()):
    nm = tr_cw[g]["name"] if g in tr_cw else f"Census Tract {g[5:]}, NE"
    for iid, lab, unit, v in ((A_ID, A_LAB, "usd", amt), (N_ID, N_LAB, "count", n)):
        rows.append(C.row(indicator_id=iid, indicator=lab, geography_id=g, geography_name=nm, geography_level="tract", value=v, year=yr, unit=unit,
                          period=f"origination year {yr}", **ncommon) | {"multi_tract": bool(multi), "in_site_crosswalk": g in tr_cw})
out = C.DATA / "geo_indicators_econdev_place_cdfi_nmtc_2003_2026.json"
C.write_json(out, rows)
tot = sum(p["Project QLICI Amount"] and float(p["Project QLICI Amount"]) for p in proj)
print("CDFI NE", len(cd["ne"]), "unmapped to county", unmapped, "| NMTC projects", len(proj), "QLICI total $%.0f" % tot, "tract-year cells", len(tp), "| rows", len(rows), "->", out.name)
