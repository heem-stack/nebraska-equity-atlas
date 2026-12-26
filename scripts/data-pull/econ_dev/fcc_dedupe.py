"""FCC Form 477 duplicate coverage (finding topic-econ-dev-13).

topic-rural-data stages the FCC Form 477 Area Table county series (geo_indicators_rural_fcc_area_table_county_2016_2021.json). The place helper
(econ_dev/place/05_build_fcc477_rows.py) staged the same Area Tables for state, county and place. Three of the six place measures are, at county level, the
SAME numbers as a rural series (exactly equal, or equal to 100 minus it):

  place id                              county value equals
  fcc477_terrestrial_any_25_3           100 - rural_fcc_no_provider_share_25_3_total
  fcc477_terrestrial_any_100_10         100 - rural_fcc_no_provider_share_100_10_total
  fcc477_terrestrial_2plus_25_3         rural_fcc_two_plus_share_25_3_total

This script proves that equality cell by cell (value, and for the first two also numerator = population - residents with no provider, denominator = population),
and only then removes those county rows from the place file. State and place rows of the three ids stay (the rural file has neither), and the three ids
fcc477_fixed_any_25_3, fcc477_terrestrial_any_1000_100 and fcc477_fiber_any_25_3 stay complete (the rural file has no equivalent).
If any pair fails the check, nothing is removed for that id. Idempotent. Writes fix-reports/econ-dev-fcc-dedupe.json.
Run: python -I scripts/data-pull/econ_dev/fcc_dedupe.py
"""
import json, os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DATA = ROOT / "public" / "data"
NOTES = Path(os.environ.get("NEA_NOTES", r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports"))
PLACE = DATA / "geo_indicators_econdev_place_fcc477_county_place_2016_2021.json"
RURAL = DATA / "geo_indicators_rural_fcc_area_table_county_2016_2021.json"
# place id -> (rural share id, relation, rural count id for numerator check or None)
DUP = {
    "fcc477_terrestrial_any_25_3": ("rural_fcc_no_provider_share_25_3_total", "complement", "rural_fcc_no_provider_25_3_total"),
    "fcc477_terrestrial_any_100_10": ("rural_fcc_no_provider_share_100_10_total", "complement", "rural_fcc_no_provider_100_10_total"),
    "fcc477_terrestrial_2plus_25_3": ("rural_fcc_two_plus_share_25_3_total", "same", None),
}
TOL = 0.0101   # rural values are published to 2 decimals, place values to 4


def load(p):
    j = json.loads(p.read_text(encoding="utf-8-sig"))
    return j if isinstance(j, list) else j.get("rows", j)


def main():
    rows = load(PLACE)
    rural = load(RURAL)
    R = {}
    for r in rural:
        R[(r["indicator_id"], r["geography_id"], r["year"], r.get("measure"))] = r
    report = {"place_rows_before": len(rows), "ids": {}}
    remove = set()
    for pid, (rid, rel, cid) in DUP.items():
        cty = [r for r in rows if r["indicator_id"] == pid and r["geography_level"] == "county"]
        rep = {"rural_id": rid, "relation": rel, "county_rows": len(cty)}
        report["ids"][pid] = rep
        if not cty:
            rep["status"] = "already_removed"
            continue
        bad = []
        for r in cty:
            m = "June" if r["year"] == 2021 else "December"
            o = R.get((rid, r["geography_id"], r["year"], m))
            if o is None or o["value"] is None or r["value"] is None:
                bad.append({"cell": [r["geography_id"], r["year"]], "why": "missing_or_null", "place": r["value"], "rural": None if o is None else o["value"]})
                continue
            exp = 100 - o["value"] if rel == "complement" else o["value"]
            if abs(r["value"] - exp) > TOL:
                bad.append({"cell": [r["geography_id"], r["year"]], "why": "value", "place": r["value"], "rural_expected": exp})
            if cid:
                pop = R.get(("rural_fcc_pop_total", r["geography_id"], r["year"], m))
                npr = R.get((cid, r["geography_id"], r["year"], m))
                if pop and npr and pop["value"] is not None and npr["value"] is not None:
                    if r["denominator"] != pop["value"] or r["numerator"] != pop["value"] - npr["value"]:
                        bad.append({"cell": [r["geography_id"], r["year"]], "why": "counts", "place": [r["numerator"], r["denominator"]], "rural": [pop["value"] - npr["value"], pop["value"]]})
        rep["mismatches"] = len(bad)
        rep["first_mismatches"] = bad[:5]
        if bad:
            rep["status"] = "kept_not_identical"
        else:
            rep["status"] = "removed_identical_to_rural"
            remove.add(pid)
    new = [r for r in rows if not (r["indicator_id"] in remove and r["geography_level"] == "county")]
    report["place_rows_after"] = len(new)
    report["removed"] = len(rows) - len(new)
    if remove:
        tmp = PLACE.with_name(PLACE.name + ".tmp")
        tmp.write_text(json.dumps(new, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, PLACE)
    (NOTES / "econ-dev-fcc-dedupe.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "ids"}), {k: (v["status"], v["mismatches"] if "mismatches" in v else None) for k, v in report["ids"].items()})


if __name__ == "__main__":
    main()
