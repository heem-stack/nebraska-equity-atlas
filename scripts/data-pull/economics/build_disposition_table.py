"""Per-line disposition table for the 84 econ coverage lines (id, level): matrix open cells -> linked-only / new explicit rows / filled / proven gap."""
import json, glob, collections, csv, os
from pathlib import Path
R = Path(__file__).resolve().parents[3]; D = R / "public" / "data"
allow = json.load(open(R / "scripts/data-quality/coverage-allow.json"))["allow"]
lines = {k: v for k, v in allow.items() if v["owner"] == "data-gap-econ"}
# rows I added (new explicit-suppressed / retired-ZCTA rows), keyed (id, level) and split by year window the matrix evaluates (>=2015 for 5-yr ids; 5-yr tract/place 2009-2014 is exposure created by linking)
emit = collections.defaultdict(lambda: collections.Counter())
for f in sorted(glob.glob(str(D / "geo_indicators_*_unpublished.json")) + glob.glob(str(D / "geo_indicators_*zcta_retired_2015_2020.json"))):
    kind = "retired_zcta" if "retired" in f else "unpublished"
    for r in json.load(open(f, encoding="utf8")):
        lvl = r["geography_level"]; y = r["year"]
        if kind == "retired_zcta":
            emit[(r["indicator_id"], lvl)]["zcta_value" if r["value"] is not None else "zcta_suppressed"] += 1
        else:
            emit[(r["indicator_id"], lvl)]["in_matrix_years" if y >= 2015 else "older_vintage_exposure"] += 1
audit = json.load(open(R / "scripts/data-pull/.cache/economics/open_audit.json"))
t09 = {k.split("|")[0] + "|" + k.split("|")[1]: sum(1 for c in v if c[0] == 2009) for k, v in audit["cells"].items()}
out = []
for k, a in sorted(lines.items(), key=lambda kv: -kv[1]["maxOpen"]):
    i, lvl = k.split("|"); e = emit.get((i, lvl), collections.Counter())
    n_open = a["maxOpen"]
    if n_open == 0:
        disp = "no open cells at snapshot (gate allowance only)"
    elif lvl in ("tract", "place", "zcta") and (e["in_matrix_years"] or e["zcta_value"] or e["zcta_suppressed"]):
        disp = "files existed but were not linked to the id (stale data_manifest/registry.files) + new explicit suppressed rows for source-null cells"
        if lvl == "zcta": disp = "files existed but were not linked + retired ZCTA 68969 pulled (vintages 2015-2020)"
    else:
        disp = "files existed but were not linked to the id (stale data_manifest/registry.files); nothing new needed"
    newrows = e["in_matrix_years"] + e["zcta_value"] + e["zcta_suppressed"]
    linked_only = max(0, n_open - newrows)
    out.append({"indicator_id": i, "level": lvl, "open_cells_matrix": n_open, "linked_only_cells": linked_only, "new_explicit_suppressed_rows": e["in_matrix_years"] + e["zcta_suppressed"],
                "new_value_rows": e["zcta_value"], "older_vintage_rows_added": e["older_vintage_exposure"], "tract_2009_proven_gap_cells": t09.get(k, 0),
                "expected_open_after_relink": t09.get(k, 0), "disposition": disp})
p = Path(os.environ.get("OUT", ".")) 
cols = list(out[0].keys())
with open(p / "econ_disposition_table.csv", "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, cols); w.writeheader(); w.writerows(out)
tot = {c: sum(r[c] for r in out) for c in cols if isinstance(out[0][c], int)}
print(json.dumps(tot, indent=1)); print(len(out), "lines")
json.dump(out, open(p / "econ_disposition_table.json", "w"), indent=1)
