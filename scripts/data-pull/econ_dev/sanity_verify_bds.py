"""Read-only: re-query BDS API state and every county cell, sum counties per year, compare with the state cell (fresh cache tag; key never printed)."""
import json, collections
import common as K
K.use_cache("sanity_verify")
G = "YEAR,FIRM,ESTAB,EMP,JOB_CREATION,JOB_DESTRUCTION"
s = K.census("timeseries/bds", {"get": G, "for": "state:31"}, "bds_state_sv")
c = K.census("timeseries/bds", {"get": G, "for": "county:*", "in": "state:31"}, "bds_county_sv")
state = {int(r["YEAR"]): r for r in s}
cnt = collections.defaultdict(lambda: collections.defaultdict(list))
for r in c:
    for v in ("EMP", "JOB_CREATION", "JOB_DESTRUCTION", "FIRM", "ESTAB"):
        cnt[int(r["YEAR"])][v].append(r[v])
out = {}
for y in range(2010, 2024):
    row = {"ncounties_returned": len({r["county"] for r in c if int(r["YEAR"]) == y})}
    for v in ("EMP", "JOB_CREATION", "JOB_DESTRUCTION"):
        vals = cnt[y][v]
        nums = [float(x) for x in vals if x not in (None, "", "D", "S", "X", "N", "NA")]
        row[v] = {"state": state[y][v], "sum_counties": sum(nums), "n_numeric": len(nums), "n_non_numeric": len(vals) - len(nums)}
    out[y] = row
json.dump(out, open("../.cache/econ_dev/sanity_verify_bds.json", "w"), indent=1)
for y in (2010, 2019, 2022): print(y, json.dumps(out[y]))
