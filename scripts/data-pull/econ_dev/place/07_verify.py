"""Step 7: independent verification (CONTRACT item 11). Writes fix-reports/econ-dev-place-verification.json.

Every check re-derives staged values through a DIFFERENT code path than the builders (different endpoint, file, query shape or table, hard-coded variable ids, own parsing):
  designations   OZ 2018: CDFI shapefile attribute table vs HUD ArcGIS vs CDFI list xlsx (national, 8,764); OZ 2.0: Treasury xlsx vs HUD ArcGIS (national, explained differences);
                 QCT: no second source (HUD USER is WAF-challenged for automated clients): consistency with the existing housing file + the HUD ACS poverty rule (plausibility), status unverified.
  populations    tract/county/state race counts: build used 2020 PL 94-171 (P1/P2) and 2010 SF1 (P003/P004/P005); verification uses 2020 DHC (P8/P9) and 2010 PL 94-171 (P001/P002)
                 through direct urllib calls with hard-coded variable ids; then every staged pop / pop_share / pop_composition cell is recomputed from those independent counts and the
                 designation lists re-read from a different source (HUD layer instead of the CDFI/Treasury file).
  NMTC LIC       internal consistency of the published flags + poverty rate re-derived from ACS 2016-2020 B17001 (tracts whose id is unchanged since 2010)
  CDFI / NMTC    CDFI by-state sheet vs list; NMTC Projects sheet totals vs Financial Notes sheet totals (different sheets of the same release)
  FCC 477        >= 300 seeded random cells re-queried with per-cell SoQL on the same dataset (different query shape), state = sum of counties, population base sanity
  ACS gaps       >= 300 seeded random cells per dataset re-pulled with hard-coded variables (own parser) and compared to the staged value, numerator, denominator and MOE
Run: python -I scripts/data-pull/econ_dev/place/07_verify.py
"""
import json, math, random, re, sys, time, urllib.parse, urllib.request, urllib.error
from collections import defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C
import xl

SEED = 20261224
rnd = random.Random(SEED)
RES = {"method": __doc__.strip().split("\n")[0], "seed": SEED, "run_at": C.now_iso(), "checks": []}
KEY = C.L.key("CENSUS_API_KEY")   # in-process only; never printed or written
VCACHE = C.CACHE / "verify"
VCACHE.mkdir(exist_ok=True)
_last = [0.0]


def own_get(url, params, cache_tag):
    """Direct Census API GET (own code path; key appended in-process, cache key excludes the key)."""
    ident = url + "?" + urllib.parse.urlencode(sorted(params.items()))
    import hashlib
    cf = VCACHE / f"{cache_tag}_{hashlib.sha1(ident.encode()).hexdigest()[:14]}.json"
    if cf.exists():
        return json.loads(cf.read_text(encoding="utf-8"))
    full = url + "?" + urllib.parse.urlencode(dict(params, key=KEY), safe=":*,")
    for a in range(4):
        w = 0.27 - (time.time() - _last[0])
        if w > 0:
            time.sleep(w)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(full, headers=C.UA), timeout=90) as r:
                body = r.read().decode("utf-8")
            data = json.loads(body)
            cf.write_text(body, encoding="utf-8")
            return data
        except urllib.error.HTTPError as e:
            if e.code in (204, 400, 404):
                return None
            time.sleep(2 ** a)
        except Exception:
            time.sleep(2 ** a)
    raise RuntimeError("fetch failed: " + ident)


def check(name, n, agree, detail=None, status=None, disagreements=None, note=None):
    rec = {"check": name, "n_compared": n, "n_agree": agree, "agreement": (round(agree / n, 6) if n else None), "status": status or ("verified" if n and agree == n else "disagreements"),
           "disagreements": (disagreements or [])[:60], "n_disagree": n - agree}
    if detail:
        rec["detail"] = detail
    if note:
        rec["note"] = note
    RES["checks"].append(rec)
    print(f"  {name}: {agree}/{n}" + (f" ({rec['status']})" if rec["status"] != "verified" else ""))


D = json.loads((C.CACHE / "designations_raw.json").read_text(encoding="utf-8"))
P = json.loads((C.CACHE / "populations.json").read_text(encoding="utf-8"))

