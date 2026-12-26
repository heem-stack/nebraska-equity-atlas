"""Step 8: manifests, indicator metadata and the coverage ledger for the staged place-based econ-dev files.

Reads the staged files in public/data/geo_indicators_econdev_place_*.json (read-only) and writes
  scripts/data-pull/manifests/econ_dev_place.json, econ_dev_place_indicator_metadata.json
  <fix-reports>/coverage-ledger-econ-dev-place.csv
The ledger has one row per measure x geography level x race group (loaded / partially loaded / suppressed) plus one row for every source or year that is restricted,
not published or not yet pulled, with the reason.
Run: python -I scripts/data-pull/econ_dev/place/08_write_metadata_ledger.py
"""
import csv, json, sys
from collections import defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C

FILES = sorted(p.name for p in C.DATA.glob("geo_indicators_econdev_place_*.json") if not p.name.endswith("_suppressed.json"))
RACE_BASIS = ("race alone, any ethnicity, except white (White alone not Hispanic) and hispanic (any race); groups overlap and must never be summed")
UNIT_MAP = {"percent": "percent_0_100", "count": "count", "usd": "usd"}
DES_LABELS = {"oz": "Opportunity Zone", "qct": "HUD Qualified Census Tract", "nmtc_lic": "NMTC low-income community tract", "nmtc_hm": "NMTC high-migration-county flagged tract", "persistent_poverty": "persistent-poverty tract", "oz_eligible": "Opportunity Zone 2.0 eligible tract"}
DES_SRC = {
    "oz": "U.S. Treasury / CDFI Fund designated Qualified Opportunity Zones (2018 list; 2027 cohort under the 2025 law, Treasury data transparency file Oct 2026); HUD ArcGIS second route",
    "qct": "U.S. HUD Qualified Census Tracts (LIHTC), HUD ArcGIS open feature services; list years 2024, 2025, 2027",
    "nmtc_lic": "CDFI Fund New Markets Tax Credit low-income community table (2016-2020 ACS), hosted on HUD ArcGIS NMTC20",
    "nmtc_hm": "CDFI Fund NMTC LIC table (2016-2020 ACS) field HI_MI_CNTY_LIC_TRACT, hosted on HUD ArcGIS NMTC20 (field meaning inferred from its name; not documented in the layer)",
    "persistent_poverty": "HUD ArcGIS 2020 persistent poverty census tracts (poverty rate 20% or more at 2000, 2010, 2020)",
    "oz_eligible": "U.S. Treasury OZ 2.0 eligible low-income community tracts (Oct 2026); HUD ArcGIS second route",
}
rows_by_file = {f: json.loads((C.DATA / f).read_text(encoding="utf-8")) for f in FILES}
meta, manifest_entries = {}, []
acs_meta = json.loads((C.CACHE / "acs_gap_meta.json").read_text(encoding="utf-8")) if (C.CACHE / "acs_gap_meta.json").exists() else {}


def add_meta(iid, label, unit, direction, definition, source, race_basis, note, comparable, dollars="n/a", subtopic="place-based designations"):
    meta[iid] = {"label": label, "unit": UNIT_MAP.get(unit, unit), "decimals": 1 if unit == "percent" else 0, "direction": direction, "definition": definition, "source": source,
                 "domain": "economics", "race_basis": race_basis, "race_basis_note": note, "comparableAcrossRaces": comparable, "dollars": dollars, "subtopic": subtopic, "reviewed": True,
                 "sub_topic": subtopic}


by_id = defaultdict(list)
for f, rows in rows_by_file.items():
    for r in rows:
        by_id[r["indicator_id"]].append((f, r))
