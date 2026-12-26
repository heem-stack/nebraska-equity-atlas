"""Step 1: pull every place-based designation source for Nebraska into one normalized, key-free intermediate file.

Routes per designation (two independent routes wherever the source world has two):
  Opportunity Zones 2018 (OZ 1.0, 2010 tracts):  A = CDFI Fund shapefile attribute table (8764oz.dbf) + list xlsx (Designated QOZs.12.14.18.xlsx)
                                                  B = HUD ArcGIS Opportunity_Zones layer;  C = Treasury Notice 2025-50 rural list (xlsx)
  Opportunity Zones 2027 (OZ 2.0, 2020 tracts):  A = Treasury data-transparency xlsx (OZ2-Designations-2027...)  B = HUD ArcGIS OpportunityZones2 + Opportunity_Zones_2
  OZ 2.0 eligible LICs:                           A = Treasury xlsx  B = HUD ArcGIS OZ2EligibleCensusTracts
  HUD Qualified Census Tracts:                    HUD ArcGIS layers only (HUD USER lists are WAF-challenged for automated clients: restricted)
  HUD Difficult Development Areas:                HUD ArcGIS layers (ZCTA/county based)
  NMTC low-income community flags:                CDFI Fund NMTC LIC table as published on HUD ArcGIS (NMTC20)
  Persistent poverty tracts, Promise Zones, Empowerment Zones / Enterprise Communities: HUD ArcGIS
  CDFI certified list:                            CDFI Fund xlsx;  NMTC projects: CDFI Fund NMTC Public Data Release xlsx
Restricted (recorded, never bypassed): HUD USER portal (AWS WAF challenge), eda.gov (Cloudflare challenge), fcc.gov / broadbandmap.fcc.gov (Akamai 403), bdc.fcc.gov API (401).
Run:  python -I scripts/data-pull/econ_dev/place/01_pull_designations.py
"""
import json, re, sys, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C
import xl

RAW = C.CACHE
SRC = []   # provenance log


def log_src(name, url, path=None, status="ok", note=""):
    e = {"name": name, "url": url, "status": status, "note": note, "pulled_at": C.now_iso()}
    if path and Path(path).exists():
        e["bytes"] = Path(path).stat().st_size
        e["sha256"] = C.sha256_of(path)
    SRC.append(e)


def download(url, name, subdir):
    d = RAW / subdir
    d.mkdir(parents=True, exist_ok=True)
    body = C.http_bytes(url, f"{subdir}__{name}", timeout=300)
    p = d / name
    if not p.exists():
        p.write_bytes(body)
    return p


def ne_state_where(field="STATE"):
    return f"{field}='31'"


out = {"pulled_at": C.now_iso(), "layers": {}}

# ------------------------------------------------------------------ restricted-source probes (one request each, never bypassed)
for nm, url in [("HUD USER QCT/DDA portal", "https://www.huduser.gov/portal/datasets/qct.html"),
                ("EDA site", "https://www.eda.gov/"),
                ("FCC Form 477 county data page", "https://www.fcc.gov/form-477-county-data-internet-access-services"),
                ("FCC National Broadband Map", "https://broadbandmap.fcc.gov/"),
                ("FCC BDC public API", "https://bdc.fcc.gov/api/public/map/downloads/listAvailabilityData/2024-06-30")]:
    import urllib.request, urllib.error
    code, hdr = None, ""
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, headers=C.UA), timeout=40)
        code = r.status
        hdr = r.headers.get("x-amzn-waf-action", "")
        n = len(r.read())
        if code == 202 and n == 0:
            hdr = hdr or "challenge"
    except urllib.error.HTTPError as e:
        code = e.code
        hdr = e.headers.get("cf-mitigated", "") or e.headers.get("server", "")
    except Exception as e:  # noqa
        code = f"ERR {str(e)[:60]}"
    log_src(nm, url, status=f"restricted: HTTP {code} {hdr}".strip(), note="automated client refused; not worked around (CONTRACT rule 2)")
    print(f"  probe {nm}: HTTP {code} {hdr}")