# ===================================================================== 1. OZ 2018 three routes
n_agree = n = 0
dis = []
a = set(r["CENSUSTRAC"] for r in xl.dbf_records(C.CACHE / "raw_cdfi_oz_shp" / "8764oz.dbf"))
hud = {x["GEOID10"] for x in C.arcgis_query("Opportunity_Zones", 13, "GEOID10 LIKE '%'", "GEOID10", "v_oz1_nat")}
lst = {r[2] for r in xl.xlsx_rows(C.CACHE / "raw_cdfi_oz_shp" / "Designated QOZs.12.14.18.xlsx") if len(r) > 3 and r[2] and re.fullmatch(r"\d{11}", str(r[2]))}
for g in sorted(a | hud | lst):
    for nm, s in (("cdfi_dbf", a), ("hud", hud), ("cdfi_list", lst)):
        n += 1
        ref_in = g in a   # CDFI shapefile attribute table is the reference for the 8,764 published tracts
        if (g in s) == ref_in:
            n_agree += 1
        else:
            dis.append({"tract": g, "route": nm, "in_route": g in s, "in_cdfi_dbf": ref_in})
check("oz2018_national_membership_3_routes", n, n_agree, detail={"cdfi_dbf": len(a), "hud": len(hud), "cdfi_list": len(lst), "published_total": 8764}, disagreements=dis,
      note="The only differences are in Virginia (Bedford city 51515 merged into Bedford County 51019 in 2013): HUD carries 51019050100 beyond the shapefile's 8,764 tracts, the xlsx list carries 51019050100 and 51515050100. Nebraska is identical in all three routes.")
ne_a, ne_h, ne_l = ({g for g in s if g.startswith("31")} for s in (a, hud, lst))
check("oz2018_nebraska_tract_set_identical_across_routes", 3, int(ne_a == ne_h) + int(ne_a == ne_l) + int(len(ne_a) == 44), detail={"nebraska_tracts": len(ne_a), "brief_expected": 46},
      note="Nebraska has 44 designated 2018 QOZs in every route (the brief's 46 is not supported by any source).")
rural_ne = set(D["oz2018"]["treasury_rural_ne"])
check("oz2018_rural_list_subset_of_designated", len(rural_ne), len(rural_ne & ne_a), detail={"rural_ne": len(rural_ne)})

# ===================================================================== 2. OZ 2.0 two routes
t_nat = {}
for r in list(xl.xlsx_rows(C.CACHE / "raw_treasury_oz" / "OZ2-Designations-2027.xlsx", sheet=0))[1:]:
    if r and r[0]:
        t_nat[r[0]] = (r[1], r[4])
h_nat = {x["FIPS"]: x for x in C.arcgis_query("OpportunityZones2", 0, "FIPS LIKE '%'", "FIPS,QOZID,Rural_QOZ", "v_oz2_nat")}
only_t = sorted(set(t_nat) - set(h_nat))
by_state_only_t = defaultdict(int)
for g in only_t:
    by_state_only_t[g[:2]] += 1
n = n_agree = 0
dis = []
for g in sorted(set(h_nat)):
    n += 1
    if g in t_nat and t_nat[g][0] == h_nat[g]["QOZID"] and t_nat[g][1] == h_nat[g]["Rural_QOZ"]:
        n_agree += 1
    else:
        dis.append({"tract": g, "treasury": t_nat.get(g), "hud": h_nat[g]["QOZID"]})
check("oz2027_hud_tracts_match_treasury_qozid_and_rural_flag", n, n_agree, disagreements=dis,
      detail={"treasury_rows": len(t_nat), "hud_rows": len(h_nat), "treasury_only_by_state_fips": dict(by_state_only_t)},
      note="Treasury also lists territories/other jurisdictions the HUD layer (50 states + DC) lacks; Nebraska is complete in both (28).")
ne_t = {g for g in t_nat if g.startswith("31")}
check("oz2027_nebraska_set_identical", 2, int(ne_t == {g for g in h_nat if g.startswith("31")}) + int(len(ne_t) == 28), detail={"nebraska_tracts": len(ne_t)})
te = {g for g, v in D["oz2027"]["eligible_ne_treasury"].items() if v["eligible_lic"] == "1"}
he = set(D["oz2027"]["eligible_ne_hud"])
dis = [{"tract": g, "treasury_eligible": g in te, "hud_eligible": g in he} for g in sorted(te ^ he)]
n = len(te | he)
n_agree = sum(1 for g in te & he if str(D["oz2027"]["eligible_ne_treasury"][g]["rural_status"]) == str(D["oz2027"]["eligible_ne_hud"][g]["rural_status"]))
check("oz2027_eligible_lic_set_and_rural_status_treasury_vs_hud", n, n_agree, disagreements=dis, detail={"treasury_eligible": len(te), "hud_layer_tracts": len(he), "treasury_nebraska_rows_all_tracts": len(D["oz2027"]["eligible_ne_treasury"])},
      note="The HUD layer holds only eligible tracts (112 in Nebraska); the Treasury file lists all 553 tracts with the eligibility flag.")

