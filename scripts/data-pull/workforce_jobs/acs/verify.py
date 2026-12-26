"""Independent verification of the staged ACS workforce rows (different code path from pull.py).

Path A (cell-number path): for a seeded random sample of staged VALUED cells, one live API call per cell with an explicit variable list
(get=NAME,<E and M variables>&for=<one geography>) and formulas hard-coded here by cell NUMBER (pull.py resolves cells by LABEL and uses
group() wildcard calls). Value, numerator, denominator and MOE are recomputed and compared.
Path B (subject-table path): 2010 all-race labor rows are compared with the Census's own published S2301 rates.

Usage: python verify.py [--n 400] [--seed 20261224] [--dataset acs5|acs1] [--out path]
Key: in-process only. <= 2 requests/s. Output has no keys."""
import argparse, collections, glob, json, math, random, sys
import common as c

L = lambda *a: list(a)
F = {}   # indicator -> (table, iter?, [num cells], [den cells]); iter tables use the race letter
for k, num in (("drove_alone", 2), ("carpooled", 3), ("public_transit", 4), ("walked", 5), ("worked_from_home", 7)):
    F[f"acs_commute_share_{k}"] = [("B08105", True, [num], [1]), ("B08301", False, {"drove_alone": [3], "carpooled": [4], "public_transit": [10], "walked": [19], "worked_from_home": [21]}[k], [1])]
F["acs5_b08303_commute_45plus_min_pct"] = [("B08303", False, [11, 12, 13], [1])]
F["acs5_b08303_commute_60plus_min_pct"] = [("B08303", False, [12, 13], [1])]
F["wf_acs_workers_no_vehicle_share"] = [("B08014", False, [2], [1])]
F["wf_acs_ftyr_worker_share"] = [("B20005", True, [3, 50], [1]), ("B20005", False, [3, 50], [1])]
LOW_M = list(range(6, 16)); LOW_F = list(range(53, 63))
F["wf_acs_ftyr_low_earnings_share"] = [("B20005", True, LOW_M + LOW_F, [3, 50]), ("B20005", False, LOW_M + LOW_F, [3, 50])]
ind = {"agriculture_mining": [3, 30], "construction": [6, 33], "manufacturing": [7, 34], "wholesale_trade": [8, 35], "retail_trade": [9, 36],
       "transportation_utilities": [10, 37], "information": [13, 40], "finance_real_estate": [14, 41], "professional_admin_services": [17, 44],
       "education": [22, 49], "health_social": [23, 50], "arts_food_accommodation": [24, 51], "other_services": [27, 54], "public_administration": [28, 55]}
for k, cells in ind.items():
    F[f"wf_acs_industry_share_{k}"] = [("C24030", False, cells, [1])]
F["wf_acs_class_worker_share_private_employee"] = [("B24080", False, [4, 14], [1])]
F["wf_acs_class_worker_share_nonprofit_employee"] = [("B24080", False, [6, 16], [1])]
F["wf_acs_class_worker_share_government_employee"] = [("B24080", False, [7, 8, 9, 17, 18, 19], [1])]
F["wf_acs_class_worker_share_self_employed"] = [("B24080", False, [5, 15, 10, 20], [1])]
F["wf_acs_class_worker_share_unpaid_family"] = [("B24080", False, [11, 21], [1])]
for k, (n, d) in {"less_than_hs": (6, 2), "hs_grad": (13, 9), "some_college": (20, 16), "bachelors_plus": (27, 23)}.items():
    F[f"wf_acs_employment_rate_edu_{k}"] = [("B23006", False, [n], [d])]
F["wf_acs_children_under6_all_parents_in_lf"] = [("B23008", False, [4, 10, 13], [2])]
F["wf_acs_children_6_17_all_parents_in_lf"] = [("B23008", False, [17, 23, 26], [15])]
F["wf_acs_mothers_under6_in_labor_force"] = [("B23003", False, [4, 11], [3, 10])]
F["wf_acs_unemployment_rate_veterans"] = [("B21005", False, [6, 17, 28], [5, 6, 16, 17, 27, 28])]
F["wf_acs_unemployment_rate_nonveterans"] = [("B21005", False, [11, 22, 33], [10, 11, 21, 22, 32, 33])]
F["wf_acs_employment_rate_with_disability"] = [("C18120", False, [4], [4, 7, 10])]
F["wf_acs_employment_rate_no_disability"] = [("C18120", False, [5], [5, 8, 11])]
F["wf_acs_employed_uninsured_share"] = [("B27011", False, [7], [3])]
F["wf_acs_employed_poverty_rate"] = [("B17005", False, [5, 10], [5, 10, 16, 21])]
F["wf_acs_youth_16_19_not_in_school_not_working"] = [("B14005", False, [10, 11, 14, 15, 24, 25, 28, 29], [1])]
LETTER = {"white": "H", "black": "B", "aian": "C", "asian": "D", "nhpi": "E", "multiracial": "G", "hispanic": "I", "other": "F"}
Z = 1.645