# ------------------------------------------------------------------ OZ 1.0 (2018)
zpath = RAW / "raw_cdfi_oz_shp" / "oz.zip"
if not zpath.exists():
    zpath = download("https://www.cdfifund.gov/system/files/documents/opportunity-zones=8764.-9-10-2019.zip", "oz.zip", "raw_cdfi_oz_shp")
extract_dir = RAW / "raw_cdfi_oz_shp"
with zipfile.ZipFile(zpath) as z:
    for n in ("8764oz.dbf", "Designated QOZs.12.14.18.xlsx", "Readme8764.txt"):
        if not (extract_dir / n).exists():
            z.extract(n, extract_dir)
log_src("CDFI Fund OZ shapefile zip (8,764 designated tracts)", "https://www.cdfifund.gov/system/files/documents/opportunity-zones=8764.-9-10-2019.zip", zpath)
dbf = list(xl.dbf_records(extract_dir / "8764oz.dbf"))
oz1_cdfi_all = {r["CENSUSTRAC"] for r in dbf}
oz1_a = {r["CENSUSTRAC"]: {"county": r["COUNTYNAME"]} for r in dbf if r["CENSUSTRAC"].startswith("31")}
xrows = list(xl.xlsx_rows(extract_dir / "Designated QOZs.12.14.18.xlsx"))
oz1_list_all, oz1_list_ne = set(), {}
for r in xrows:
    if r and len(r) >= 4 and r[2] and re.fullmatch(r"\d{11}", str(r[2])):
        oz1_list_all.add(r[2])
        if r[2].startswith("31"):
            oz1_list_ne[r[2]] = {"county": r[1], "tract_type": r[3], "acs_source": r[4] if len(r) > 4 else None}
log_src("CDFI Fund designated QOZ list xlsx (12/14/2018)", "inside the zip above", extract_dir / "Designated QOZs.12.14.18.xlsx")
# HUD ArcGIS route B (national, for the 8,764 check)
oz1_hud_nat = [a["GEOID10"] for a in C.arcgis_query("Opportunity_Zones", 13, "1=1", "GEOID10,STATE,Rural", "hud_oz1_nat")]
oz1_hud_ne = {a["GEOID10"]: a for a in C.arcgis_query("Opportunity_Zones", 13, "STATE='31'", "GEOID10,STATE,COUNTY,TRACT,Rural", "hud_oz1_ne")}
log_src("HUD ArcGIS Opportunity_Zones layer 13", f"{C.HUD}/Opportunity_Zones/FeatureServer/13", status="ok",
        note=f"national features {len(oz1_hud_nat)} (unique {len(set(oz1_hud_nat))}); layer dataLastEdit {C.ts_iso(C.arcgis_meta('Opportunity_Zones',13,'meta_oz1').get('editingInfo',{}).get('dataLastEditDate'))}")
# Treasury Notice 2025-50 rural 2018 QOZs
rural_path = download("https://home.treasury.gov/system/files/131/QOZ-Rural-2018-Area-Zones-as-in-2025-50.xlsx", "QOZ-Rural-2018.xlsx", "raw_treasury_oz")
log_src("Treasury rural 2018 QOZs per Notice 2025-50", "https://home.treasury.gov/system/files/131/QOZ-Rural-2018-Area-Zones-as-in-2025-50.xlsx", rural_path)
oz1_rural = {r[2]: r[3] for r in xl.xlsx_rows(rural_path, sheet=0) if len(r) >= 4 and r[2] and re.fullmatch(r"\d{11}", str(r[2]))}
out["oz2018"] = {
    "cdfi_dbf_ne": sorted(oz1_a), "cdfi_list_ne": oz1_list_ne, "hud_ne": sorted(oz1_hud_ne), "hud_rural_field": {k: v.get("Rural") for k, v in oz1_hud_ne.items()},
    "treasury_rural_ne": {k: v for k, v in oz1_rural.items() if k.startswith("31")},
    "national": {"cdfi_dbf": len(oz1_cdfi_all), "cdfi_list": len(oz1_list_all), "hud_features": len(oz1_hud_nat), "hud_unique": len(set(oz1_hud_nat)),
                 "hud_minus_cdfi": sorted(set(oz1_hud_nat) - oz1_cdfi_all)[:20], "cdfi_minus_hud": sorted(oz1_cdfi_all - set(oz1_hud_nat))[:20],
                 "list_minus_dbf": sorted(oz1_list_all ^ oz1_cdfi_all)[:20], "treasury_rural_national": len(oz1_rural)},
}
print("OZ 2018: NE cdfi_dbf", len(oz1_a), "list", len(oz1_list_ne), "hud", len(oz1_hud_ne), "| national dbf", len(oz1_cdfi_all), "hud", len(oz1_hud_nat))

