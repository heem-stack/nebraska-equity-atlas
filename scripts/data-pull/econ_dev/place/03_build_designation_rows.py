"""Step 3: build the staged designation rows (tract flags, county and state counts, population living in designated tracts, by race).

Input (cache):  designations_raw.json (01), populations.json (02).   Output: public/data/geo_indicators_econdev_place_designations_2018_2027.json
Measures per programme P (id prefix econdev_<P>_):
  designated        tract, flag 1 = designated (non-designated tracts have no row, except NMTC LIC where the source publishes every tract: 1/0)
  tract_count       county and state, count of designated tracts (0 is a true count)
  pop               county and state, residents of designated tracts by race group (exact decennial count of the tract vintage)
  pop_share         county and state, % of the area's residents of the group who live in designated tracts (numerator = pop, denominator = area group population)
  pop_composition   county and state, % of designated-tract residents who belong to the group (numerator = group pop in tracts, denominator = all residents of the tracts)
Race basis: see common.RACES (black = Black alone, any ethnicity; white = White alone not Hispanic; hispanic any race; groups overlap, never sum).
Population vintage = decennial census of the tract vintage the list is defined on (2010 tracts: 2010 Census SF1; 2020 tracts: 2020 Census PL 94-171). Counts are exact
(2020 counts carry Census disclosure-avoidance noise at small geographies); no margin of error.
A designated tract that cannot be matched to the tract universe of its vintage keeps its designation row but is left out of the population sums and listed in the unmatched report.
"""
import json, sys
from collections import defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C

D = json.loads((C.CACHE / "designations_raw.json").read_text(encoding="utf-8"))
P = json.loads((C.CACHE / "populations.json").read_text(encoding="utf-8"))
tr_cw, co_cw, _, _ = C.geo_maps()
COUNTY_IDS = sorted(co_cw)
SLUGS = list(C.RACES)

PROGS = {
    "oz": dict(label="Opportunity Zone", long="Qualified Opportunity Zone (IRC 1400Z-1), Treasury designation", prog_source="U.S. Treasury / CDFI Fund; HUD ArcGIS (second route)"),
    "qct": dict(label="HUD Qualified Census Tract", long="HUD Qualified Census Tract for the LIHTC program (IRC 42(d)(5)(B))", prog_source="U.S. HUD, Qualified Census Tracts (HUD ArcGIS open feature services)"),
    "nmtc_lic": dict(label="NMTC low-income community tract", long="New Markets Tax Credit low-income community (IRC 45D(e)) census tract", prog_source="CDFI Fund NMTC LIC table (2016-2020 ACS), as hosted on HUD ArcGIS NMTC20"),
    "nmtc_hm": dict(label="NMTC high-migration-county LIC flag", long="NMTC table flag HI_MI_CNTY_LIC_TRACT (high-migration rural county low-income community tract)", prog_source="CDFI Fund NMTC LIC table (2016-2020 ACS), as hosted on HUD ArcGIS NMTC20 (field HI_MI_CNTY_LIC_TRACT; semantics inferred from the field name, not documented in the layer)"),
    "persistent_poverty": dict(label="Persistent-poverty tract", long="Persistent-poverty census tract (poverty rate at 20% or more at three time points)", prog_source="HUD ArcGIS 2020 persistent poverty tracts"),
    "oz_eligible": dict(label="Opportunity Zone 2.0 eligible low-income community tract", long="Tract eligible for nomination as a 2027 Opportunity Zone (low-income community)", prog_source="U.S. Treasury OZ 2.0 eligible tracts (Oct 2026); HUD ArcGIS (second route)"),
}

cohorts = []   # one per (programme, year)


def add(prog, year, vint, tracts, detail, source, table, period, note):
    cohorts.append(dict(prog=prog, year=year, vint=vint, tracts=set(tracts), detail=detail, source=source, table=table, period=period, note=note))


# --- Opportunity Zones 2018 (2010 tracts): route A (CDFI dbf) is the staged list; the other routes are compared in the verification step.
oz1 = D["oz2018"]
det = {}
for g in oz1["cdfi_dbf_ne"]:
    t = oz1["cdfi_list_ne"].get(g, {}).get("tract_type")
    r = oz1["treasury_rural_ne"].get(g)
    det[g] = f"{t or 'tract type not listed'}; rural zone per Notice 2025-50: {'yes' if g in oz1['treasury_rural_ne'] else 'no'}"
