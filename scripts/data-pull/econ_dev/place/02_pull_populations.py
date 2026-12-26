"""Step 2: exact decennial population by race for every Nebraska tract, county and the state, for the tract vintage of each designation.

  2020 tracts: 2020 Census PL 94-171 Redistricting Data (api.census.gov/data/2020/dec/pl): P1 (race alone / two or more, any ethnicity) and P2 (Hispanic or Latino; not Hispanic White / Black alone)
  2010 tracts: 2010 Census SF1 (api.census.gov/data/2010/dec/sf1): P003 (race alone / two or more), P004 (Hispanic or Latino), P005 (not Hispanic by race)
Race groups follow public/data conventions: black = Black or African American ALONE, any ethnicity; white = White alone NOT Hispanic; hispanic = any race;
aian/asian/nhpi/other = alone, any ethnicity; multiracial = two or more races, any ethnicity. The groups overlap (Hispanic with every race alone): never sum them.
Also recorded (not a published group): Black alone not Hispanic (P2_006N / P005004) so the any-ethnicity vs non-Hispanic basis can be compared exactly.
Key read in-process (never printed). Run:  python -I scripts/data-pull/econ_dev/place/02_pull_populations.py
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C
L = C.L

V2020 = ["P1_001N", "P1_003N", "P1_004N", "P1_005N", "P1_006N", "P1_007N", "P1_008N", "P1_009N", "P2_002N", "P2_005N", "P2_006N"]
V2010 = ["P003001", "P003002", "P003003", "P003004", "P003005", "P003006", "P003007", "P003008", "P004003", "P005003", "P005004"]


def pull(url, variables, geo_for, geo_in, name):
    params = {"get": "NAME," + ",".join(variables), "for": geo_for}
    if geo_in:
        params["in"] = geo_in
    data = L.fetch_json(url, params, name)
    if not data:
        raise RuntimeError(f"no data {url} {geo_for}")
    return L.rows(data)


def gid(r):
    if "tract" in r:
        return "31" + r["county"] + r["tract"]
    if "county" in r:
        return "31" + r["county"]
    return "31"


def conv(rec, vs, rmap):
    out = {}
    for slug, (_, v20, v10, _) in C.RACES.items():
        var = v20 if rmap == "2020" else v10
        out[slug] = L.num(rec.get(var))
    nh = C.BLACK_NH[0] if rmap == "2020" else C.BLACK_NH[1]
    out["black_nonhispanic"] = L.num(rec.get(nh))
    return out


res = {"pulled_at": C.now_iso(), "2020": {"tract": {}, "county": {}, "state": {}}, "2010": {"tract": {}, "county": {}, "state": {}}}
for vint, url, vs in (("2020", "https://api.census.gov/data/2020/dec/pl", V2020), ("2010", "https://api.census.gov/data/2010/dec/sf1", V2010)):
    for lvl, gf, gi in (("tract", "tract:*", "state:31 county:*"), ("county", "county:*", "state:31"), ("state", "state:31", None)):
        for r in pull(url, vs, gf, gi, f"pop{vint}_{lvl}"):
            res[vint][lvl][gid(r)] = dict(conv(r, vs, vint), name=r["NAME"])
    print(vint, {k: len(v) for k, v in res[vint].items()})
C.write_json(C.CACHE / "populations.json", res)
print("wrote", C.CACHE / "populations.json")