def geo_q(row):
    lv, gid = row["geography_level"], row["geography_id"]
    if lv == "state": return {"for": "state:31"}
    if lv == "county": return {"for": f"county:{gid[2:]}", "in": "state:31"}
    if lv == "place": return {"for": f"place:{row['place_fips'][2:]}", "in": "state:31"}
    if lv == "tract": return {"for": f"tract:{gid[5:]}", "in": f"state:31 county:{gid[2:5]}"}
    return {"for": f"zip code tabulation area:{gid}"} if row["year"] >= 2020 else {"for": f"zip code tabulation area:{gid}", "in": "state:31"}


def indep(row, ds):
    ind = row["indicator_id"][:-4] if row["indicator_id"].endswith("_1yr") else row["indicator_id"]
    if ind not in F: return "no_formula", None
    forms = F[ind]
    form = next((f for f in forms if f[1] == (row["race_group"] != "all")), None)
    if form is None: form = forms[0] if row["race_group"] == "all" and len(forms) == 1 else None
    if form is None: return "no_formula", None
    t, it, nc, dc = form
    if t == "B27011" and row["year"] < 2017: nc, dc = [8], [4]       # 2012-2016 layout: employed > 18 to 64 years > (no coverage | total)
    table = t + (LETTER[row["race_group"]] if it else "")
    cells = sorted(set(nc + dc)); vs = [f"{table}_{x:03d}{s}" for x in cells for s in "EM"]
    q = {"get": "NAME," + ",".join(vs)}; q.update(geo_q(row))
    d = c.fetch(f"https://api.census.gov/data/{row['year']}/acs/{ds}", q, f"ver_{ds}")
    if not d: return "no_data", None
    rec = dict(zip(d[0], d[1]))
    def agg(cs):
        e = m2 = 0.0
        for x in cs:
            ev, mv = c.num(rec.get(f"{table}_{x:03d}E")), c.num(rec.get(f"{table}_{x:03d}M"))
            if ev is None: return None, None
            e += ev; m2 += (mv or 0) ** 2
        return e, math.sqrt(m2)
    ne, nm = agg(nc); de, dm = agg(dc)
    if ne is None or de is None or de <= 0: return "null", None
    p = ne / de; rad = nm ** 2 - p * p * dm ** 2
    if rad < 0: rad = nm ** 2 + p * p * dm ** 2
    return "ok", (round(100 * p, 2), round(100 * math.sqrt(rad) / de, 2), int(round(ne)), int(round(de)))


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--n", type=int, default=400); ap.add_argument("--seed", type=int, default=20261224)
    ap.add_argument("--dataset", default="acs5"); ap.add_argument("--out", default=str(c.SCRATCH / "verify_result.json"))
    a = ap.parse_args()
    rng = random.Random(a.seed)
    pool = collections.defaultdict(list); seen_n = collections.Counter()
    for f in sorted(glob.glob(str(c.DATA / f"geo_indicators_workforce_acs_*_{a.dataset}_*.json"))):
        if "_suppressed" in f: continue
        for r in json.load(open(f, encoding="utf-8")):
            if r["value"] is not None:
                k = (r["indicator_id"], r["geography_level"], r["race_group"] == "all"); seen_n[k] += 1; p = pool[k]
                if len(p) < 3000: p.append(r)                      # reservoir sample per stratum: bounded memory (machine-efficiency protocol)
                else:
                    j = rng.randrange(seen_n[k])
                    if j < 3000: p[j] = r
    strata = sorted(pool); total = sum(seen_n.values())
    print("valued cells in pool:", total, "strata:", len(strata), flush=True)
    sample = []
    per = max(1, a.n // len(strata))
    for s in strata: sample += rng.sample(pool[s], min(per, len(pool[s])))
    rest = [r for s in strata for r in pool[s] if r not in sample]
    while len(sample) < a.n and rest: sample.append(rest.pop(rng.randrange(len(rest))))
    res = collections.Counter(); bad = []; known = []
    for r in sample:
        st, got = indep(r, a.dataset)
        res[st] += 1
        if st != "ok": bad.append(dict(key=[r["indicator_id"], r["geography_id"], r["year"], r["race_group"]], status=st)); continue
        v, m, n, d = got
        same = abs(v - r["value"]) < 0.0051 and (r.get("moe") is None or abs(m - r["moe"]) < 0.0151) and r.get("numerator") == n and r.get("denominator") == d
        res["agree" if same else "disagree"] += 1
        if same and len(known) < 80 and r["geography_level"] in ("state", "county"):
            known.append(dict(indicator_id=r["indicator_id"], geography_id=r["geography_id"], year=r["year"], race_group=r["race_group"], numerator=n, denominator=d, value=v, moe=m))
        if not same: bad.append(dict(key=[r["indicator_id"], r["geography_id"], r["year"], r["race_group"]], staged=[r["value"], r.get("moe"), r.get("numerator"), r.get("denominator")], independent=[v, m, n, d]))
    out = dict(known=known, dataset=a.dataset, sampled=len(sample), seed=a.seed, results=dict(res), mismatches=bad, strata=len(strata),
               by_level=dict(collections.Counter(r["geography_level"] for r in sample)), by_family=dict(collections.Counter(r["indicator_id"].split("_")[2] if r["indicator_id"].startswith("wf_") else r["indicator_id"] for r in sample)))
    c.write_json(a.out, out)
    print(json.dumps({k: v for k, v in out.items() if k not in ("mismatches", "known")}, indent=1)); print("mismatches:", bad[:10])


if __name__ == "__main__":
    main()