for iid, lst in sorted(by_id.items()):
    r0 = lst[0][1]
    unit = r0["unit"]
    f0 = lst[0][0]
    src = r0["source"]
    if iid.startswith("econdev_") and iid.split("_")[1] in ("oz", "qct", "nmtc", "persistent", "cdfi", "acs5", "acs1") and "designations" in f0:
        prog = "persistent_poverty" if "persistent_poverty" in iid else ("nmtc_lic" if "nmtc_lic" in iid else ("nmtc_hm" if "nmtc_hm" in iid else ("oz_eligible" if "oz_eligible" in iid else iid.split("_")[1])))
        suffix = iid.split(prog + "_", 1)[1]
        pl = DES_LABELS[prog]
        defs = {
            "designated": f"1 = the census tract is a {pl} on the list for the year shown (tract geography of the list); for NMTC LIC every tract has a 1/0 status. Absence of a row means not on the list. Eligibility flag, not an outcome.",
            "tract_count": f"Number of {pl} tracts in the county or state for the list year (0 is a true count of zero).",
            "pop": f"Residents (exact decennial count of the list's tract vintage: 2010 Census for 2010 tracts, 2020 Census for 2020 tracts) living in {pl} tracts, by race group.",
            "pop_share": f"Percent of the area's residents of the race group who live in {pl} tracts (numerator = group residents in the tracts, denominator = group residents of the county or state).",
            "pop_composition": f"Percent of the residents of the area's {pl} tracts who belong to the race group (numerator = group residents in the tracts, denominator = all residents of those tracts). Groups overlap; never sum.",
        }
        add_meta(iid, r0["indicator"], unit, "neutral", defs[suffix], DES_SRC[prog], "mixed" if suffix != "designated" and suffix != "tract_count" else "not_applicable",
                 RACE_BASIS + ". Black = Black or African American alone, any ethnicity (not-Hispanic Black alone is recorded in the report)." if suffix in ("pop", "pop_share", "pop_composition") else "designations are tract-level eligibility flags with no race",
                 False)
    elif iid.startswith("econdev_cdfi"):
        add_meta(iid, r0["indicator"], unit, "neutral", "Certified CDFIs (CDFI Fund list as of 2026-11-16) by headquarters location; the list has no service area" + (" ; Native CDFI = the list's own Y flag" if "native" in iid else ""), src, "not_applicable", "institutions, not people (no race of owner or borrower)", False, subtopic="CDFI")
    elif iid.startswith("econdev_nmtc"):
        dollars = "nominal" if unit == "usd" else "n/a"
        add_meta(iid, r0["indicator"], unit, "neutral", "NMTC project QLICI (qualified low-income community investment) by origination year and 2020 census tract of the project; multi-tract projects are carried at the tract the release lists. Nominal dollars, not inflation-adjusted." if unit == "usd" else "NMTC projects financed by origination year and 2020 census tract.",
                 src, "not_applicable", "projects/investments, no race of owner or borrower", False, dollars=dollars, subtopic="New Markets Tax Credit")
    elif iid.startswith("fcc477"):
        add_meta(iid, r0["indicator"], unit, "higher_better",
                 "Percent of residents (FCC population allocation) living in areas where the service is advertised on FCC Form 477 deployment data (Area Table, December/June status): fixed broadband at the stated advertised download/upload tier and technology group; availability, not adoption or affordability; a block counts as served when any location in it is served." + (" Satellite service is included at 25/3 only from the December 2017 release (the 2016 value, about 89%, is effectively terrestrial): do not compare 2016 with 2017 and later; from 2017 the value is about 100% because satellite is advertised everywhere." if iid == "fcc477_fixed_any_25_3" else " Year-over-year changes reflect provider filing practice and FCC corrections as well as deployment (for example the 2018 to 2019 step); read trends with caution."),
                 src, "not_applicable", "FCC Area Tables publish no race", False, subtopic="broadband availability (FCC Form 477)")
    elif iid.startswith("econdev_acs"):
        a = acs_meta.get(iid, {})
        add_meta(iid, r0["indicator"], unit, a.get("direction", "lower_better"), a.get("definition", r0["indicator"]), f"U.S. Census Bureau, American Community Survey {'1-year' if 'acs1' in iid else '5-year'} table {a.get('table', r0.get('table'))}",
                 "acs_iteration" if "b28009" in iid else "not_applicable",
                 "B28009A-I race of householder: white = White alone not Hispanic; hispanic any race; others alone any ethnicity; 'All' = sum of A..G. Never sum overlapping groups" if "b28009" in iid else "table has no race iterations; all-population measure",
                 "b28009" in iid, subtopic="internet and computer access (ACS gap fill)")
    else:
        add_meta(iid, r0["indicator"], unit, "neutral", r0["indicator"], src, "not_applicable", "", False)

