"""Step 6: ACS broadband / computer / internet GAPS only (what scripts/data-pull/health_social_infra already loads is not repeated).

Already loaded in the site (registry, 5-year 2017-2024 at state, county, place, ZCTA, tract): B28002 broadband any / cellular only / no subscription, B28003 households (computer + broadband / no
computer / computer without internet), B28009A-I persons by race (same three), B28005 children under 18 (no broadband / no computer).
Table availability (verified against the Census API, key in-process): ACS 5-YEAR starts with the 2013-2017 release (2017): B28002, B28003, B28005, B28009A-I, B28011 return nothing for 2012-2016
(the internet-subscription questions were added in 2013, so no 5-year pool exists before 2017); ACS 1-YEAR B28002/B28003/B28005/B28009 exist from 2013 (no 2020 1-year release; B28011 1-year from 2016).
GAPS staged here:
  5-year 2017-2024, state/county/place/ZCTA/tract, all households or persons:
    B28002 fixed broadband (cable, fiber optic or DSL) share, satellite share, dial-up-only share; B28005 adults 18-64 and 65+ without home broadband and with no computer.
  1-year 2013-2019 and 2021-2024, state / county / place (areas the Census publishes 1-year for, 65,000+ residents): B28002 (any broadband, no subscription, cellular only, fixed, satellite),
    B28003 (3 shares), B28009A-I by race (3 shares; 'All' = sum of the race-alone tables A..G, a true partition of persons in households), B28005 children/18-64/65+ (no broadband, no computer).
B28011 (internet subscription in household) is NOT loaded: 7 of its 8 cells are identical to B28002 cells (checked state 2017 and 2024); only 'other service' is new and it is a type of subscription, not a gap in access.
Race: B28002, B28003, B28005 have no race iterations; B28009A-I do (race of householder; 'white' = White alone not Hispanic, 'hispanic' = any race, others alone, any ethnicity).
Shares are percent of the table universe (households, or people in the age group, or persons in households); MOE by the Census formulas (sum of squares for sums; proportion formula);
a share is suppressed (value null) when its universe is under 100 or the Census returns no estimate; place/ZCTA/tract rows with no estimate are kept as explicit null rows.
Output: public/data/geo_indicators_econdev_place_acs_broadband_<group>_<years>.json (split under 25 MB).
Run: python -I scripts/data-pull/econ_dev/place/06_build_acs_broadband_gaps.py [--only acs5|acs1]
"""
import argparse, json, math, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C
L = C.L
sys.path.insert(0, str(C.ROOT / "scripts" / "data-pull" / "economics"))
import acs_race_core as R   # fetch_cells / _fetch_zcta / prop / ssum / reliability helpers (read-only use)

R.L.CACHE = C.CENSUS_CACHE
MIN_DEN = 100
YEARS5 = list(range(2017, 2025))
YEARS1 = [2013, 2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024]
ZCTAS = sorted(z["zip"] for z in json.loads((C.DATA / "geo_zip_crosswalk.json").read_text(encoding="utf-8-sig"))["zips"] if z["status"] == "zcta_current")
_, CO, _, _ = C.geo_maps()
BRIDGE = C.place_bridge()

