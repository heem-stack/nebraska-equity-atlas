"""Row counts by BEA table x level, state-shard budget and per-shard gzip estimates, from the ledger and the metadata (no data files read).
Run: python -I scripts/data-pull/econ_dev/bea/40_stats.py"""
import csv, json, collections
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
NOTES = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports")
meta = json.loads((ROOT / "scripts/data-pull/manifests/econ_dev_bea_indicator_metadata.json").read_text(encoding="utf-8"))
led = list(csv.DictReader(open(NOTES / "coverage-ledger-econ-dev-bea.csv", encoding="utf-8")))
BYTES = {"state": 7.1, "county": 7.5, "cbsa": 7.5}     # gzip bytes per row, measured by shard-budget.mjs (integration-runbook section 5)
agg = collections.defaultdict(lambda: {"ids": set(), "cells": 0, "sup": 0})
state_core = state_detail = 0
for r in led:
    m = meta.get(r["measure"])
    if not m:
        continue
    t = m["bea_table"]
    a = agg[(t, r["geography_level"])]
    a["ids"].add(r["measure"]); a["cells"] += int(r["n_cells"]); a["sup"] += int(r["n_suppressed"])
    if r["geography_level"] == "state":
        if m["tier"] == "core" and not m.get("quarterly"):
            state_core += int(r["n_cells"])
        else:
            state_detail += int(r["n_cells"])
out = {"by_table_level": {f"{t}|{l}": {"ids": len(v["ids"]), "rows": v["cells"], "withheld_rows": v["sup"]} for (t, l), v in sorted(agg.items())}}
county_rows = sum(v["cells"] for (t, l), v in agg.items() if l == "county")
out["totals"] = {"ids": len(meta), "rows": sum(v["cells"] for v in agg.values()), "county_rows": county_rows, "county_rows_per_county_shard": county_rows / 93,
                 "state_core_rows": state_core, "state_detail_rows": state_detail,
                 "state_quarterly_rows": sum(v["cells"] for (t, l), v in agg.items() if t in ("SQINC1", "SQGDP1")),
                 "cbsa_rows": sum(v["cells"] for (t, l), v in agg.items() if l == "cbsa")}
out["gzip_estimate_kb"] = {"state_shard_core": round(state_core * BYTES["state"] / 1000, 1), "state_shard_core_plus_detail": round((state_core + state_detail) * BYTES["state"] / 1000, 1),
                           "each_county_shard_added": round(county_rows / 93 * BYTES["county"] / 1000, 1), "assumption": "7.1 bytes/row state, 7.5 bytes/row county (shard-budget.mjs measurement quoted in integration-runbook section 5); withheld rows are mostly null and compress at least as well"}
(NOTES.parent / "econ-dev-bea-stats.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
print(json.dumps(out["totals"], indent=1)); print(json.dumps(out["gzip_estimate_kb"], indent=1))
for k, v in out["by_table_level"].items():
    print(k, v)