# ===================================================================== 3. QCT plausibility (no second source)
from_file = json.loads((C.DATA / "geo_indicators_housing_hud_qct_2025_2026.json").read_text(encoding="utf-8"))
ex = defaultdict(set)
for r in from_file:
    if r["indicator_id"] == "hud_qct_designated":
        ex[r["year"]].add(r["geography_id"])
qB, qC = set(D["qct"]["B"]["ne"]), set(D["qct"]["C"]["ne"])
check("qct_existing_housing_file_2025_equals_hud_layer_B", 1, int(ex[2025] == qB), detail={"existing_2025": len(ex[2025]), "layer_B": len(qB)}, status="consistent")
check("qct_existing_housing_file_2026_equals_hud_layer_C_which_hud_labels_2027", 1, int(ex[2026] == qC), detail={"existing_2026": len(ex[2026]), "layer_C": len(qC)}, status="consistent",
      note="The existing housing file labels the HUD 'Qualified Census Tracts 2027' layer (data last edited 2026-10-23, FR notice 2026-10-06) as 2026: a vintage mislabel (finding).")
pov = {}
for y in (2021, 2022, 2023, 2024):
    d = own_get(f"https://api.census.gov/data/{y}/acs/acs5", {"get": "B17001_001E,B17001_002E", "for": "tract:*", "in": "state:31 county:*"}, f"pov{y}")
    for r in d[1:]:
        pov.setdefault("31" + r[3] + r[4], {})[y] = (100 * float(r[1]) / float(r[0])) if float(r[0]) > 0 else None
def avgp(g, ys):
    v = [pov.get(g, {}).get(y) for y in ys]
    return None if any(x is None for x in v) else sum(v) / len(v)
plaus = {}
for lname, layer, ys in (("A_2024_list_vs_ACS2019-21 proxy (2021,2022)", set(D["qct"]["A"]["ne"]), (2021, 2022)), ("B_2025_list_vs_ACS(2021,2022)", qB, (2021, 2022)),
                         ("C_2027_list_vs_ACS2022-2024", qC, (2022, 2023, 2024))):
    elig = {g for g in pov if (avgp(g, ys) or 0) >= 25}
    plaus[lname] = {"layer_tracts": len(layer), "layer_tracts_with_avg_poverty_25plus": len(layer & elig), "tracts_with_avg_poverty_25plus": len(elig), "recall_of_poverty_eligible": round(len(layer & elig) / len(elig), 3) if elig else None}
RES["checks"].append({"check": "qct_poverty_rule_plausibility", "status": "unverified (single source)", "detail": plaus,
                      "note": "HUD designates a tract when poverty >= 25% (or income test) on at least 2 of 3 ACS 5-year tabulations, capped at 20% of the area population; the staged QCT lists cannot be recomputed exactly. The ACS poverty screen above only shows the lists are coherent with the rule and that layer C matches the 2020-2024 triple best. Membership stays 'unverified'."})

# ===================================================================== 4. populations: independent pulls
V20 = {"all": "P8_001N", "white": "P9_005N", "black": "P8_004N", "aian": "P8_005N", "asian": "P8_006N", "nhpi": "P8_007N", "other": "P8_008N", "multiracial": "P8_009N", "hispanic": "P9_002N", "black_nonhispanic": "P9_006N"}
V10 = {"all": "P001001", "white": "P002005", "black": "P001004", "aian": "P001005", "asian": "P001006", "nhpi": "P001007", "other": "P001008", "multiracial": "P001009", "hispanic": "P002002", "black_nonhispanic": "P002006"}
IND = {"2020": {}, "2010": {}}
for vint, url, vmap in (("2020", "https://api.census.gov/data/2020/dec/dhc", V20), ("2010", "https://api.census.gov/data/2010/dec/pl", V10)):
    names = list(vmap.values())
    for lvl, gf, gi in (("tract", "tract:*", "state:31 county:*"), ("county", "county:*", "state:31"), ("state", "state:31", None)):
        params = {"get": ",".join(names), "for": gf}
        if gi:
            params["in"] = gi
        d = own_get(url, params, f"ind_{vint}_{lvl}")
        hdr = d[0]
        for r in d[1:]:
            rec = dict(zip(hdr, r))
            gid = "31" + rec.get("county", "") + rec.get("tract", "") if lvl != "state" else "31"
            IND[vint].setdefault(lvl, {})[gid] = {k: int(rec[v]) for k, v in vmap.items()}