# (indicator id, label, table, numerator cells, denominator cell, direction, definition)
SPEC5 = [
    ("econdev_acs5_b28002_fixed_broadband_pct", "Households with fixed broadband (cable, fiber optic or DSL) subscription", "B28002", [7], [1], "higher_better",
     "Households with a 'broadband such as cable, fiber optic, or DSL' subscription (alone or with other types), percent of all households"),
    ("econdev_acs5_b28002_satellite_pct", "Households with a satellite Internet subscription", "B28002", [9], [1], "neutral",
     "Households with a satellite Internet service subscription (alone or with other types), percent of all households"),
    ("econdev_acs5_b28002_dialup_only_pct", "Households whose only Internet is dial-up", "B28002", [3], [1], "lower_better",
     "Households with a dial-up Internet subscription alone, percent of all households"),
    ("econdev_acs5_b28005_adults18_64_no_broadband_pct", "Adults 18 to 64 without a home broadband subscription", "B28005", [10, 12, 13], [8], "lower_better",
     "People 18-64 in households with no computer, a computer with no Internet subscription, or dial-up only, percent of people 18-64 in households"),
    ("econdev_acs5_b28005_adults18_64_no_computer_pct", "Adults 18 to 64 in households with no computer", "B28005", [13], [8], "lower_better",
     "People 18-64 in households with no computer, percent of people 18-64 in households"),
    ("econdev_acs5_b28005_seniors65_no_broadband_pct", "Adults 65 and older without a home broadband subscription", "B28005", [16, 18, 19], [14], "lower_better",
     "People 65 and over in households with no computer, a computer with no Internet subscription, or dial-up only, percent of people 65+ in households"),
    ("econdev_acs5_b28005_seniors65_no_computer_pct", "Adults 65 and older in households with no computer", "B28005", [19], [14], "lower_better",
     "People 65 and over in households with no computer, percent of people 65+ in households"),
]
SPEC1 = [  # 1-year, all-race tables
    ("econdev_acs1_b28002_broadband_any_pct", "Households with broadband of any type (ACS 1-year)", "B28002", [4], [1], "higher_better", "Households with a broadband subscription of any type, percent of households"),
    ("econdev_acs1_b28002_no_internet_subscription_pct", "Households with no Internet subscription (ACS 1-year)", "B28002", [12, 13], [1], "lower_better", "Households with Internet access without a subscription or no Internet access"),
    ("econdev_acs1_b28002_cellular_only_pct", "Households whose only Internet is a cellular data plan (ACS 1-year)", "B28002", [6], [1], "lower_better", "Cellular data plan with no other type of Internet subscription"),
    ("econdev_acs1_b28002_fixed_broadband_pct", "Households with fixed broadband (cable, fiber optic or DSL) subscription (ACS 1-year)", "B28002", [7], [1], "higher_better", "Cable, fiber optic or DSL subscription, alone or with other types"),
    ("econdev_acs1_b28002_satellite_pct", "Households with a satellite Internet subscription (ACS 1-year)", "B28002", [9], [1], "neutral", "Satellite Internet service subscription, alone or with other types"),
    ("econdev_acs1_b28003_households_computer_broadband_pct", "Households with a computer and broadband subscription (ACS 1-year)", "B28003", [4], [1], "higher_better", "Households with a computer and a broadband Internet subscription"),
    ("econdev_acs1_b28003_households_no_computer_pct", "Households with no computer (ACS 1-year)", "B28003", [6], [1], "lower_better", "Households with no computer"),
    ("econdev_acs1_b28003_households_computer_no_internet_pct", "Households with a computer but no Internet subscription (ACS 1-year)", "B28003", [5], [1], "lower_better", "Households with a computer and no Internet subscription"),
    ("econdev_acs1_b28005_children_no_broadband_pct", "Children under 18 without a home broadband subscription (ACS 1-year, all cells)", "B28005", [4, 6, 7], [2], "lower_better", "Children in households with no computer, no Internet subscription, or dial-up only"),
    ("econdev_acs1_b28005_adults18_64_no_broadband_pct", "Adults 18 to 64 without a home broadband subscription (ACS 1-year)", "B28005", [10, 12, 13], [8], "lower_better", "People 18-64 in households with no computer, no Internet subscription, or dial-up only"),
    ("econdev_acs1_b28005_seniors65_no_broadband_pct", "Adults 65 and older without a home broadband subscription (ACS 1-year)", "B28005", [16, 18, 19], [14], "lower_better", "People 65+ in households with no computer, no Internet subscription, or dial-up only"),
]
SPEC1_B28009 = [
    ("econdev_acs1_b28009_persons_computer_broadband_pct", "People in households with a computer and broadband subscription (ACS 1-year, by race of householder)", [4], [1], "higher_better"),
    ("econdev_acs1_b28009_persons_no_computer_pct", "People in households with no computer (ACS 1-year, by race of householder)", [6], [1], "lower_better"),
    ("econdev_acs1_b28009_persons_computer_no_internet_pct", "People in households with a computer but no Internet subscription (ACS 1-year, by race of householder)", [5], [1], "lower_better"),
]
RACE_TBL = {"white": "H", "black": "B", "aian": "C", "asian": "D", "nhpi": "E", "multiracial": "G", "hispanic": "I", "other": "F"}
LABEL = R.LABEL
META = {}