# ----------------------------------------------------------------- manifest
FILEDESC = {
    "designations": ("Treasury/CDFI Fund, HUD ArcGIS, CDFI Fund NMTC LIC, Census 2010 SF1 and 2020 PL 94-171", ["tract", "county", "state"], [2018, 2020, 2024, 2025, 2027], "01_pull_designations.py, 02_pull_populations.py, 03_build_designation_rows.py"),
    "cdfi_nmtc": ("CDFI Fund certified list (2026-11-16); NMTC Public Data Release FY2025", ["tract", "county", "state", "zcta"], list(range(2003, 2024)) + [2026], "01_pull_designations.py, 04_build_cdfi_nmtc_rows.py"),
    "fcc477": ("FCC Form 477 Area Tables (opendata.fcc.gov, public domain)", ["county", "place", "state"], list(range(2016, 2022)), "05_build_fcc477_rows.py"),
    "acs_broadband": ("Census ACS 5-year and 1-year (api.census.gov), tables B28002, B28003, B28005, B28009", ["tract", "zcta", "place", "county", "state"], list(range(2013, 2025)), "06_build_acs_broadband_gaps.py"),
}
for f, rows in rows_by_file.items():
    key = next(k for k in FILEDESC if k in f)
    src, lvls, yrs, scr = FILEDESC[key]
    manifest_entries.append({"output_file": f, "source": src, "tables": sorted({r.get("table") for r in rows if r.get("table")}), "vintages": sorted({r["year"] for r in rows}),
                             "geo_levels": sorted({r["geography_level"] for r in rows}), "indicators": sorted({r["indicator_id"] for r in rows}),
                             "script": "scripts/data-pull/econ_dev/place/" + scr, "pulled_at": C.now_iso(), "row_count": len(rows),
                             "note": "staged only (topic-econ-dev place); verification in fix-reports/econ-dev-place-verification.json"})
C.write_json(C.MANIFESTS / "econ_dev_place.json", {"domain": "econ_dev_place", "entries": manifest_entries, "updated_at": C.now_iso()}, indent=2)
C.write_json(C.MANIFESTS / "econ_dev_place_indicator_metadata.json", meta, indent=2)

# ----------------------------------------------------------------- ledger
ledger = []
EXPECT = {"designations": None}
for iid, lst in sorted(by_id.items()):
    grp = defaultdict(list)
    for f, r in lst:
        grp[(r["geography_level"], r["race_group"])].append(r)
    for (lvl, race), rs in sorted(grp.items()):
        yrs = sorted({r["year"] for r in rs})
        n_sup = sum(1 for r in rs if r["value"] is None)
        yall = set(range(yrs[0], yrs[-1] + 1))
        if iid.startswith("econdev_acs5"):
            expect = set(range(2017, 2025))
        elif iid.startswith("econdev_acs1"):
            expect = {2013, 2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024}
        elif iid.startswith("fcc477"):
            expect = set(range(2016, 2022))
        elif iid.startswith("econdev_nmtc"):
            expect = set(range(2003, 2024))
        else:
            expect = set(yrs)
        missing = sorted(expect - set(yrs))
        status = "loaded" if n_sup == 0 and not missing else ("suppressed" if n_sup == len(rs) else "partially loaded")
        if iid.startswith("econdev_acs5") or iid.startswith("econdev_acs1"):
            note = "ACS 5-year starts at the 2013-2017 release (2017): table not published for end years 2012-2016" if "acs5" in iid else "ACS 1-year: areas with 65,000+ residents only; no 2020 1-year release; 2013 is the first year (internet questions added in 2013)"
            note += "; suppressed cells: universe under 100 or no Census estimate (null, never 0)"
        elif iid.startswith("fcc477"):
            note = "advertised availability; population = FCC allocation; places with fewer than 100 residents suppressed; other releases (June 2017-2020, Dec 2015, June 2016) not staged; no race in source"
        elif iid.startswith("econdev_nmtc"):
            note = "origination years 2003-2023; zero rows are true zeros (the release lists every project); tract rows only where a project exists; nominal dollars"
        elif iid.startswith("econdev_cdfi"):
            note = "headquarters counts as of 2026-11-16; one time point"
        else:
            note = "list/vintage years as shown; designations: absence of a tract row means not designated" if iid.endswith("designated") else "exact decennial counts of the tract vintage; share rows suppressed when the area has no residents of the group"
        ledger.append({"measure": iid, "geography_level": lvl, "race_group": race, "first_year": yrs[0], "last_year": yrs[-1], "missing_years": ";".join(map(str, missing)),
                       "status": status, "n_cells": len(rs), "n_suppressed": n_sup, "source": rs[0]["source"].split(",")[0][:110], "note": note})