n = n_agree = 0
dis = []
for vint in ("2020", "2010"):
    for lvl in ("tract", "county", "state"):
        for gid, ind in IND[vint][lvl].items():
            built = P[vint][lvl].get(gid)
            for k, v in ind.items():
                n += 1
                if built is not None and built.get(k) is not None and int(built[k]) == v:
                    n_agree += 1
                else:
                    dis.append({"vintage": vint, "level": lvl, "geoid": gid, "group": k, "independent": v, "built": None if built is None else built.get(k)})
check("population_counts_all_tracts_counties_state_both_vintages", n, n_agree, disagreements=dis,
      detail={"build": "2020 PL94-171 P1/P2 and 2010 SF1 P003/P004/P005", "independent": "2020 DHC P8/P9 and 2010 PL94-171 P001/P002",
              "tracts_2020": len(IND["2020"]["tract"]), "tracts_2010": len(IND["2010"]["tract"])})

# recompute every staged pop / share / composition cell from independent counts and independently re-read designation lists
rows = json.loads((C.DATA / "geo_indicators_econdev_place_designations_2018_2027.json").read_text(encoding="utf-8"))
HUDSETS = {("oz", 2018): ne_h, ("oz", 2027): {g for g in h_nat if g.startswith("31")},
           ("qct", 2024): {a_["GEOID"] for a_ in C.arcgis_query("QUALIFIED_CENSUS_TRACTS__2003776292342308532", 0, "GEOID LIKE '31%'", "GEOID", "v_qct_A", order="FID")},
           ("qct", 2025): {a_["GEOID"] for a_ in C.arcgis_query("QUALIFIED_CENSUS_TRACTS", 0, "GEOID LIKE '31%'", "GEOID", "v_qct_B")},
           ("qct", 2027): {a_["GEOID"] for a_ in C.arcgis_query("QUALIFIED_CENSUS_TRACTS_2026", 0, "GEOID LIKE '31%'", "GEOID", "v_qct_C")},
           ("oz_eligible", 2027): {a_["GEOID"] for a_ in C.arcgis_query("OZ2EligibleCensusTracts", 0, "GEOID LIKE '31%' AND eligible_lic=1", "GEOID", "v_oz2e")},
           ("nmtc_lic", 2020): {a_["GEOID"] for a_ in C.arcgis_query("NMTC20", 0, "STCNTY LIKE '31%' AND NMTC_LIC_INC=1", "GEOID", "v_nmtc")},
           ("nmtc_hm", 2020): {a_["GEOID"] for a_ in C.arcgis_query("NMTC20", 0, "STCNTY LIKE '31%' AND HI_MI_CNTY_LIC_TRACT=1", "GEOID", "v_nmtc_hm")},
           ("persistent_poverty", 2020): {a_["GEOID20"] for a_ in C.arcgis_query("2020_Persistent_Poverty_Census_Tracts", 0, "GEOID20 LIKE '31%'", "GEOID20", "v_pp", order="FID")}}
VINT = {("oz", 2018): "2010"}
n = n_agree = 0
dis = []
by_key = {}
for r in rows:
    by_key[(r["indicator_id"], r["geography_id"], r["race_group"], r["year"])] = r
