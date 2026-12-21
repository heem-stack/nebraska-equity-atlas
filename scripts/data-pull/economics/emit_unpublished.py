"""Serve the cells data-integrity's coverage matrix counts as OPEN but the Census API publishes NO estimate for, as EXPLICIT suppressed rows.

Why these cells exist: for median / dollar tables (B20017 earnings, B19013, ...) the matrix uses the table's all-race "_001E" as the universe, and for
child poverty it uses the all-ages universe, while the indicator's own variable is the by-sex median (B20017_003/_006) or the under-18 universe
(B17020_003..013). At a tract/place the all-race value can be published (>= 100) while the race-iteration cell is a Census null (-666666666) or a
zero universe (no children in that group). run() deliberately omitted those rows; here they are re-derived from the SAME cached API responses,
filtered to exactly the cells in open_audit.json (scripts/data-pull/.cache/economics/open_audit.json, from audit_open_cells.mjs) and written as new,
additive files (reason no_estimate | zero_population, value null, suppressed true, denominator shipped when known). Nothing is imputed.

Output: STAGE dir first (scripts/data-pull/.stage/economics), then moved into public/data by publish_stage.py when no wave is running.
Usage: python emit_unpublished.py            (all groups)   |  python emit_unpublished.py --check   (only report matched / unmatched)
"""
import json, sys, collections
from pathlib import Path
import acs_race_core as C
import _lib as L
import b20017_earnings, b17001_poverty_child, b19_income

STAGE = L.DATA_DIR.parent.parent / "scripts" / "data-pull" / ".stage" / "economics"
AUDIT = L.DATA_DIR.parent.parent / "scripts" / "data-pull" / ".cache" / "economics" / "open_audit.json"

# (family slug, spec, dataset, levels, years, tag)
GROUPS = [
    ("earnings", b20017_earnings.SPEC, "acs5", ["tract", "place"], range(2005, 2026), "b20017"),
    ("child_poverty", b17001_poverty_child.SPEC, "acs5", ["tract", "place"], range(2005, 2026), "b17020"),
    ("earnings", b20017_earnings.SPEC, "acs1", ["place"], range(2005, 2026), "b20017"),
    ("median_hh_income", b19_income.SPECS["B19013"], "acs1", ["place"], range(2005, 2026), "b19013"),
]


def load_open():
    a = json.loads(AUDIT.read_text(encoding="utf-8"))
    keys, uni = set(), {}
    for k, cells in a["cells"].items():
        ind, level = k.split("|")
        for year, race, geo, u in cells:
            keys.add((ind, level, str(geo), race, int(year))); uni[(ind, level, str(geo), race, int(year))] = u
    return keys, uni


def main(check=False):
    want, uni = load_open()
    print("open cells to account for:", len(want), file=sys.stderr)
    found, rows_out = set(), collections.defaultdict(list)
    for fam, spec, ds, levels, years, tag in GROUPS:
        L.DATASET = ds; C.L.DATASET = ds
        for level in levels:
            sink = []; C.OMITTED_SINK = sink
            ids_here = {i[0] for i in spec["derive"]({c: (1.0, 1.0) for c in spec["cells"]}, "white")}
            suffix = "" if ds == "acs5" else "_1yr"
            need = {w for w in want if w[1] == level and w[0] in {i + suffix for i in ids_here}}
            if not need:
                continue
            need = {w for w in need if not (level == "tract" and w[4] == 2009)}   # tract 2009 = 2000 tract boundaries: proven boundary gap, not served
            yrs = sorted({w[4] for w in need})
            if not yrs:
                continue
            main_rows = C.run(spec, [level], yrs, tag=tag)          # also yields the non-omitted rows (ignored here)
            C.OMITTED_SINK = None
            # the cells that run() kept as published rows are by definition not omitted; the omitted ones are in sink
            for r in sink:
                gid = r["geography_id"][1] if isinstance(r["geography_id"], tuple) else r["geography_id"]
                k = (r["indicator_id"], level, str(gid), r["race_group"], int(r["year"]))
                if k in need:
                    found.add(k); rows_out[(fam, ds, level)].append(r)
            # cells also present as non-null / small rows (should not be open): report
            pub = {(r["indicator_id"], level, str(r["geography_id"]), r["race_group"], int(r["year"])): r for r in main_rows}
            for k in need - found:
                if k in pub and pub[k]["value"] is None and pub[k].get("suppression_reason"):
                    # the generator emits this cell as an explicit suppressed row (e.g. api_bracket_floor) but the served file predates it
                    print("  generator row missing from served file:", k, pub[k].get("suppression_reason"), file=sys.stderr)
                    found.add(k); rows_out[(fam, ds, level)].append(pub[k])
                elif k in pub:
                    print("  PUBLISHED but not served (needs a real fill):", k, pub[k].get("value"), file=sys.stderr)
    t09 = {w for w in want if w[1] == "tract" and w[4] == 2009}
    print("tract 2009 (2000-boundary ids; proven gap, not emitted):", len(t09), file=sys.stderr)
    miss = want - found - t09
    print(f"matched {len(found)} of {len(want)}; unmatched {len(miss)}", file=sys.stderr)
    byk = collections.Counter((k[0], k[1]) for k in miss)
    for k, n in sorted(byk.items()):
        print("   unmatched", k, n, file=sys.stderr)
    reasons = collections.Counter(r.get("suppression_reason") for v in rows_out.values() for r in v)
    print("reasons:", dict(reasons), file=sys.stderr)
    if check:
        return
    STAGE.mkdir(parents=True, exist_ok=True)
    for (fam, ds, level), rows in sorted(rows_out.items()):
        C.finalize_rows(rows)
        rows.sort(key=lambda r: (r["indicator_id"], r["year"], str(r["geography_id"]), r["race_group"]))
        ys = sorted({r["year"] for r in rows}); span = f"{ys[0]}_{ys[-1]}"
        name = f"geo_indicators_economics_{ds}_{fam}_{level}_{span}_unpublished.json"
        L.write_json(STAGE / name, rows)
        print("staged", name, len(rows), file=sys.stderr)


if __name__ == "__main__":
    main("--check" in sys.argv)