RESTRICTED = [
    ("HUD QCT list 2010-2023 and 2026 (yearly Excel/CSV lists)", "tract", "all", 2010, 2023, "2010-2023;2026", "restricted", "HUD USER portal (huduser.gov/portal/datasets/qct.html) answers automated clients with an AWS WAF challenge (HTTP 202, x-amzn-waf-action: challenge); not bypassed. Federal Register notices (open) confirm HUD published designations for 2010 (FR 2009-10-06), 2011, 2012, 2013 (DDA), 2014 (DDA), 2015 ... 2027 but contain no tract lists. Only HUD ArcGIS layers for 2024, 2025 and 2027 are open (the 2026 list was overwritten in the ArcGIS service by the 2027 list in Oct 2026)."),
    ("HUD Difficult Development Areas (DDA) 2010-2023, 2026", "county/zcta", "all", 2010, 2023, "2010-2023;2026", "restricted", "Same HUD USER restriction. The open ArcGIS layers for 2025 and 2027 contain no Nebraska county or Nebraska ZCTA (only a bogus ZCTA 69999 tagged Northern Mariana Islands): verified empty for 2025 and 2027, status for other years unknown."),
    ("HUD DDA 2025 and 2027 (Nebraska)", "county/zcta", "all", 2025, 2027, "", "not publicly published", "No Nebraska area is designated a DDA in the 2025 or 2027 open layers; nothing to stage (verified empty, not a gap)."),
    ("EDA economic-distress eligibility (county lists by fiscal year; per-capita money income vs US and 24-month unemployment vs US)", "county", "all", 2010, 2027, "2010-2027", "restricted", "eda.gov returns a Cloudflare challenge (HTTP 403 'Just a moment') to automated clients; not bypassed. Eligibility is determined by EDA from ACS 5-year per-capita income and BLS LAUS 24-month unemployment; the project does not derive it. The underlying inputs exist elsewhere in the site (ACS per capita income, LAUS) but EDA's official list is the only authority."),
    ("Economic Development Districts (EDDs) and Nebraska counties in each", "county", "all", 2010, 2026, "2010-2026", "restricted", "EDA list is on eda.gov (Cloudflare challenge). No open machine-readable EDD list found (ArcGIS search returned only third-party layers); not derived."),
    ("Promise Zones", "tract", "all", 2014, 2026, "", "not publicly published", "HUD ArcGIS Promise_Zones layer: 22 zones nationally; none in Nebraska (the Thunder Valley zone is Pine Ridge, South Dakota; its bounding box only touches Nebraska's northern border)."),
    ("Empowerment Zones / Enterprise Communities / Renewal Communities", "tract", "all", 1994, 2026, "", "not publicly published", "HUD ArcGIS layer (2,145 features nationally): zero features for Nebraska (STATEABBR NE / STATEFIPS 31)."),
    ("ARC / Delta Regional Authority / Northern Border / Southeast Crescent commissions", "county", "all", 2010, 2026, "", "not publicly published", "Nebraska is not a member state (ARC: 13 states per arc.gov, Nebraska not among them; the other commissions are statutory multi-state regions that do not include Nebraska); no county list to stage."),
    ("FCC National Broadband Map / Broadband Data Collection (BDC)", "tract/county/place", "all", 2022, 2026, "2022-2026", "restricted", "broadbandmap.fcc.gov HTTP 403 Access Denied to automated clients; bdc.fcc.gov public API 401/403 (registered username and token required); not bypassed. Open substitute loaded: FCC Form 477 Area Tables 2016-2021 and ACS broadband tables."),
    ("FCC Form 477 county data (connections per 1,000 households tiers, 2008-2020)", "county", "all", 2008, 2020, "2008-2020", "restricted", "fcc.gov/form-477-county-data-internet-access-services and data.fcc.gov return HTTP 403 (Akamai Access Denied) to automated clients; no Socrata copy of the county tiers exists on opendata.fcc.gov (catalog searched). Substitute: Area Table population-with-service shares 2016-2021."),
    ("FCC Form 477 block-level deployment Dec 2015 and Jun 2016 (opendata.fcc.gov 9tdg-7vpy, mx87-nb5s/jq92-z5tt)", "county/tract", "all", 2015, 2016, "2015;2016", "not yet pulled", "Open but only at census-block x provider level (75 million rows nationally); no Area Table was published for these releases. Could be aggregated with 2010 block populations; not done."),
    ("FCC Form 477 Area Tables June 2017-June 2020 (yikn-7er3, cekp-f8tj, udcw-naqn, wxit-5xtm)", "county/place", "all", 2017, 2020, "", "not yet pulled", "Open; not staged because the series keeps one observation per area x year (December status)."),
    ("FCC Form 477 by race", "all", "black", 2016, 2021, "2016-2021", "not publicly published", "FCC Area Tables carry no race or ethnicity."),
    ("ACS 5-year B28002, B28003, B28005, B28009A-I, B28011 for end years 2012-2016", "tract/place/zcta/county", "all", 2012, 2016, "2012-2016", "not publicly published", "Census API returns no data: the 5-year series starts with the 2013-2017 release (the brief's 2013 start applies to the ACS 1-year, which is loaded 2013-2024 for areas with 65,000+ residents)."),
    ("ACS 1-year B28002/3/5/9 for 2020", "state/county/place", "all", 2020, 2020, "2020", "not publicly published", "No standard 2020 ACS 1-year release."),
    ("ACS B28011 internet subscription in household", "all", "all", 2016, 2024, "", "not publicly published", "Not a gap: 7 of 8 cells equal B28002 cells (state 2017 and 2024 compared); only 'other service' differs. Not re-loaded."),
    ("NTIA Internet Use Survey, BroadbandNow", "state", "all", 2010, 2026, "", "not publicly published", "Not used: not open/licensed for redistribution (brief); no Nebraska county or tract detail."),
    ("NMTC LIC tables for other ACS vintages (2011-2015 ACS, 2017-2021 ACS and later)", "tract", "all", 2011, 2026, "", "not yet pulled", "Only the 2016-2020 ACS LIC table is open on HUD ArcGIS; CDFI Fund publishes other vintages as downloads on cdfifund.gov (its mapping system CIMS is interactive); not located as a stable open file."),
    ("Opportunity Zones: tract race counts by 2018 zone for ACS (not decennial)", "tract", "black", 2018, 2027, "", "loaded", "Population figures use the decennial census of each tract vintage (exact counts); ACS-based tract populations carry margins of error and were not mixed in."),
]
for m, lvl, race, y0, y1, miss, st, note in RESTRICTED:
    ledger.append({"measure": m, "geography_level": lvl, "race_group": race, "first_year": y0, "last_year": y1, "missing_years": miss, "status": st, "n_cells": 0, "n_suppressed": 0,
                   "source": "see note", "note": note})
cols = ["measure", "geography_level", "race_group", "first_year", "last_year", "missing_years", "status", "n_cells", "n_suppressed", "source", "note"]
with open(C.NOTES / "coverage-ledger-econ-dev-place.csv", "w", encoding="utf-8", newline="") as fh:
    w = csv.DictWriter(fh, fieldnames=cols)
    w.writeheader()
    w.writerows(ledger)
print("indicators", len(meta), "ledger rows", len(ledger), "files", FILES)