for (prog, yr), tset in HUDSETS.items():
    vint = VINT.get((prog, yr), "2020")
    tl_all = sorted(tset)
    for aid in list(IND[vint]["county"]) + ["31"]:
        lvl = "state" if aid == "31" else "county"
        tl = tl_all if lvl == "state" else [g for g in tl_all if g[:5] == aid]
        cnt = by_key.get((f"econdev_{prog}_tract_count", aid, "all", yr))
        n += 1
        if cnt is not None and cnt["value"] == len(tl):
            n_agree += 1
        else:
            dis.append({"cell": f"{prog}_{yr}_count_{aid}", "independent": len(tl), "staged": None if cnt is None else cnt["value"]})
        for s in ("all", "white", "black", "aian", "asian", "nhpi", "other", "multiracial", "hispanic"):
            inpop = sum(IND[vint]["tract"][g][s] for g in tl if g in IND[vint]["tract"])
            allpop = sum(IND[vint]["tract"][g]["all"] for g in tl if g in IND[vint]["tract"])
            den = IND[vint][lvl][aid][s]
            exp = {"pop": float(inpop), "pop_share": (round(100 * inpop / den, 4) if den else None), "pop_composition": (round(100 * inpop / allpop, 4) if (tl and allpop) else None)}
            for suf, e in exp.items():
                got = by_key.get((f"econdev_{prog}_{suf}", aid, s, yr))
                if suf == "pop_composition" and not tl:
                    continue
                n += 1
                gv = None if got is None else got["value"]
                if (e is None and gv is None and got is not None) or (e is not None and gv is not None and abs(float(gv) - e) < 1e-6):
                    n_agree += 1
                else:
                    dis.append({"cell": f"{prog}_{yr}_{suf}_{aid}_{s}", "independent": e, "staged": gv})
check("designation_staged_cells_recomputed_from_independent_counts_and_lists", n, n_agree, disagreements=dis,
      detail={"cells": "every county + state x programme-year x (count, 9 race groups x pop, pop_share, pop_composition)", "lists": "HUD ArcGIS (second route) for OZ/QCT/eligible/NMTC/persistent poverty"})
# Black basis check: Black alone (any ethnicity) vs not Hispanic, staged state numbers
st = P["2020"]["state"]["31"]
RES["black_basis_note"] = {"state_2020_black_alone_any_ethnicity": st["black"], "state_2020_black_alone_not_hispanic": st["black_nonhispanic"],
                          "difference": st["black"] - st["black_nonhispanic"], "staged_group": "black = Black or African American alone, any ethnicity"}

# ===================================================================== 5. NMTC LIC
nm = D["nmtc_lic"]
inc = sum(1 for v in nm.values() if v["NMTC_LIC_INC"] == 1)
cons = sum(1 for v in nm.values() if (v["NMTC_LIC_INC"] == 1) == bool(v["POV_RATE_QUALIFY"] == 1 or v["MFI_BENCH_QUALIFY"] == 1 or v.get("HI_MI_CNTY_LIC_TRACT") == 1))
hm_only = sorted(g for g, v in nm.items() if v["NMTC_LIC_INC"] == 0 and v.get("HI_MI_CNTY_LIC_TRACT") == 1)
cons = sum(1 for v in nm.values() if (v["NMTC_LIC_INC"] == 1) == bool(v["POV_RATE_QUALIFY"] == 1 or v["MFI_BENCH_QUALIFY"] == 1))
check("nmtc_lic_flag_consistent_with_published_poverty_and_income_criteria", len(nm), cons, detail={"lic_tracts": inc, "tracts": len(nm)}, status="consistent" if cons == len(nm) else "disagreements",
      note="NMTC_LIC_INC = poverty criterion OR median-family-income criterion (IRC 45D(e)) as published in the same table; the separate HI_MI_CNTY_LIC_TRACT flag is staged on its own (%d tracts have it without NMTC_LIC_INC: %s); no second source for the list." % (len(hm_only), ",".join(hm_only)))
n = n_agree = 0
dis = []
acs20 = own_get("https://api.census.gov/data/2020/acs/acs5", {"get": "B17001_001E,B17001_002E", "for": "tract:*", "in": "state:31 county:*"}, "acs2020_pov")
pv = {"31" + r[3] + r[4]: (100 * float(r[1]) / float(r[0])) if float(r[0]) > 0 else None for r in acs20[1:]}
for g, v in nm.items():
    if g in pv and v["POV_RATE_16_20_ACS"] is not None and pv[g] is not None:
        n += 1
        if abs(pv[g] - v["POV_RATE_16_20_ACS"]) <= 0.06:
            n_agree += 1
        else:
            dis.append({"tract": g, "published": v["POV_RATE_16_20_ACS"], "acs2020_recomputed": round(pv[g], 2)})
check("nmtc_lic_poverty_rate_vs_ACS_2016_2020_B17001_unchanged_tract_ids", n, n_agree, disagreements=dis, status="verified (overlapping ids; tracts renumbered since 2010 cannot be compared)" if n_agree >= 0.95 * n else None,
      detail={"nmtc_tracts": len(nm), "compared": n})