add("oz", 2018, "2010", oz1["cdfi_dbf_ne"], det, "U.S. Treasury / CDFI Fund designated QOZ list (final 2018-12-14); rural flag Treasury Notice 2025-50", "QOZ designation",
    "OZ 1.0 designation cohort (2018), 2010 census tracts", "2010 tract boundaries; 2010 Census population")
# --- Opportunity Zones 2.0 (2020 tracts)
oz2 = D["oz2027"]
det = {g: f"{'rural' if v['rural'] == 'Rural' else 'non-rural'} QOZ; QOZID {v['qozid']}" for g, v in oz2["treasury_ne"].items()}
add("oz", 2027, "2020", oz2["treasury_ne"], det, "U.S. Treasury OZ 2.0 designations (2027 QOZs), data transparency file Oct 2026", "QOZ designation",
    "OZ 2.0 designation cohort (designated period begins 2027), 2020 census tracts", "2020 tract boundaries; 2020 Census population")
elig = {g for g, v in oz2["eligible_ne_treasury"].items() if v["eligible_lic"] == "1"}
def _f(x, nd=1):
    try:
        return f"{float(x):.{nd}f}"
    except (TypeError, ValueError):
        return "n/a"


add("oz_eligible", 2027, "2020", elig, {g: f"poverty rate {_f(oz2['eligible_ne_treasury'][g]['poverty_rate'])}%, median family income ratio {_f(oz2['eligible_ne_treasury'][g]['mfi_ratio'])}%, rural status {oz2['eligible_ne_treasury'][g]['rural_status']}" for g in elig},
    "U.S. Treasury OZ 2.0 eligible low-income communities (Oct 2026)", "OZ2 eligible LIC", "eligible for nomination as 2027 QOZs", "2020 tract boundaries; 2020 Census population")
# --- HUD QCT: lists A (2024), B (2025), C (2027); the 2026 list is not in any open HUD service (see report)
QCT_YEARS = {"A": 2024, "B": 2025, "C": 2027}
for k, yr in QCT_YEARS.items():
    q = D["qct"][k]
    add("qct", yr, "2020", q["ne"], {g: v["name"] for g, v in q["ne"].items()}, f"HUD QCT list {yr} (HUD ArcGIS service {q['service']}, layer data last edited {q['data_last_edit']})",
        "HUD QCT", f"QCTs effective for tax year {yr}", "2020 tract boundaries; 2020 Census population")
# --- NMTC LIC (all tracts, 1/0)
nm = D["nmtc_lic"]
det, flag1 = {}, set()
for g, a in nm.items():
    if a["NMTC_LIC_INC"] == 1:
        flag1.add(g)
    det[g] = (f"poverty rate {_f(a['POV_RATE_16_20_ACS'])}% (criterion 20%+: {'met' if a['POV_RATE_QUALIFY'] == 1 else 'not met'}); "
              f"median family income {_f(None if a['MFI_BENCH_16_20_ACS'] is None else a['MFI_BENCH_16_20_ACS'] * 100)}% of benchmark (criterion 80% or less: {'met' if a['MFI_BENCH_QUALIFY'] == 1 else 'not met'}); {a['METRO']}")
add("nmtc_lic", 2020, "2020", flag1, det, "CDFI Fund NMTC low-income community table, 2016-2020 ACS (hosted on HUD ArcGIS NMTC20)", "NMTC LIC",
    "NMTC LIC determination from 2016-2020 ACS", "2020 tract boundaries; 2020 Census population")
NMTC_ALL = set(nm)
add("nmtc_hm", 2020, "2020", {g for g, a in nm.items() if a.get("HI_MI_CNTY_LIC_TRACT") == 1}, {g: f"median family income {_f(None if a['MFI_BENCH_16_20_ACS'] is None else a['MFI_BENCH_16_20_ACS'] * 100)}% of benchmark; NMTC_LIC_INC={a['NMTC_LIC_INC']}" for g, a in nm.items() if a.get("HI_MI_CNTY_LIC_TRACT") == 1},
    "CDFI Fund NMTC LIC table, 2016-2020 ACS (hosted on HUD ArcGIS NMTC20), field HI_MI_CNTY_LIC_TRACT", "NMTC LIC", "high-migration-county flag from 2016-2020 ACS table", "2020 tract boundaries; 2020 Census population")
