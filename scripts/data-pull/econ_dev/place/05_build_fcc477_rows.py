"""Step 5: FCC Form 477 fixed-broadband availability (open substitute for the restricted National Broadband Map / BDC and the fcc.gov county files).

What is RESTRICTED (not bypassed): fcc.gov (Form 477 county data pages, data.fcc.gov API): HTTP 403 Akamai 'Access Denied'; broadbandmap.fcc.gov: HTTP 403; bdc.fcc.gov public API: HTTP 401/403
(registered username + token required). Those carry the 2008-2020 county 'connections per 1,000 households' tiers and the BDC (2022-) availability data.
What is OPEN and loaded here: opendata.fcc.gov (Socrata, public domain U.S. government works, no token) 'Area Table' summaries of the Form 477 deployment data, by county, place
(census designated place / incorporated place) and state: POPULATION by number of providers (0, 1, 2, 3+) for each technology group x advertised speed tier x urban/rural x tribal/non-tribal.
Population base: the FCC's own allocation (not the decennial census); urban/rural from the 2010 Census.  Race: the Area Tables carry no race: race_group = all only.
Availability is ADVERTISED service reported by providers (any location in a block); it overstates actual service and says nothing about adoption or affordability.
Technology letters: a=ADSL, c=cable, f=fiber, o=other wireline, s=satellite, w=fixed wireless. Speed tier = advertised download/upload (25 = 25/3, 100 = 100/10, 1000 = 1000/100 Mbps).
Periods (one per year; December status, June 2021 is the last release): 2016-12, 2017-12, 2018-12, 2019-12, 2020-12, 2021-06. Other releases (2017-06, 2018-06, 2019-06, 2020-06) exist and are
recorded in the ledger but are not staged (one observation per id x area x year).
Run: python -I scripts/data-pull/econ_dev/place/05_build_fcc477_rows.py
"""
import json, sys, urllib.parse
from collections import defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C

SOC = "https://opendata.fcc.gov"
PERIODS = [  # (year, dataset id, release name, period label)
    (2016, "xv2f-wqqz", "Area Table Dec2016", "December 2016"),
    (2017, "fnid-qg8r", "Area Table Dec, 2017 V2", "December 2017"),
    (2018, "wucg-w9k9", "Area Table December 2018", "December 2018"),
    (2019, "ws2a-amik", "Area Table December 2019 V1", "December 2019"),
    (2020, "ymd4-xaiz", "Area Table December 2020", "December 2020"),
    (2021, "xvwq-qtaj", "Area Table June 2021 Status V1", "June 2021"),
]
OTHER_RELEASES = [("Area Table June2017", "yikn-7er3"), ("Area Table June 2018", "cekp-f8tj"), ("Area Table June 2019 Status V2", "udcw-naqn"),
                  ("Area Table June 2020 Status V2", "wxit-5xtm"), ("Area Table June 2020 V1", "ktav-pdj7")]
# (id, label, tech, speed, mode) mode: any = 1 - has_0/total ; two = (has_2 + has_3more)/total
MEASURES = [
    ("fcc477_fixed_any_25_3", "Residents with fixed broadband of 25/3 Mbps or faster advertised, any technology incl. satellite (FCC Form 477)", "acfosw", 25, "any"),
    ("fcc477_terrestrial_any_25_3", "Residents with terrestrial fixed broadband of 25/3 Mbps or faster advertised (FCC Form 477)", "acfow", 25, "any"),
    ("fcc477_terrestrial_any_100_10", "Residents with terrestrial fixed broadband of 100/10 Mbps or faster advertised (FCC Form 477)", "acfow", 100, "any"),
    ("fcc477_terrestrial_any_1000_100", "Residents with terrestrial fixed broadband of 1000/100 Mbps (gigabit) advertised (FCC Form 477)", "acfow", 1000, "any"),
    ("fcc477_terrestrial_2plus_25_3", "Residents with two or more terrestrial fixed broadband providers at 25/3 Mbps or faster advertised (FCC Form 477)", "acfow", 25, "two"),
    ("fcc477_fiber_any_25_3", "Residents with fiber-to-the-premises broadband advertised at 25/3 Mbps or faster (FCC Form 477)", "f", 25, "any"),
]
TECHS = sorted({m[2] for m in MEASURES})
SPEEDS = sorted({m[3] for m in MEASURES})
bridge = C.place_bridge()
tr_cw, co_cw, zc_cw, pl_cw = C.geo_maps()