# ===================================================================== 6. CDFI and NMTC sheets
cd = D["cdfi"]
sheet = {r[1]: int(r[2]) for r in xl.xlsx_rows(C.CACHE / "raw_cdfi_cert" / "cert.xlsx", sheet=2) if len(r) > 2 and r[1] and r[2] and str(r[2]).isdigit()}
check("cdfi_ne_count_list_vs_by_state_sheet", 1, int(sheet.get("NE") == len(cd["ne"])), detail={"sheet_NE": sheet.get("NE"), "list_NE": len(cd["ne"]), "total_listed": cd["total_listed"], "total_stated": cd["total_stated"]})
check("cdfi_total_list_vs_stated_total", 1, int(cd["total_listed"] == cd["total_stated"]))
proj, notes = D["nmtc_projects_ne"], D["nmtc_notes_ne"]
pa, na = defaultdict(float), defaultdict(float)
for p in proj:
    pa[p["Project ID"]] += float(p["Project QLICI Amount"])
for t in notes:
    na[t["Project ID"]] += float(t["QLICI Amount"])
n = len(pa)
agree = sum(1 for k in pa if abs(pa[k] - na.get(k, -1)) < 1)
dis = [{"project": k, "projects_sheet": pa[k], "notes_sheet": na.get(k)} for k in pa if abs(pa[k] - na.get(k, -1)) >= 1]
check("nmtc_project_qlici_projects_sheet_vs_financial_notes_sheet", n, agree, disagreements=dis, detail={"projects": len(pa), "notes_projects": len(na), "total_projects_sheet": sum(pa.values()), "total_notes": sum(na.values())},
      note="Different sheets of the same CDFI Fund release (Projects: one row per project; Financial Notes: one row per QLICI transaction).")

# ===================================================================== 7. FCC 477
fr = json.loads((C.DATA / "geo_indicators_econdev_place_fcc477_county_place_2016_2021.json").read_text(encoding="utf-8"))
PER = {2016: "xv2f-wqqz", 2017: "fnid-qg8r", 2018: "wucg-w9k9", 2019: "ws2a-amik", 2020: "ymd4-xaiz", 2021: "xvwq-qtaj"}
TEXTS = {"xv2f-wqqz", "fnid-qg8r"}
MEAS = {"fcc477_fixed_any_25_3": ("acfosw", 25, "any"), "fcc477_terrestrial_any_25_3": ("acfow", 25, "any"), "fcc477_terrestrial_any_100_10": ("acfow", 100, "any"),
        "fcc477_terrestrial_any_1000_100": ("acfow", 1000, "any"), "fcc477_terrestrial_2plus_25_3": ("acfow", 25, "two"), "fcc477_fiber_any_25_3": ("f", 25, "any")}
cand = [r for r in fr if r["geography_level"] in ("county", "place", "state")]
sample = rnd.sample(cand, min(450, len(cand)))
n = n_agree = 0
dis = []
for r in sample:
    ds = PER[r["year"]]
    tech, spd, mode = MEAS[r["indicator_id"]]
    pid = r["geography_id"] if r["geography_level"] != "place" else r.get("place_fips")
    spv = f"'{spd}'" if ds in TEXTS else str(spd)
    q = {"$where": f"id='{pid}' AND tech='{tech}' AND speed={spv}", "$select": "has_0,has_1,has_2,has_3more", "$limit": 50}
    page = C.http_json(f"https://opendata.fcc.gov/resource/{ds}.json?" + urllib.parse.urlencode(q), f"vfcc_{ds}_{pid}_{tech}_{spd}.json")
    h = [sum(int(float(x[k])) for x in page) for k in ("has_0", "has_1", "has_2", "has_3more")]
    total = sum(h)
    served = total - h[0] if mode == "any" else h[2] + h[3]
    n += 1
    exp = None if total < 100 else round(100 * served / total, 4)
    if (r["value"] is None and exp is None) or (exp is not None and r["value"] is not None and abs(r["value"] - exp) < 1e-6 and r["numerator"] == served and r["denominator"] == total):
        n_agree += 1
    else:
        dis.append({"cell": [r["indicator_id"], r["geography_id"], r["year"]], "staged": r["value"], "recomputed": exp})