# ------------------------------------------------------------------ OZ 2.0 (2027 cohort)
tdes = download("https://home.treasury.gov/system/files/131/OZ2-Designations-2027-Data-Transparency-10302026.xlsx", "OZ2-Designations-2027.xlsx", "raw_treasury_oz")
telig = download("https://home.treasury.gov/system/files/131/OZ2-Eligible-Tracts-Data-Transparency-10302026.xlsx", "OZ2-Eligible.xlsx", "raw_treasury_oz")
log_src("Treasury OZ 2.0 designations (2027 QOZs), data transparency file Oct 2026", "https://home.treasury.gov/system/files/131/OZ2-Designations-2027-Data-Transparency-10302026.xlsx", tdes)
log_src("Treasury OZ 2.0 eligible LICs, Oct 2026", "https://home.treasury.gov/system/files/131/OZ2-Eligible-Tracts-Data-Transparency-10302026.xlsx", telig)
t_rows = [r for r in xl.xlsx_rows(tdes, sheet=0)][1:]
oz2_t_nat = {r[0]: {"qozid": r[1], "state": r[2], "county": (r[3] or "").strip(), "rural": r[4]} for r in t_rows if r and r[0]}
oz2_t_ne = {k: v for k, v in oz2_t_nat.items() if k.startswith("31")}
e_rows = [r for r in xl.xlsx_rows(telig, sheet=0)][1:]
oz2_e_ne = {}
oz2_e_nat_n = 0
for r in e_rows:
    if not r or not r[0]:
        continue
    oz2_e_nat_n += 1
    if r[0].startswith("31"):
        oz2_e_ne[r[0]] = {"poverty_rate": r[4], "mfi": r[5], "mfi_ratio": r[9], "eligible_lic": r[14], "rural_status": r[15], "county": (r[2] or "").strip(),
                          "temp_displacement_elig": r[12], "post_surv_occ_elig": r[13]}
hud2 = {a["FIPS"]: a for a in C.arcgis_query("OpportunityZones2", 0, "STATE_FIPS='31'", "FIPS,QOZID,Rural_QOZ,POPULATION_2020,County_or_County_Equivalent_Entity", "hud_oz2_ne")}
hud2_nat = C.arcgis_query("OpportunityZones2", 0, "1=1", "FIPS", "hud_oz2_nat")
hud2e = {a["GEOID"]: a for a in C.arcgis_query("OZ2EligibleCensusTracts", 0, "STATE='31'", "GEOID,eligible_lic,rural_status,poverty_rate,mfi_ratio", "hud_oz2elig_ne")}
hud2e_nat = C.arcgis_query("OZ2EligibleCensusTracts", 0, "eligible_lic=1", "GEOID", "hud_oz2elig_nat1")
lm2 = C.arcgis_meta("OpportunityZones2", 0, "meta_oz2")
out["oz2027"] = {"treasury_ne": oz2_t_ne, "hud_ne": {k: {"qozid": v["QOZID"], "rural": v["Rural_QOZ"], "pop2020": v["POPULATION_2020"]} for k, v in hud2.items()},
                 "national": {"treasury_rows": len(oz2_t_nat), "hud_features": len(hud2_nat), "hud_unique": len({a['FIPS'] for a in hud2_nat}),
                              "treasury_minus_hud": sorted(set(oz2_t_nat) - {a['FIPS'] for a in hud2_nat})[:30], "hud_minus_treasury": sorted({a['FIPS'] for a in hud2_nat} - set(oz2_t_nat))[:30]},
                 "eligible_ne_treasury": oz2_e_ne, "eligible_ne_hud": {k: {"eligible_lic": v["eligible_lic"], "rural_status": v["rural_status"]} for k, v in hud2e.items()},
                 "eligible_national": {"treasury_rows": oz2_e_nat_n, "hud_eligible_lic1": len(hud2e_nat)},
                 "hud_layer_data_last_edit": C.ts_iso(lm2.get("editingInfo", {}).get("dataLastEditDate"))}
