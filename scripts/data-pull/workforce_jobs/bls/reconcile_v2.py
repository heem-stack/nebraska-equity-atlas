"""Reconcile the keyed v2 pulls against the series already staged/cached from v1 (and the older economics LAUS cache).
Overlap cells (same series id, year, period) must match exactly: BLS publishes each series at a fixed precision, so any difference
is either a recent-month revision (the last 3 published months of a series, reported separately) or a real mismatch that blocks
wiring. Writes out/reconcile_v2.json; exits 1 when any real mismatch exists. (The QCEW cells are a different concept from CES/LAUS
and are reconciled separately by verify_qcew.py / verify_laus_ces.py.)
Usage: python reconcile_v2.py"""
import glob, json, sys
from pathlib import Path
import common as C

OUT = Path(__file__).parent / "out"; OUT.mkdir(exist_ok=True)


def load(globs):
    V = {}
    for g in globs:
        for f in glob.glob(g):
            d = json.loads(Path(f).read_text(encoding="utf-8"))
            for s in d.get("Results", {}).get("series", []):
                for p in s["data"]:
                    v = None if p["value"] in ("-", "") else float(p["value"].replace(",", ""))
                    V.setdefault(s["seriesID"], {})[(int(p["year"]), p["period"])] = v
    return V


def main():
    V1 = load([str(C.CACHE / "v1_*.json"), str(C.ROOT / "scripts" / "data-pull" / ".cache" / "economics" / "bls_*.json")])
    V2 = load([str(C.CACHE / "v2_*.json")])
    if not V2:
        print("no v2 cache yet: nothing to reconcile"); return 2
    n_overlap = n_equal = 0
    revised, mismatch, v2_only_series, v1_only_cells = [], [], 0, 0
    for sid, cells2 in V2.items():
        cells1 = V1.get(sid)
        if not cells1:
            v2_only_series += 1; continue
        last3 = sorted((k for k, v in cells2.items() if v is not None and k[1] != "M13"))[-3:]
        for k, v1 in cells1.items():
            if k not in cells2:
                v1_only_cells += 1; continue
            v2 = cells2[k]; n_overlap += 1
            if v1 == v2:
                n_equal += 1
            elif k in last3:
                revised.append([sid, k[0], k[1], v1, v2])
            else:
                mismatch.append([sid, k[0], k[1], v1, v2])
    res = {"generated": C.now_iso(), "v1_series": len(V1), "v2_series": len(V2), "v2_series_new_vs_v1": v2_only_series,
           "overlap_cells": n_overlap, "equal": n_equal, "recent_month_revisions": len(revised), "real_mismatches": len(mismatch),
           "v1_cells_missing_in_v2": v1_only_cells, "revised_sample": revised[:20], "mismatch_sample": mismatch[:50],
           "v2_cells_total": sum(len(c) for c in V2.values()),
           "v2_cells_with_value": sum(1 for c in V2.values() for v in c.values() if v is not None)}
    C.write_json(OUT / "reconcile_v2.json", res)
    print({k: v for k, v in res.items() if not k.endswith("sample")})
    return 1 if mismatch else 0


if __name__ == "__main__":
    sys.exit(main())