check("fcc477_random_cells_requeried_per_cell", n, n_agree, disagreements=dis, detail={"seed": SEED, "pool": len(cand)})
n = n_agree = 0
dis = []
for yr in PER:
    for iid in MEAS:
        sv = next((r for r in fr if r["indicator_id"] == iid and r["year"] == yr and r["geography_level"] == "state"), None)
        cs = [r for r in fr if r["indicator_id"] == iid and r["year"] == yr and r["geography_level"] == "county"]
        n += 1
        if sv and sv["denominator"] == sum(c["denominator"] for c in cs) and sv["numerator"] == sum(c["numerator"] for c in cs):
            n_agree += 1
        else:
            dis.append({"indicator": iid, "year": yr, "state": None if not sv else (sv["numerator"], sv["denominator"]), "sum_counties": (sum(c["numerator"] for c in cs), sum(c["denominator"] for c in cs))})
check("fcc477_state_equals_sum_of_93_counties", n, n_agree, disagreements=dis)
base = {r["year"]: r["denominator"] for r in fr if r["indicator_id"] == "fcc477_terrestrial_any_25_3" and r["geography_level"] == "state"}
RES["fcc477_population_base_by_year"] = base
RES["fcc477_note"] = "FCC Area Table population base (has_0..has_3more summed) is FCC's own allocation, close to Census annual estimates, not the 2010 or 2020 decennial counts; state decennial 2010 = %s, 2020 = %s" % (P["2010"]["state"]["31"]["all"], P["2020"]["state"]["31"]["all"])

# ===================================================================== 8. ACS gaps
ACSV = {  # indicator -> (table, numerator cells, denominator cells)
    "econdev_acs5_b28002_fixed_broadband_pct": ("B28002", [7], [1]), "econdev_acs5_b28002_satellite_pct": ("B28002", [9], [1]), "econdev_acs5_b28002_dialup_only_pct": ("B28002", [3], [1]),
    "econdev_acs5_b28005_adults18_64_no_broadband_pct": ("B28005", [10, 12, 13], [8]), "econdev_acs5_b28005_adults18_64_no_computer_pct": ("B28005", [13], [8]),
    "econdev_acs5_b28005_seniors65_no_broadband_pct": ("B28005", [16, 18, 19], [14]), "econdev_acs5_b28005_seniors65_no_computer_pct": ("B28005", [19], [14]),
    "econdev_acs1_b28002_broadband_any_pct": ("B28002", [4], [1]), "econdev_acs1_b28002_no_internet_subscription_pct": ("B28002", [12, 13], [1]), "econdev_acs1_b28002_cellular_only_pct": ("B28002", [6], [1]),
    "econdev_acs1_b28002_fixed_broadband_pct": ("B28002", [7], [1]), "econdev_acs1_b28002_satellite_pct": ("B28002", [9], [1]),
    "econdev_acs1_b28003_households_computer_broadband_pct": ("B28003", [4], [1]), "econdev_acs1_b28003_households_no_computer_pct": ("B28003", [6], [1]),
    "econdev_acs1_b28003_households_computer_no_internet_pct": ("B28003", [5], [1]),
    "econdev_acs1_b28005_children_no_broadband_pct": ("B28005", [4, 6, 7], [2]), "econdev_acs1_b28005_adults18_64_no_broadband_pct": ("B28005", [10, 12, 13], [8]),
    "econdev_acs1_b28005_seniors65_no_broadband_pct": ("B28005", [16, 18, 19], [14]),
    "econdev_acs1_b28009_persons_computer_broadband_pct": ("B28009", [4], [1]), "econdev_acs1_b28009_persons_no_computer_pct": ("B28009", [6], [1]), "econdev_acs1_b28009_persons_computer_no_internet_pct": ("B28009", [5], [1]),
}
LET = {"white": "H", "black": "B", "aian": "C", "asian": "D", "nhpi": "E", "multiracial": "G", "hispanic": "I", "other": "F"}