log_src("HUD ArcGIS OpportunityZones2 (2027 QOZ designations)", f"{C.HUD}/OpportunityZones2/FeatureServer/0", note=f"dataLastEdit {out['oz2027']['hud_layer_data_last_edit']}")
log_src("HUD ArcGIS OZ2EligibleCensusTracts", f"{C.HUD}/OZ2EligibleCensusTracts/FeatureServer/0")
print("OZ 2027: NE treasury", len(oz2_t_ne), "hud", len(hud2), "| national treasury", len(oz2_t_nat), "hud", len(hud2_nat), "| eligible NE", sum(1 for v in oz2_e_ne.values() if v["eligible_lic"] == "1"), "hud", sum(1 for v in hud2e.values() if v["eligible_lic"] == 1))

# ------------------------------------------------------------------ QCT, DDA
qct = {}
for key, svc, lname in [("A", "QUALIFIED_CENSUS_TRACTS__2003776292342308532", "QUALIFIED_CENSUS_TRACTS__2003776292342308532"),
                        ("B", "QUALIFIED_CENSUS_TRACTS", "QUALIFIED_CENSUS_TRACTS_2025"), ("C", "QUALIFIED_CENSUS_TRACTS_2026", "Qualified_Census_Tracts")]:
    m = C.arcgis_meta(svc, 0, f"meta_qct_{key}")
    od = "FID" if key == "A" else "OBJECTID"
    nat = C.arcgis_query(svc, 0, "1=1", "GEOID,STATE", f"hud_qct_{key}_nat", order=od)
    ne = C.arcgis_query(svc, 0, "STATE='31'", "GEOID,STATE,COUNTY,TRACT,NAME", f"hud_qct_{key}_ne", order=od)
    qct[key] = {"service": svc, "layer_name": m["name"], "data_last_edit": C.ts_iso(m.get("editingInfo", {}).get("dataLastEditDate")),
                "national_features": len(nat), "national_unique": len({a['GEOID'] for a in nat}), "ne": {a["GEOID"]: {"name": a["NAME"], "county": "31" + a["COUNTY"]} for a in ne}}
    log_src(f"HUD ArcGIS QCT layer {key} ({svc})", f"{C.HUD}/{svc}/FeatureServer/0", note=f"layer '{m['name']}', dataLastEdit {qct[key]['data_last_edit']}, national {len(nat)}, NE {len(ne)}")
out["qct"] = qct
print("QCT:", {k: (v['data_last_edit'], len(v['ne'])) for k, v in qct.items()})
dda = {}
for key, svc in [("2025_layer", "Difficult_Development_Areas"), ("2027_layer", "Difficult_Development_Areas_2026")]:
    m = C.arcgis_meta(svc, 0, f"meta_dda_{key}")
    allr = C.arcgis_query(svc, 0, "1=1", "ZCTA5,DDA_CODE,DDA_TYPE,DDA_NAME", f"hud_dda_{key}")
    ne_metro = [a for a in allr if re.match(r"^(68|69)\d{3}$", a["ZCTA5"] or "") and a["ZCTA5"] != "69999"]
    ne_nonmetro = [a for a in allr if (a["DDA_CODE"] or "").startswith("NCNTY31")]
    bogus = [a for a in allr if a["ZCTA5"] == "69999"]
    dda[key] = {"service": svc, "data_last_edit": C.ts_iso(m.get("editingInfo", {}).get("dataLastEditDate")), "national_features": len(allr),
                "ne_metro_zcta": ne_metro, "ne_nonmetro_county": ne_nonmetro, "non_nebraska_zcta_69999": bogus}
    log_src(f"HUD ArcGIS DDA layer {key} ({svc})", f"{C.HUD}/{svc}/FeatureServer/0", note=f"national {len(allr)}; Nebraska ZCTA/county DDAs {len(ne_metro) + len(ne_nonmetro)}")
