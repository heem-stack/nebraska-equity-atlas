"""One-off, idempotent: apply the Census open-ended-bracket rule to files that are already written/registered
(data-integrity and wiring edited these in place, so they are transformed, not regenerated; the pull scripts now emit the same rule).
Rule (median/usd ids): value 2499 ('2,500-' bottom bracket) -> null, suppressed, api_bracket_floor; value 250001 ('250,000+' top code) -> null,
suppressed, api_bracket_cap; the raw bound kept in raw_value_suppressed (audit only). The female/male earnings ratio is nulled when either input is a bracket bound.
Usage: python bracket_artifacts_inplace.py [--dry]"""
import glob, json, sys, collections
import _lib as L
MED = {"acs_median_household_income_v2", "acs_median_family_income_v2", "acs_median_earnings_all_workers", "acs_median_earnings_ftyr_male", "acs_median_earnings_ftyr_female"}
FLOOR, CAP = 2499, 250001
dry = "--dry" in sys.argv
tot = collections.Counter(); touched = []
for f in sorted(glob.glob(str(L.DATA_DIR / "geo_indicators_*_ac*.json"))):
    name = f.replace("\\", "/").split("/")[-1]
    if not (name.startswith("geo_indicators_economics_acs") or name.startswith("geo_indicators_workforce_acs")): continue
    d = json.loads(open(f, encoding="utf-8").read()); ch = 0
    base = lambda i: i[:-4] if i.endswith("_1yr") else i
    bounds = {}
    for r in d:
        b = base(r["indicator_id"])
        if b in ("acs_median_earnings_ftyr_male", "acs_median_earnings_ftyr_female"):
            raw = r["value"] if r["value"] is not None else r.get("raw_value_suppressed")
            if raw in (FLOOR, CAP): bounds[(r["indicator_id"][-4:] == "_1yr", r["geography_id"], r["race_group"], r["year"])] = raw
    for r in d:
        b = base(r["indicator_id"])
        reason = None
        if b in MED and r["value"] in (FLOOR, CAP):
            reason = "api_bracket_floor" if r["value"] == FLOOR else "api_bracket_cap"; raw = float(r["value"])
        elif b == "acs_earnings_ratio_female_to_male_ftyr" and r["value"] is not None and (r["indicator_id"].endswith("_1yr"), r["geography_id"], r["race_group"], r["year"]) in bounds:
            raw = r["value"]; reason = "api_bracket_floor" if bounds[(r["indicator_id"].endswith("_1yr"), r["geography_id"], r["race_group"], r["year"])] == FLOOR else "api_bracket_cap"
        if reason:
            r["value"] = None; r["suppressed"] = True; r["suppression_reason"] = reason; r["raw_value_suppressed"] = raw
            for k in ("moe", "reliability"):
                r.pop(k, None) if r["geo_type"] in ("zcta", "place", "tract") else r.__setitem__(k, None)
            ch += 1; tot[(b, reason)] += 1
    if ch:
        touched.append((name, ch))
        if not dry: L.write_json(f, d)
print("files changed:", len(touched), "rows:", sum(c for _, c in touched))
for k, v in sorted(tot.items()): print(" ", k, v)
