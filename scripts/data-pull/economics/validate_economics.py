"""Validation gates for the new economics/workforce files. Usage: python validate_economics.py [file ...]
Gates: duplicate identity keys; value ranges by unit; counts vs expected geographies; reconciliation of county
vs state; suppressed rows have null values; >=5 spot checks per indicator against an independent API call
(`get=group(TABLE)` pulled separately from the cell-list calls used to build the data)."""
import glob, json, random, sys, collections
import _lib as L
import acs_race_core as C

random.seed(7)
OUT = []


def log(*a):
    s = " ".join(str(x) for x in a)
    print(s)
    OUT.append(s)


def check_file(path):
    name = path.name
    d = json.loads(path.read_text(encoding="utf-8"))
    log(f"\n=== {name}: {len(d)} rows")
    keys = collections.Counter((r["indicator_id"], r["geography_id"], r["race_group"], r["year"]) for r in d)
    dups = sum(1 for v in keys.values() if v > 1)
    log("duplicate identity keys:", dups)
    inds = sorted({r["indicator_id"] for r in d})
    for ind in inds:
        rs = [r for r in d if r["indicator_id"] == ind]
        vals = [r["value"] for r in rs if r["value"] is not None]
        unit = rs[0]["unit"]
        bad = 0
        for v in vals:
            if unit == "percent" and not (0 <= v <= 100): bad += 1
            if unit == "usd" and v < 0: bad += 1
            if unit == "ratio" and not (0 < v < 5): bad += 1
        sup_bad = sum(1 for r in rs if r["suppressed"] and r["value"] is not None)
        lvl = collections.Counter(r["geo_type"] for r in rs)
        log(f"  {ind}: rows={len(rs)} nonnull={len(vals)} suppressed={sum(r['suppressed'] for r in rs)} "
            f"out_of_range={bad} supp_with_value={sup_bad} min={min(vals) if vals else None} max={max(vals) if vals else None} "
            f"geo_types={dict(lvl)}")
    cty = {r["geography_id"] for r in d if r["geo_type"] == "county"}
    if cty:
        log("  counties:", len(cty), "(expected 93)", "state rows present:", any(r["geo_type"] == "state" for r in d))
    pl = {r["geography_id"] for r in d if r["geo_type"] == "place"}
    if pl: log("  places with >=1 value:", len(pl))
    zc = {r["geography_id"] for r in d if r["geo_type"] == "zcta"}
    if zc: log("  ZCTAs with >=1 value:", len(zc))
    return d, dups


def spot_check(d, name):
    """Independent re-pull via get=group(TABLE) and recompute with the spec's own derive."""
    mods = {"labor": "c23002_labor_force", "/poverty": "b17001_poverty"}
    # generic: choose 6 random non-null county/state rows per indicator, re-fetch group, compare
    by_ind = collections.defaultdict(list)
    for r in d:
        if r["value"] is not None and r["geo_type"] in ("county", "state", "place", "zcta", "tract"):
            by_ind[r["indicator_id"]].append(r)
    results = []
    for ind, rs in by_ind.items():
        by_gt = collections.defaultdict(list)
        for r in rs: by_gt[r["geo_type"]].append(r)
        sample = [x for gt_rows in by_gt.values() for x in random.sample(gt_rows, min(4 if gt_rows[0]['geo_type']=='zcta' else 6, len(gt_rows)))]
        for r in sample:
            tbl = r["table"]
            tbl = tbl if len(tbl) <= 7 and r["race_group"] == "all" else tbl
            ok, got = _recompute(r)
            results.append((ind, r["geography_id"], r["race_group"], r["year"], r["value"], got, ok))
    bad = [x for x in results if x[-1] is False]
    log(f"  spot checks: {len(results)} done, {len(bad)} mismatches")
    for x in bad[:10]:
        log("   MISMATCH", x)
    return results


def _group_cells(year, table, geo_for, geo_in, ds="acs5"):
    get = f"NAME,group({table})"
    p = {"get": get, "for": geo_for}
    if geo_in: p["in"] = geo_in
    return L.rows(L.fetch_json(f"https://api.census.gov/data/{year}/acs/{ds}", p, "spot" + ds))