def soql(ds, q, cache):
    url = f"{SOC}/resource/{ds}.json?" + urllib.parse.urlencode(q)
    return C.http_json(url, cache)


TEXT_SPEED = {"xv2f-wqqz", "fnid-qg8r"}   # Dec 2016 and Dec 2017 V2 store the speed tier as text


def pull(ds, ptype):
    out, off = [], 0
    while True:
        q = {"$where": f"type='{ptype}' AND id like '31%' AND tech in ({','.join(repr(t) for t in TECHS)}) AND speed in ({','.join((repr(str(s)) if ds in TEXT_SPEED else str(s)) for s in SPEEDS)})",
             "$select": "type,id,tech,urban_rural,tribal_non,speed,has_0,has_1,has_2,has_3more", "$order": "id,tech,speed,urban_rural,tribal_non", "$limit": 50000, "$offset": off}
        page = soql(ds, q, f"fcc_{ds}_{ptype}_{off}.json")
        out.extend(page)
        if len(page) < 50000:
            return out
        off += 50000


rows, ledger, dropped_places = [], [], set()
raw_summary = {}
for yr, ds, rel, label in PERIODS:
    meta = C.http_json(f"{SOC}/api/views/{ds}.json", f"fcc_meta_{ds}.json")
    for ptype in ("state", "county", "place"):
        recs = pull(ds, ptype)
        agg = defaultdict(lambda: [0, 0, 0, 0])   # (id, tech, speed) -> sums over urban/rural x tribal/non
        for r in recs:
            a = agg[(r["id"], r["tech"], int(float(r["speed"])))]
            for i, k in enumerate(("has_0", "has_1", "has_2", "has_3more")):
                a[i] += int(float(r[k]))
        raw_summary[(yr, ptype)] = len(recs)
        for (aid, tech, spd), (h0, h1, h2, h3) in agg.items():
            for (iid, lab, mtech, mspeed, mode) in MEASURES:
                if mtech != tech or mspeed != spd:
                    continue
                total = h0 + h1 + h2 + h3
                served = (total - h0) if mode == "any" else (h2 + h3)
                if ptype == "state":
                    gid, gname, glevel, extra = "31", "Nebraska", "state", {}
                elif ptype == "county":
                    if aid not in co_cw:
                        continue
                    gid, gname, glevel, extra = aid, co_cw[aid], "county", {}
                else:
                    b = bridge.get(aid)
                    if not b:
                        dropped_places.add(aid)
                        continue
                    gid, gname, glevel, extra = b["city_id"], b["name"] + ", NE", "place", {"place_fips": aid}
                small = total < 100
                rows.append(C.row(indicator_id=iid, indicator=lab, geography_id=gid, geography_name=gname, geography_level=glevel, value=None if small else round(100 * served / total, 4),
                                  year=yr, unit="percent", numerator=served, denominator=total, suppressed=small, suppression_reason="small_denominator" if small else None,
                                  source=f"FCC Form 477 Area Table ({rel}), opendata.fcc.gov dataset {ds}", table=f"Form 477 Area Table {ds}",
                                  vintage=label, period=label, quality_flag="advertised_availability_not_adoption") | extra)
    ledger.append({"year": yr, "dataset": ds, "release": rel, "period": label, "socrata_updated": C.ts_iso((meta.get("rowsUpdatedAt") or 0) * 1000), "license": (meta.get("license") or {}).get("name")})
    print(yr, label, ds, {k[1]: v for k, v in raw_summary.items() if k[0] == yr})
out = C.DATA / "geo_indicators_econdev_place_fcc477_county_place_2016_2021.json"
C.write_json(out, rows)
C.write_json(C.CACHE / "fcc477_report.json", {"periods": ledger, "other_releases_not_staged": OTHER_RELEASES, "places_not_in_bridge": sorted(dropped_places), "rows": len(rows)}, indent=1)
print("rows", len(rows), "places not in bridge", len(dropped_places), "->", out.name)