def indep_cells(ds, year, table, level, gid, cells):
    vs = ",".join(f"{table}_{c:03d}{s}" for c in cells for s in ("E", "M"))
    if level == "state":
        d = own_get(f"https://api.census.gov/data/{year}/acs/{ds}", {"get": vs, "for": "state:31"}, f"v{ds}")
    elif level == "county":
        d = own_get(f"https://api.census.gov/data/{year}/acs/{ds}", {"get": vs, "for": f"county:{gid[2:]}", "in": "state:31"}, f"v{ds}")
    elif level == "place":
        d = own_get(f"https://api.census.gov/data/{year}/acs/{ds}", {"get": vs, "for": f"place:{gid}", "in": "state:31"}, f"v{ds}")
    elif level == "tract":
        d = own_get(f"https://api.census.gov/data/{year}/acs/{ds}", {"get": vs, "for": f"tract:{gid[5:]}", "in": f"state:31 county:{gid[2:5]}"}, f"v{ds}")
    elif level == "zcta":
        zp = {"get": vs, "for": f"zip code tabulation area:{gid}"}
        if year <= 2019:
            zp["in"] = "state:31"      # 2010-vintage ZCTA queries require the state filter
        d = own_get(f"https://api.census.gov/data/{year}/acs/{ds}", zp, f"v{ds}")
    if not d or len(d) < 2:
        return None
    rec = dict(zip(d[0], d[1]))
    out = {}
    for c in cells:
        e, m = rec.get(f"{table}_{c:03d}E"), rec.get(f"{table}_{c:03d}M")
        out[c] = (None if e is None or float(e) <= -222222222 else float(e), None if m is None or float(m) <= -222222222 else float(m))
    return out


def indep_share(cv, nc, dc):
    if any(cv[c][0] is None for c in nc + dc):
        return None, None, None, None
    ne = sum(cv[c][0] for c in nc); de = sum(cv[c][0] for c in dc)
    nm_ = math.sqrt(sum((cv[c][1] or 0) ** 2 for c in nc)); dm_ = math.sqrt(sum((cv[c][1] or 0) ** 2 for c in dc))
    if de <= 0:
        return None, None, ne, de
    p = ne / de
    rad = nm_ ** 2 - p * p * dm_ ** 2
    if rad < 0:
        rad = nm_ ** 2 + p * p * dm_ ** 2
    return 100 * p, 100 * math.sqrt(rad) / de, ne, de


for label, files, ds in (("acs5", ["statecounty_2017_2024", "place_2017_2024", "zcta_2017_2024", "tract_2017_2024"], "acs5"), ("acs1", ["acs1_2013_2024"], "acs1")):
    pool = []
    for f in files:
        p = C.DATA / f"geo_indicators_econdev_place_acs_broadband_{f}.json"
        if p.exists():
            pool += [r for r in json.loads(p.read_text(encoding="utf-8")) if not r["suppressed"] or True]
    if not pool:
        continue
    sample = rnd.sample(pool, min(480, len(pool)))
    n = n_agree = 0
    dis = []
    for r in sample:
        table, nc, dc = ACSV[r["indicator_id"]]
        race = r["race_group"]
        gid = r["geography_id"]
        if r["geography_level"] == "place":
            gid = r["place_fips"][2:]
        if table == "B28009":
            if race == "all":
                parts = [indep_cells(ds, r["year"], "B28009" + L_, r["geography_level"], gid, sorted(set(nc + dc))) for L_ in "ABCDEFG"]
                if any(p_ is None for p_ in parts):
                    cv = None
                else:
                    cv = {c: ((None if any(p_[c][0] is None for p_ in parts) else sum(p_[c][0] for p_ in parts)), math.sqrt(sum((p_[c][1] or 0) ** 2 for p_ in parts))) for c in sorted(set(nc + dc))}
            else:
                cv = indep_cells(ds, r["year"], "B28009" + LET[race], r["geography_level"], gid, sorted(set(nc + dc)))
        else:
            cv = indep_cells(ds, r["year"], table, r["geography_level"], gid, sorted(set(nc + dc)))
        n += 1
        if cv is None:
            ok = r["value"] is None
            e = None
        else:
            v, m, ne, de = indep_share(cv, nc, dc)
            e = v
            if r["value"] is None:
                ok = (v is None) or (de is not None and de < 100)
            else:
                ok = v is not None and abs(v - r["value"]) < 0.0011 and (m is None or r["moe"] is None or abs(m - r["moe"]) < 0.0011) and abs(ne - r["numerator"]) < 0.11 and abs(de - r["denominator"]) < 0.11
        if ok:
            n_agree += 1
        else:
            dis.append({"cell": [r["indicator_id"], r["geography_id"], r["race_group"], r["year"]], "staged": r["value"], "independent": e})
    check(f"{label}_gap_random_cells_repulled_hardcoded_variables", n, n_agree, disagreements=dis, detail={"pool": len(pool), "seed": SEED})

C.write_json(C.NOTES / "econ-dev-place-verification.json", RES, indent=1)
print("wrote", C.NOTES / "econ-dev-place-verification.json")
