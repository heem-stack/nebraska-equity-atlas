"""Remove one indicator id from this topic's own staged acs5 files (used after a spec change). Atomic rewrite, one file at a time."""
import glob, json, sys
import common as c
ids = set(sys.argv[1:])
for f in sorted(glob.glob(str(c.DATA / "geo_indicators_workforce_acs_*_acs5_*.json"))):
    rows = json.load(open(f, encoding="utf-8"))
    keep = [r for r in rows if r["indicator_id"] not in ids]
    if len(keep) != len(rows):
        print(f.split("\\")[-1], len(rows) - len(keep), "removed", len(keep), "left")
        c.write_json(f, keep) if keep else __import__("os").remove(f)