# --- persistent poverty
pp = D["persistent_poverty"]
add("persistent_poverty", 2020, "2020", pp, {g: f"poverty rate 2000 {v['PvR2000'] * 100:.1f}%, 2010 {v['PvR2010'] * 100:.1f}%, 2020 {v['PvR2020'] * 100:.1f}%" for g, v in pp.items()},
    "HUD ArcGIS 2020 persistent poverty census tracts", "HUD persistent poverty", "poverty rate 20%+ at 2000, 2010 and 2020", "2020 tract boundaries; 2020 Census population")

rows, unmatched, report = [], [], []
SRC_BASIS = {"2010": ("U.S. Census Bureau, 2010 Census SF1 (P003, P004, P005)", "2010 Census SF1"), "2020": ("U.S. Census Bureau, 2020 Census PL 94-171 (P1, P2)", "2020 Census PL 94-171")}


def tract_name(g, vint):
    if g in tr_cw:
        return tr_cw[g]["name"]
    nm_ = P[vint]["tract"].get(g, {}).get("name") or f"Census Tract {g[5:]}"
    return nm_.replace(", Nebraska", ", NE")


NOUN = {"nmtc_hm": "NMTC high-migration-county flagged tracts", "oz": "Opportunity Zone tracts", "qct": "HUD Qualified Census Tracts", "nmtc_lic": "NMTC low-income community tracts", "persistent_poverty": "persistent-poverty tracts",
        "oz_eligible": "Opportunity Zone 2.0 eligible tracts"}


def ind_meta(prog, suffix):
    pl, nn = PROGS[prog]["label"], NOUN[prog]
    return {
        "designated": (f"econdev_{prog}_designated", f"{pl} designation (1 = designated)" if prog not in ("nmtc_lic", "nmtc_hm") else f"{pl} (1 = qualifies, 0 = does not)", "count"),
        "tract_count": (f"econdev_{prog}_tract_count", f"Number of {nn} in the area", "count"),
        "pop": (f"econdev_{prog}_pop", f"Residents living in {nn}", "count"),
        "pop_share": (f"econdev_{prog}_pop_share", f"Share of residents living in {nn}", "percent"),
        "pop_composition": (f"econdev_{prog}_pop_composition", f"Share of residents of {nn} who belong to the group", "percent"),
    }[suffix]