out["dda"] = dda
print("DDA:", {k: (v['data_last_edit'], v['national_features'], len(v['ne_metro_zcta']) + len(v['ne_nonmetro_county'])) for k, v in dda.items()})

# ------------------------------------------------------------------ NMTC LIC flags, persistent poverty, EZ/EC, Promise Zones
nm = C.arcgis_query("NMTC20", 0, "STCNTY LIKE '31%'", "GEOID,METRO,NMTC_LIC_INC,POV_RATE_16_20_ACS,POV_RATE_QUALIFY,MFI_BENCH_16_20_ACS,MFI_BENCH_QUALIFY,UNEMPLOY_RATE_16_20_ACS,UNEMPLOY_LQ,POV_POP_COUNT_16_20_ACS,HI_MI_CNTY_LIC_TRACT,SEVERE_DISTRESS,DEEP_DISTRESS,STCNTY", "hud_nmtc20_ne")
out["nmtc_lic"] = {a["GEOID"]: a for a in nm}
log_src("CDFI Fund NMTC LIC table (2016-2020 ACS) as hosted on HUD ArcGIS NMTC20", f"{C.HUD}/NMTC20/FeatureServer/0", note=f"NE tracts {len(nm)}")
pp = C.arcgis_query("2020_Persistent_Poverty_Census_Tracts", 0, "GEOID20 LIKE '31%'", "GEOID20,PvR2000,PvR2010,PvR2020,prpv_fl", "hud_ppov_ne", order="FID")
out["persistent_poverty"] = {a["GEOID20"]: a for a in pp}
log_src("HUD ArcGIS 2020 persistent poverty tracts (2000/2010/2020 poverty rates)", f"{C.HUD}/2020_Persistent_Poverty_Census_Tracts/FeatureServer/0", note=f"NE tracts {len(pp)}")
ezec = C.arcgis_query("Empowerment_Zones_and_Enterprise_Communities", 3, "STATEABBR='NE' OR STATEFIPS='31'", "NAME,TYPE,TRACT,STATEFIPS,STATEABBR", "hud_ezec_ne")
ezec_nat = C.arcgis_query("Empowerment_Zones_and_Enterprise_Communities", 3, "1=1", "STATEABBR", "hud_ezec_nat")
out["ezec"] = {"ne": ezec, "national_features": len(ezec_nat)}
log_src("HUD ArcGIS Empowerment Zones and Enterprise Communities", f"{C.HUD}/Empowerment_Zones_and_Enterprise_Communities/FeatureServer/3", note=f"national features {len(ezec_nat)}; Nebraska {len(ezec)}")
pz = C.http_json(f"{C.HUD}/Promise_Zones/FeatureServer/14/query?where=1%3D1&outFields=COMMUNITY,YEAR&returnGeometry=true&returnExtentOnly=false&outSR=4326&f=json&returnCentroid=true", "hud_promise_zones.json")
pzl = []
for f in pz.get("features", []):
    rings = (f.get("geometry") or {}).get("rings") or []
    xs = [p[0] for ring in rings for p in ring]
    ys = [p[1] for ring in rings for p in ring]
    pzl.append({"community": (f["attributes"]["COMMUNITY"] or "").replace("\n", " "), "year": f["attributes"].get("YEAR"),
                "lon_min": min(xs) if xs else None, "lon_max": max(xs) if xs else None, "lat_min": min(ys) if ys else None, "lat_max": max(ys) if ys else None})
NE_BBOX = (-104.06, -95.30, 39.99, 43.01)   # approx Nebraska bounding box (lon_min, lon_max, lat_min, lat_max)
pz_ne = [p for p in pzl if p["lon_min"] is not None and not (p["lon_max"] < NE_BBOX[0] or p["lon_min"] > NE_BBOX[1] or p["lat_max"] < NE_BBOX[2] or p["lat_min"] > NE_BBOX[3])]
out["promise_zones"] = {"national": len(pzl), "bbox_intersect_nebraska": pz_ne, "all": [p["community"] for p in pzl]}
log_src("HUD ArcGIS Promise Zones", f"{C.HUD}/Promise_Zones/FeatureServer/14", note=f"{len(pzl)} zones nationally; bounding boxes intersecting Nebraska: {len(pz_ne)}")
print("NMTC LIC NE:", len(nm), "| persistent poverty NE:", len(pp), "| EZ/EC NE:", len(ezec), "of", len(ezec_nat), "| Promise Zones intersecting NE bbox:", [p['community'] for p in pz_ne])