def pull_cells(dataset, year, table, cells, level, tag):
    """Census cells (est, moe) per geography key for one table/year/level via acs_race_core fetchers (cached, rate-limited)."""
    R.L.DATASET = dataset
    if level == "zcta":
        if dataset != "acs5":
            return None, None
        return R._fetch_zcta(year, table, cells, ZCTAS, tag)
    out, names = {}, {}
    for gf, gi in R.geo_specs(level):
        o, n = R.fetch_cells(year, table, cells, gf, gi, tag)
        if o is None:
            return None, None
        out.update(o); names.update(n)
    return out, names


def make(iid, lab, gk, name, race, year, num, nmoe, den, dmoe, table, dataset, vint_note):
    gt, gid = gk
    sup, reason = False, None
    if num is None or den is None or den <= 0:
        sup, reason = True, ("zero_population" if den == 0 else "no_estimate")
    elif den < MIN_DEN:
        sup, reason = True, "small_denominator"
    value = moe = None
    if not sup:
        value, moe = R.prop((num, nmoe), (den, dmoe))
        if value is None:
            sup, reason = True, "no_estimate"
        else:
            value = round(min(max(value, 0.0), 100.0), 3)
            moe = None if moe is None else round(moe, 3)
    r = C.row(indicator_id=iid, indicator=lab, geography_id=gid, geography_name=name, geography_level=gt, race_group=race, raceth_label=LABEL[race], value=value, year=year,
              unit="percent", source=f"{dataset.upper()}-{year}", table=table, vintage=vint_note, moe=moe, numerator=None if num is None else round(num, 1),
              denominator=None if den is None else round(den, 1), suppressed=sup, suppression_reason=reason,
              quality_flag=("reliability_" + (R.reliability(value, moe) or "unknown")) if not sup else "suppressed")
    if gt == "tract":
        r["tract_boundaries"] = "2020" if (dataset == "acs5" and year >= 2021) or (dataset == "acs1" and year >= 2021) else "2010"
    return r


def place_row_fix(r, gk, names):
    if gk[0] == "place":
        b = BRIDGE.get(gk[1])
        if not b:
            return None
        r["place_fips"] = b["place_fips"]; r["geography_id"] = b["city_id"]; r["geography_name"] = b["name"] + ", NE"
    elif gk[0] == "state":
        r["geography_id"] = "31"; r["geography_name"] = "Nebraska"
    elif gk[0] == "county":
        r["geography_name"] = CO.get(gk[1], r["geography_name"])
    return r


def run_spec(dataset, years, levels, spec, rows, race="all"):
    for year in years:
        for level in levels:
            for iid, lab, table, ncells, dcells, direction, definition in spec:
                META[iid] = dict(label=lab, direction=direction, definition=definition, table=table)
            tables = sorted({s[2] for s in spec})
            for table in tables:
                cells = sorted({c for s in spec if s[2] == table for c in s[3] + s[4]})
                out, names = pull_cells(dataset, year, table, cells, level, f"gap_{table}_{level}")
                if not out:
                    print(f"   - {dataset} {year} {table} {level}: no data", file=sys.stderr)
                    continue
                for gk, cv in out.items():
                    for iid, lab, tb, ncells, dcells, direction, definition in spec:
                        if tb != table:
                            continue
                        nm_, nmoe = R.ssum(cv, ncells)
                        dn_, dmoe = R.ssum(cv, dcells)
                        r = make(iid, lab, gk, names[gk], race, year, nm_, nmoe, dn_, dmoe, table, dataset,
                                 "ACS 5-year, " + f"{year - 4}-{year}" if dataset == "acs5" else "ACS 1-year")
                        r = place_row_fix(r, gk, names)
                        if r is None:
                            continue
                        if gk[0] in ("place", "tract", "zcta") and r["suppressed"] and r["suppression_reason"] in ("zero_population", "no_estimate"):
                            for k in ("moe", "numerator", "denominator"):
                                if r.get(k) is None:
                                    r.pop(k, None)
                        rows.append(r)
        print(f"  {dataset} {year}: cumulative rows {len(rows)}", file=sys.stderr)