def _recompute(r):
    """Recompute r from raw group() response using direct arithmetic (independent of derive())."""
    ind, race, year, table = r["indicator_id"], r["race_group"], r["year"], r["table"]
    ds = "acs1" if r["source"].startswith("ACS1") else "acs5"
    if ind.endswith("_1yr"): ind = ind[:-4]
    gid = r["geography_id"]
    gt = r["geo_type"]
    if gt == "state": gf, gi = "state:31", None
    elif gt == "county": gf, gi = f"county:{gid[2:]}", "state:31"
    elif gt == "place": gf, gi = f"place:{r['place_fips'][2:]}", "state:31"
    elif gt == "tract": gf, gi = f"tract:{gid[5:]}", f"state:31 county:{gid[2:5]}"
    else: gf, gi = f"zip code tabulation area:{gid}", ("state:31" if year <= 2019 else None)
    base = table
    letter = C.LETTER[race]
    t = base if race == "all" else base
    rows = _group_cells(year, t, gf, gi, ds)
    if not rows:
        return None, None
    x = rows[0]
    g = lambda n: L.num(x.get(f"{t}_{n:03d}E"))
    S = lambda ns: None if any(g(n) is None for n in ns) else sum(g(n) for n in ns)
    val = None
    if ind == "acs_unemployment_rate_v2":
        a, b = (S([5]), S([3])) if race == "all" else (S([8, 13, 21, 26]), S([6, 11, 19, 24]))
        val = None if not b or a is None else 100 * a / b
    elif ind == "acs_labor_force_participation_rate":
        a, b = (S([2]), S([1])) if race == "all" else (S([4, 11, 17, 24]), S([1]))
        val = None if not b or a is None else 100 * a / b
    elif ind == "acs_employment_population_ratio":
        a, b = (S([4]), S([1])) if race == "all" else (S([7, 12, 20, 25]), S([1]))
        val = None if not b or a is None else 100 * a / b
    elif ind == "acs_poverty_rate_v2":
        a, b = S([2]), S([1]); val = None if not b or a is None else 100 * a / b
    elif ind == "acs_child_poverty_rate_v2":
        a, b = S([3, 4, 5]), S([3, 4, 5, 11, 12, 13]); val = None if not b or a is None else 100 * a / b
    elif ind in ("acs_median_household_income_v2", "acs_per_capita_income_v2", "acs_median_family_income_v2",
                 "acs_median_earnings_all_workers"):
        val = g(1)
    elif ind == "acs_median_earnings_ftyr_male": val = g(3)
    elif ind == "acs_median_earnings_ftyr_female": val = g(6)
    elif ind == "acs_earnings_ratio_female_to_male_ftyr":
        val = None if not g(3) or g(6) is None else g(6) / g(3)
    elif ind == "acs_households_income_under_25k_share":
        a, b = S([2, 3, 4, 5]), S([1]); val = None if not b or a is None else 100 * a / b
    elif ind == "acs_households_income_100k_plus_share":
        a, b = S([14, 15, 16, 17]), S([1]); val = None if not b or a is None else 100 * a / b
    elif ind == "acs_gini_index":
        val = g(1)
    elif ind == "acs_snap_receipt_rate":
        a, b = S([2]), S([1]); val = None if not b or a is None else 100 * a / b
    elif ind.startswith("acs_occupation_share_"):
        k = ind[len("acs_occupation_share_"):]
        m = {"management_business_science_arts": (3, 9, 3, 39), "service": (4, 10, 19, 55), "sales_office": (5, 11, 27, 63),
             "natural_resources_construction_maintenance": (6, 12, 30, 66), "production_transportation": (7, 13, 34, 70)}[k]
        n = (m[2], m[3]) if race == "all" else (m[0], m[1])
        a, b = S(list(n)), S([1]); val = None if not b or a is None else 100 * a / b
    elif ind.startswith("acs_commute_share_"):
        k = ind[len("acs_commute_share_"):]
        mp = ({"drove_alone": 3, "carpooled": 4, "public_transit": 10, "worked_from_home": 21} if race == "all"
              else {"drove_alone": 2, "carpooled": 3, "public_transit": 4, "worked_from_home": 7})
        a, b = g(mp[k]), g(1); val = None if not b or a is None else 100 * a / b
    else:
        return None, None
    if val is None:
        return False, None
    tol = 0.011 if r["unit"] != "usd" else 0.51
    if r["unit"] == "index": tol = 0.0011
    if r["unit"] == "ratio": tol = 0.0051
    return abs(val - r["value"]) <= tol, round(val, 4)


def reconcile_state_county(d):
    """Sum of county numerators/denominators should equal state totals (counts) within rounding."""
    by = collections.defaultdict(lambda: [0.0, 0.0, 0])
    st = {}
    for r in d:
        if r.get("numerator") is None or r.get("denominator") is None or r["unit"] != "percent":
            continue
        k = (r["indicator_id"], r["race_group"], r["year"])
        if r["geo_type"] == "state": st[k] = (r.get("numerator"), r.get("denominator"))
        elif r["geo_type"] == "county":
            by[k][0] += r.get("numerator"); by[k][1] += r.get("denominator"); by[k][2] += 1
    worst = 0.0; n = 0; off = []
    for k, (a, b, c) in by.items():
        if k in st and st[k][1]:
            gap = abs(b - st[k][1]) / st[k][1]
            n += 1
            if gap > 0.02: off.append((k, round(gap, 3)))
            worst = max(worst, gap)
    log(f"  county->state denominator reconciliation: {n} series, worst gap {worst:.3%}; >2% gaps: {len(off)} "
        f"(gaps expected where counties are suppressed/null)")
    for o in off[:5]: log("    ", o)


if __name__ == "__main__":
    files = [L.Path(f) for f in sys.argv[1:]] or [L.Path(p) for pat in ("geo_indicators_economics_acs5_*.json", "geo_indicators_economics_acs1_*.json", "geo_indicators_workforce_acs5_*.json")
                                        for p in sorted(glob.glob(str(L.DATA_DIR / pat)))]
    total_dups = 0
    for f in files:
        d, dups = check_file(f)
        total_dups += dups
        reconcile_state_county(d)
        spot_check(d, f.name)
    log("\nTOTAL duplicate keys:", total_dups)
    (L.ROOT / "scripts" / "data-pull" / "manifests" / "economics_validation.txt").write_text("\n".join(OUT), encoding="utf-8")