# ------------------------------------------------------------------ CDFI certified list
cert = download("https://www.cdfifund.gov/sites/default/files/100/CDFI-Cert-List-Manual-11-16-2026.xlsx", "cert.xlsx", "raw_cdfi_cert")
log_src("CDFI Fund list of currently certified CDFIs (Nov 16, 2026)", "https://www.cdfifund.gov/sites/default/files/100/CDFI-Cert-List-Manual-11-16-2026.xlsx", cert)
rows = list(xl.xlsx_rows(cert, sheet=0))
hdr_i = next(i for i, r in enumerate(rows) if r and "Organization Name" in [str(c) for c in r])
hdr = rows[hdr_i]
col = {str(h): i for i, h in enumerate(hdr) if h}
cdfi_all = []
for r in rows[hdr_i + 1:]:
    if r and len(r) > col["State"] and r[col["State"]]:
        cdfi_all.append({"name": r[col["Organization Name"]], "certified_serial": r[col["Date Certified"]], "type": r[col["Financial Institution Type"]],
                         "native": r[col["Native CDFI (Y/N)"]], "city": r[col["City"]], "state": r[col["State"]], "zip": (r[col["Zipcode"]] or "")[:5]})
bystate = {}
for r in xl.xlsx_rows(cert, sheet=2):
    if r and len(r) >= 2 and r[0] and str(r[0]).strip() in ("Nebraska", "NE"):
        bystate = r
meta_total = None
for r in rows[:8]:
    if r and r[1] and "Total Number of Certified CDFIs" in str(r[1]) and "Native" not in str(r[1]):
        meta_total = int(re.search(r"(\d+)\s*$", str(r[1])).group(1))
out["cdfi"] = {"as_of": "2026-11-16", "total_listed": len(cdfi_all), "total_stated": meta_total, "ne": [c for c in cdfi_all if c["state"] == "NE"],
               "state_sheet_row_ne": bystate, "by_state_counts": {s: sum(1 for c in cdfi_all if c["state"] == s) for s in sorted({c["state"] for c in cdfi_all})}}
print("CDFI: total listed", len(cdfi_all), "stated", meta_total, "NE", len(out["cdfi"]["ne"]), "state sheet row", bystate)

# ------------------------------------------------------------------ NMTC public data release (projects)
nmx = download("https://www.cdfifund.gov/system/files/2026-08/NMTC_Public_Data_Release_includes_FY2003_FY_2023_Data_Final_08062026.xlsx", "nmtc_release.xlsx", "raw_nmtc")
log_src("CDFI Fund FY2025 NMTC Public Data Release (2003-2023 projects and financial notes)", "https://www.cdfifund.gov/system/files/2026-08/NMTC_Public_Data_Release_includes_FY2003_FY_2023_Data_Final_08062026.xlsx", nmx)
sheets = xl.xlsx_sheets(nmx)
out["nmtc_sheets"] = [s[0] for s in sheets]
proj, notes = [], []
for name, tgt in sheets:
    rws = xl.xlsx_rows(nmx, sheet=name)
    h = next(rws)
    if name.startswith("Projects"):
        for r in rws:
            if r and len(r) > 8 and r[8] == "NE":
                proj.append(dict(zip(h, r)))
    elif name.startswith("Financial Notes"):
        for r in rws:
            if r and len(r) > 9 and r[9] == "NE":
                notes.append(dict(zip(h, r)))
out["nmtc_projects_ne"] = proj
out["nmtc_notes_ne"] = notes
print("NMTC NE projects", len(proj), "notes", len(notes))

out["sources"] = SRC
C.write_json(C.CACHE / "designations_raw.json", out, indent=1)
print("wrote", C.CACHE / "designations_raw.json")
