"""Path B: compare the staged all-race 2010 ACS 5-year labor rows (built from B23001) with the Census's own subject table S2301
(S2301_C01 population 16+, C02 in labor force, C03 employed, C04 unemployment rate). One live call per sampled geography. No keys in output."""
import collections, glob, json, random, sys
import common as c
import verify as V

def main():
    rng = random.Random(20261224)
    rows = []
    for f in sorted(glob.glob(str(c.DATA / "geo_indicators_workforce_acs_labor_acs5_*_2010*.json"))):
        if "_suppressed" in f: continue
        rows += [r for r in json.load(open(f, encoding="utf-8")) if r["year"] == 2010 and r["value"] is not None]
    ids = sorted({r["indicator_id"] for r in rows}); by = {i: [r for r in rows if r["indicator_id"] == i] for i in ids}
    cells = collections.defaultdict(dict)
    for i in ids:
        for r in rng.sample(by[i], min(100, len(by[i]))): cells[(r["geography_level"], r["geography_id"], r.get("place_fips"))][i] = r
    res = collections.Counter(); bad = []
    for (lv, gid, pf), d in cells.items():
        r0 = next(iter(d.values()))
        q = {"get": "NAME,S2301_C01_001E,S2301_C01_001M,S2301_C02_001E,S2301_C02_001M,S2301_C03_001E,S2301_C03_001M,S2301_C04_001E,S2301_C04_001M"}; q.update(V.geo_q(r0))
        dd = c.fetch("https://api.census.gov/data/2010/acs/acs5/subject", q, "ver_s2301")
        if not dd: res["no_data"] += 1; continue
        rec = dict(zip(dd[0], dd[1])); t, lf, em, ur = (c.num(rec[f"S2301_C0{k}_001E"]) for k in (1, 2, 3, 4))
        want = {"acs_unemployment_rate_v2": ur, "acs_labor_force_participation_rate": lf, "acs_employment_population_ratio": em}   # 2010 S2301 columns C02 / C03 are the published RATES (percent)
        for i, r in d.items():
            w = want[i]; tol = 0.0501 if i == "acs_unemployment_rate_v2" else 0.0051 * 1.0
            if w is None: res["subject_null"] += 1; continue
            # S2301 'employed' counts civilians only; staged EPR uses civilian employed too. LFPR may differ by the Armed Forces definition.
            ok = abs(w - r["value"]) <= (tol if i == "acs_unemployment_rate_v2" else 0.06)
            res[f"{i}:{'agree' if ok else 'disagree'}"] += 1
            if not ok: bad.append(dict(id=i, geo=r["geography_id"], staged=r["value"], s2301=round(w, 2)))
    out = dict(sampled_geographies=len(cells), results=dict(res), mismatches=bad[:40]); c.write_json(c.SCRATCH / "verify_s2301_result.json", out); print(json.dumps(out, indent=1))

if __name__ == "__main__": main()