def run_b28009_acs1(rows):
    """B28009A-I 1-year by race of householder; 'All' = sum of race-alone tables A..G (a partition of persons in households)."""
    letters = "ABCDEFGHI"
    for year in YEARS1:
        for level in ("state", "county", "place"):
            pulls, nm = {}, {}
            for L_ in letters:
                out, names = pull_cells("acs1", year, "B28009" + L_, [1, 4, 5, 6], level, f"gap_b28009{L_}_{level}")
                if out:
                    pulls[L_] = out; nm.update(names)
            if not pulls:
                continue
            geos = sorted({g for o in pulls.values() for g in o})
            for gk in geos:
                targets = [(race, [RACE_TBL[race]]) for race in RACE_TBL] + [("all", list("ABCDEFG"))]
                for race, ls in targets:
                    cvs = [pulls[x].get(gk) for x in ls if x in pulls]
                    if not cvs or any(c is None for c in cvs) or len(cvs) != len(ls):
                        continue
                    for iid, lab, ncells, dcells, direction in SPEC1_B28009:
                        META[iid] = dict(label=lab, direction=direction, definition="B28009A-I: persons in households by race of householder", table="B28009A-I")
                        n_e = n_m = d_e = d_m = 0.0; ok = True
                        for cv in cvs:
                            ne, nmo = R.ssum(cv, ncells); de, dmo = R.ssum(cv, dcells)
                            if ne is None or de is None:
                                ok = False; break
                            n_e += ne; n_m += (nmo or 0) ** 2; d_e += de; d_m += (dmo or 0) ** 2
                        tb = "B28009" + ls[0] if race != "all" else "B28009(A-G)"
                        r = make(iid, lab, gk, nm[gk], race, year, n_e if ok else None, math.sqrt(n_m), d_e if ok else None, math.sqrt(d_m), tb, "acs1", "ACS 1-year")
                        r = place_row_fix(r, gk, nm)
                        if r:
                            rows.append(r)
        print(f"  b28009 acs1 {year}: rows {len(rows)}", file=sys.stderr)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--only", default="")
    a = ap.parse_args()
    if a.only in ("", "acs5"):
        rows5 = []
        for level in ("state", "county", "place", "zcta", "tract"):
            run_spec("acs5", YEARS5, [level], SPEC5, rows5)
        by = {}
        for r in rows5:
            by.setdefault(r["geography_level"], []).append(r)
        for grp, lv in (("statecounty", ("state", "county")), ("place", ("place",)), ("zcta", ("zcta",)), ("tract", ("tract",))):
            rr = [r for l in lv for r in by.get(l, [])]
            C.write_json(C.DATA / f"geo_indicators_econdev_place_acs_broadband_{grp}_2017_2024.json", rr)
            print("wrote", grp, len(rr))
    if a.only in ("", "acs1"):
        rows1 = []
        run_spec("acs1", YEARS1, ["state", "county", "place"], SPEC1, rows1)
        run_b28009_acs1(rows1)
        C.write_json(C.DATA / "geo_indicators_econdev_place_acs_broadband_acs1_2013_2024.json", rows1)
        print("wrote acs1", len(rows1))
    C.write_json(C.CACHE / "acs_gap_meta.json", META, indent=1)
