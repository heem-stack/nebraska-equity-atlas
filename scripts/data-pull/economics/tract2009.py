"""ACS 5-year 2009 (2005-2009) tracts on 2000 census-tract boundaries, for the 9 econ lines data-integrity requires served (tract 2009).
wiring added the 139 legacy 2000-boundary tract ids to geo_crosswalk.json (boundary_vintage '2000', legacy true). Cells the Census leaves null /
zero universe that the matrix counts as published are kept as explicit suppressed rows (filtered to open_audit.json's tract-2009 cells).
Writes to the STAGE dir only (no public/data writes during a wave)."""
import json, sys
import acs_race_core as C, _lib as L
import b19001_income_distribution, b20017_earnings, b19_income, b17001_poverty

STAGE = L.DATA_DIR.parent.parent / "scripts" / "data-pull" / ".stage" / "economics"
FAM = [("income_distribution", b19001_income_distribution.SPEC, "b19001"), ("earnings", b20017_earnings.SPEC, "b20017"),
       ("median_hh_income", b19_income.SPECS["B19013"], "b19013"), ("per_capita_income", b19_income.SPECS["B19301"], "b19301"),
       ("median_family_income", b19_income.SPECS["B19113"], "b19113"), ("poverty", b17001_poverty.SPEC, "b17001")]
audit = json.loads((L.DATA_DIR.parent.parent / "scripts/data-pull/.cache/economics/open_audit.json").read_text(encoding="utf-8"))
want = {(k.split("|")[0], str(g), race) for k, v in audit["cells"].items() if k.endswith("|tract") for (y, race, g, u) in v if y == 2009}
STAGE.mkdir(parents=True, exist_ok=True)
for fam, spec, tag in FAM:
    sink = []; C.OMITTED_SINK = sink
    rows = C.run(spec, ["tract"], [2009], tag=tag)
    C.OMITTED_SINK = None
    keep = [r for r in sink if (r["indicator_id"], str(r["geography_id"]), r["race_group"]) in want]
    print(fam, "published/kept rows", len(rows), "explicit-null rows added", len(keep), "of omitted", len(sink), file=sys.stderr)
    rows += keep
    for r in rows: r["tract_boundaries"] = "2000"      # legacy 2000 census-tract boundaries (as housing-edu's tract 2009 files)
    out = f"geo_indicators_economics_acs5_{fam}_tract_2009.json"
    C.write_output(STAGE / out, rows, {"output_file": out, "source": "Census ACS 5-year 2005-2009 (api.census.gov/data/2009/acs/acs5), tracts on 2000 boundaries",
        "tables": spec["base"] + "A-I", "vintages": [2009], "geo_levels": ["tract"], "indicators": sorted({r["indicator_id"] for r in rows}),
        "scale": "see indicator metadata", "script": "scripts/data-pull/economics/tract2009.py", "note": "2000-boundary tracts (legacy ids in geo_crosswalk, boundary_vintage 2000)"})
