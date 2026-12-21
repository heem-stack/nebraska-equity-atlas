"""Coverage matrix: observed (our files) vs the SOURCE-published denominator (manifests/economics_source_availability.json, built from API probes).
cells expected = Nebraska geographies the API returns for the table x race groups the source tabulates (9 for race-iterated tables, 1 for totals-only).
For each indicator x geography level x year: expected / published / suppressed / omitted (all-null small-area cells not enumerated).
Usage: python audit_coverage.py <tag>   -> manifests/economics_coverage_<tag>.csv + .md   (tag e.g. before|after)"""
import csv, glob, json, os, sys, collections
import _lib as L

tag = sys.argv[1] if len(sys.argv) > 1 else "after"
AV = json.loads((L.MANIFEST_DIR / "economics_source_availability.json").read_text(encoding="utf-8"))
TABLE_OF = {  # indicator id (base) -> availability key
    "acs_unemployment_rate_v2": "labor C23002/B23025", "acs_labor_force_participation_rate": "labor C23002/B23025", "acs_employment_population_ratio": "labor C23002/B23025",
    "acs_poverty_rate_v2": "poverty B17001", "acs_child_poverty_rate_v2": "child poverty B17020", "acs_median_household_income_v2": "median hh income B19013",
    "acs_per_capita_income_v2": "per capita income B19301", "acs_median_family_income_v2": "family income B19113",
    "acs_median_earnings_all_workers": "earnings B20017", "acs_median_earnings_ftyr_male": "earnings B20017", "acs_median_earnings_ftyr_female": "earnings B20017",
    "acs_earnings_ratio_female_to_male_ftyr": "earnings B20017", "acs_households_income_under_25k_share": "income distribution B19001",
    "acs_households_income_100k_plus_share": "income distribution B19001", "acs_gini_index": "gini B19083", "acs_snap_receipt_rate": "SNAP B22005/B22003"}
for k in ("management_business_science_arts", "service", "sales_office", "natural_resources_construction_maintenance", "production_transportation"):
    TABLE_OF[f"acs_occupation_share_{k}"] = "occupation C24010"
for k in ("drove_alone", "carpooled", "public_transit", "worked_from_home"):
    TABLE_OF[f"acs_commute_share_{k}"] = "commute B08105/B08301"
FILES = []
for pat in ("geo_indicators_economics_*", "geo_indicators_workforce_*"):
    FILES += glob.glob(str(L.DATA_DIR / (pat + ".json")))
if tag == "before":
    keep = {e["output_file"] for e in json.loads((L.MANIFEST_DIR / "economics_before_reopen.json").read_text(encoding="utf-8"))["entries"]}
    FILES = [f for f in FILES if os.path.basename(f) in keep]
obs = collections.defaultdict(lambda: [0, 0, 0])   # (ind, level, year) -> published, suppressed, rows
for f in sorted(FILES):
    n = os.path.basename(f)
    if not (n.startswith("geo_indicators_economics_") or n.startswith("geo_indicators_workforce_")): continue
    for r in json.loads(open(f, encoding="utf-8").read()):
        base = r["indicator_id"][:-4] if r["indicator_id"].endswith("_1yr") else r["indicator_id"]
        ds = "acs1" if r["indicator_id"].endswith("_1yr") else "acs5"
        o = obs[(base if base in TABLE_OF else r["indicator_id"], ds if base in TABLE_OF else "api", r["geography_level"], r["year"])]
        o[2] += 1
        if r["value"] is not None: o[0] += 1
        else: o[1] += 1
rows = []
for (ind, ds, lvl, yr), (pub, sup, n) in sorted(obs.items()):
    if ind in TABLE_OF:
        rec = AV.get(f"{ds}|{TABLE_OF[ind]}|{yr}", {})
        geos = rec.get(f"{lvl}:all", 0) or rec.get(f"{lvl}:race", 0)
        races = 9 if rec.get(f"{lvl}:race", 0) else 1
        if lvl == "zcta":   # ZCTA probe: API publishes ACS5 ZCTA tabulations from the 2011 vintage; current NE ZCTA list = 586 (geo_zip_crosswalk.json)
            geos = 586 if (ds == "acs5" and yr >= 2011) else 0; races = 1 if "gini" in TABLE_OF[ind] else 9
        exp = geos * races
    else:
        exp = None
    rows.append({"indicator_id": ind, "dataset": ds, "level": lvl, "year": yr, "expected_cells_source": exp, "rows": n, "published": pub, "suppressed": sup,
                 "omitted_not_enumerated": None if exp is None else max(exp - n, 0)})
out = L.MANIFEST_DIR / f"economics_coverage_{tag}.csv"
with open(out, "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
agg = collections.defaultdict(lambda: [0, 0, 0, 0, set()])
for r in rows:
    a = agg[(r["level"], r["dataset"])]; a[0] += r["rows"]; a[1] += r["published"]; a[2] += r["suppressed"]; a[3] += (r["expected_cells_source"] or 0); a[4].add(r["year"])
lines = [f"# Economics coverage ({tag}): rows by level x dataset (ACS 'expected' = source-published geographies x races)\n", "| level | dataset | rows | published | suppressed | expected (source) | years |", "|---|---|---|---|---|---|---|"]
for (lvl, ds), a in sorted(agg.items()):
    yrs = sorted(a[4]); lines.append(f"| {lvl} | {ds} | {a[0]:,} | {a[1]:,} | {a[2]:,} | {a[3]:,} | {yrs[0]}-{yrs[-1]} ({len(yrs)}) |")
(L.MANIFEST_DIR / f"economics_coverage_{tag}.md").write_text("\n".join(lines), encoding="utf-8")
print("\n".join(lines))