for c in cohorts:
    prog, yr, vint = c["prog"], c["year"], c["vint"]
    pops = P[vint]
    src_basis, tbl = SRC_BASIS[vint]
    universe = set(pops["tract"])
    common = dict(source=c["source"], vintage=f"{c['note']}", period=c["period"])
    designated = c["tracts"]
    matched = {g for g in designated if g in universe}
    for g in sorted(designated - matched):
        unmatched.append({"programme": prog, "year": yr, "tract": g, "reason": f"not in the {vint} tract universe of the Census API ({len(universe)} tracts)"})
    # tract rows
    tract_ids = sorted(NMTC_ALL if prog in ("nmtc_lic", "nmtc_hm") else designated)
    iid, lab, unit = ind_meta(prog, "designated")
    for g in tract_ids:
        v = 1 if g in designated else 0
        cnty = g[:5]
        rows.append(C.row(indicator_id=iid, indicator=lab, geography_id=g, geography_name=tract_name(g, vint), geography_level="tract", value=v, year=yr, unit=unit,
                          table=c["table"], quality_flag="official_list", **common) | {"tract_boundaries": vint, "in_site_crosswalk": g in tr_cw, "designation_detail": c["detail"].get(g)})
    # county and state aggregation
    by_county = defaultdict(list)
    for g in matched:
        by_county[g[:5]].append(g)
    areas = [(cid, "county", co_cw[cid]) for cid in COUNTY_IDS] + [("31", "state", "Nebraska")]
    for aid, lvl, aname in areas:
        tl = sorted(matched) if lvl == "state" else by_county.get(aid, [])
        area_pop = pops[lvl][aid]
        count_iid, count_lab, count_unit = ind_meta(prog, "tract_count")
        rows.append(C.row(indicator_id=count_iid, indicator=count_lab, geography_id=aid, geography_name=aname, geography_level=lvl, value=len(tl), year=yr, unit="count",
                          table=c["table"], quality_flag="official_list", **common) | {"tract_boundaries": vint})
        in_tracts = {s: sum(pops["tract"][g][s] or 0 for g in tl) for s in SLUGS}
        for s in SLUGS:
            lab_r = C.RACES[s][0]
            basis = C.RACES[s][3]
            pop_iid, pop_lab, _ = ind_meta(prog, "pop")
            rows.append(C.row(indicator_id=pop_iid, indicator=pop_lab, geography_id=aid, geography_name=aname, geography_level=lvl, race_group=s, raceth_label=lab_r,
                              value=in_tracts[s], year=yr, unit="count", table=tbl, quality_flag="decennial_exact_count", **common) | {"tract_boundaries": vint, "race_basis": basis})
            sh_iid, sh_lab, _ = ind_meta(prog, "pop_share")
            den = area_pop[s]
            if den and den > 0:
                rows.append(C.row(indicator_id=sh_iid, indicator=sh_lab, geography_id=aid, geography_name=aname, geography_level=lvl, race_group=s, raceth_label=lab_r,
                                  value=round(100 * in_tracts[s] / den, 4), year=yr, unit="percent", numerator=in_tracts[s], denominator=den, table=tbl,
                                  quality_flag="decennial_exact_count", **common) | {"tract_boundaries": vint, "race_basis": basis})
            else:
                rows.append(C.row(indicator_id=sh_iid, indicator=sh_lab, geography_id=aid, geography_name=aname, geography_level=lvl, race_group=s, raceth_label=lab_r,
                                  value=None, year=yr, unit="percent", numerator=in_tracts[s], denominator=den, table=tbl, suppressed=True,
                                  suppression_reason="zero_population", quality_flag="no_residents_of_group", **common) | {"tract_boundaries": vint, "race_basis": basis})
            if tl:
                tot = in_tracts["all"]
                co_iid, co_lab, _ = ind_meta(prog, "pop_composition")
                if tot and tot > 0:
                    rows.append(C.row(indicator_id=co_iid, indicator=co_lab, geography_id=aid, geography_name=aname, geography_level=lvl, race_group=s, raceth_label=lab_r,
                                      value=round(100 * in_tracts[s] / tot, 4), year=yr, unit="percent", numerator=in_tracts[s], denominator=tot, table=tbl,
                                      quality_flag="decennial_exact_count", **common) | {"tract_boundaries": vint, "race_basis": basis})
    st = {"programme": prog, "year": yr, "tract_vintage": vint, "designated": len(designated), "matched": len(matched),
          "in_site_crosswalk": sum(1 for g in designated if g in tr_cw), "population_all": sum(pops["tract"][g]["all"] for g in matched),
          "population_black_alone": sum(pops["tract"][g]["black"] for g in matched),
          "black_share_of_state_black_pct": round(100 * sum(pops["tract"][g]["black"] for g in matched) / pops["state"]["31"]["black"], 2),
          "pop_share_of_state_pct": round(100 * sum(pops["tract"][g]["all"] for g in matched) / pops["state"]["31"]["all"], 2),
          "not_in_site_crosswalk": sorted(g for g in designated if g not in tr_cw),
          "not_in_2020_tract_universe": sorted(g for g in designated if g not in P["2020"]["tract"]),
          "crosswalk_legacy_vintage": sorted(g for g in designated if g in tr_cw and tr_cw[g].get("legacy"))}
    report.append(st)
    print(f"{prog} {yr}: tracts {len(designated)} matched {len(matched)} pop {st['population_all']:,.0f} ({st['pop_share_of_state_pct']}%) Black {st['population_black_alone']:,.0f} ({st['black_share_of_state_black_pct']}% of NE Black)")

out = DATA = C.DATA / "geo_indicators_econdev_place_designations_2018_2027.json"
C.write_json(out, rows)
C.write_json(C.CACHE / "designation_report.json", {"cohorts": report, "unmatched": unmatched, "built_at": C.now_iso()}, indent=1)
print("rows", len(rows), "->", out, "| unmatched", len(unmatched))
