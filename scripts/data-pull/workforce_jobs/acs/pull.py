"""ACS workforce pull (topic-workforce-jobs): label-resolved shares by race and geography, ACS 5-year 2010-2024 and 1-year 2010-2025.

Writes NEW files only: public/data/geo_indicators_workforce_acs_<family>_<dataset>_<level>_<years>.json (+ _suppressed companions for place,
tract and ZCTA rows with no published value) and a run summary under the scratch folder. Cells that already exist in the registered files for
an existing indicator id are NOT rewritten: they are compared with the freshly pulled value (agreement is reported) and skipped.

Usage: python pull.py [--dataset acs5|acs1] [--years 2010-2024] [--levels state,county,place,tract,zcta] [--families commute,ftyr,...] [--ids id,id] [--dry]
Key: CENSUS_API_KEY from .env.local, in-process only. <= 2 requests/s. Raw key-free responses cached under scripts/data-pull/.cache/workforce_jobs/acs.
"""
import argparse, collections, json, math, os, re, sys
import common as c
import specs as SP

STATE = "31"
Z90 = 1.645


# ---------------------------------------------------------------- geography helpers
def crosswalk():
    cw = json.load(open(c.DATA / "geo_crosswalk.json", encoding="utf-8-sig"))
    return {t: {x["geography_id"] for x in cw if x["geography_type"] == t} for t in ("zcta", "tract", "county")}, \
           {x["geography_id"]: x["name"] for x in cw if x["geography_type"] == "county"}


def place_bridge():
    b = json.load(open(c.DATA / "geo_place_bridge.json", encoding="utf-8-sig"))
    return {x["place_fips"]: x for x in b}


def geo_query(level, year, zctas):
    if level == "state": return {"for": f"state:{STATE}"}
    if level == "county": return {"for": "county:*", "in": f"state:{STATE}"}
    if level == "place": return {"for": "place:*", "in": f"state:{STATE}"}
    if level == "tract": return {"for": "tract:*", "in": f"state:{STATE} county:*"}
    if level == "zcta":
        if year < 2020: return {"for": "zip code tabulation area:*", "in": f"state:{STATE}"}
        return {"for": "zip code tabulation area:" + ",".join(zctas)}
    raise ValueError(level)


def geo_id(rec, level):
    if level == "state": return "31"
    if level == "county": return rec["state"] + rec["county"]
    if level == "place": return rec["state"] + rec["place"]
    if level == "tract": return rec["state"] + rec["county"] + rec["tract"]
    z = rec.get("zip code tabulation area")
    return z if z and z[:2] in ("68", "69") else None


# ---------------------------------------------------------------- label resolution
def seg(s):
    return re.sub(r":$", "", s.strip().lower())


def path_of(label):
    parts = [seg(x) for x in label.split("!!")]
    if parts and parts[0].startswith("estimate"): parts = parts[1:]
    if parts and parts[0] == "total": parts = parts[1:]
    return parts


class Layout(Exception):
    pass


def resolve(lbls, table, sels):
    out = []
    for regexes, n in sels:
        hit = []
        for var, lab in lbls.items():
            if not (var.endswith("E") and var.startswith(table + "_")) or var.endswith("EA"): continue
            p = path_of(lab)
            if len(p) == len(regexes) and all(re.search(rx, s) for rx, s in zip(regexes, p)):
                hit.append(var)
        if len(hit) != n:
            raise Layout(f"{table}: {len(hit)} cells match {regexes} (expected {n})")
        out += hit
    return out


def agg(rec, vs):
    es, ms = [], []
    for v in vs:
        e, m = c.num(rec.get(v)), c.num(rec.get(v[:-1] + "M"))
        if e is None: return None, None
        es.append(e); ms.append(m)
    if any(m is None for m in ms): return sum(es), None
    return sum(es), math.sqrt(sum(m * m for m in ms))


def prop_moe(ne, nm, de, dm):
    if ne is None or de is None or de <= 0: return None, None
    p = ne / de
    if nm is None or dm is None: return p, None
    rad = nm ** 2 - (p ** 2) * (dm ** 2)
    if rad < 0: rad = nm ** 2 + (p ** 2) * (dm ** 2)
    return p, math.sqrt(rad) / de


def tier(v, moe):
    if v is None or moe is None: return None
    if v <= 0: return "low"
    cv = (moe / Z90) / v * 100
    return "high" if cv < 15 else ("medium" if cv <= 30 else "low")


def compute(num_vars, den_vars, rec, min_den):
    ne, nm = agg(rec, num_vars)
    de, dm = agg(rec, den_vars)
    if ne is None or de is None: return None, None, None, None, "no_estimate"
    if de == 0: return None, None, int(round(ne)), 0, "zero_population"
    if de < min_den: return None, None, int(round(ne)), int(round(de)), "small_denominator"
    p, pm = prop_moe(ne, nm, de, dm)
    v = 100 * p
    if v > 100.0 + 1e-9:
        return None, None, int(round(ne)), int(round(de)), "numerator_exceeds_denominator"
    return round(v, 2), None if pm is None else round(100 * pm, 2), int(round(ne)), int(round(de)), None


# ---------------------------------------------------------------- existing-cell guard (existing ids only)
def existing_cells(ids):
    import pickle, hashlib
    cp = c.SCRATCH / ("existing_cells_" + hashlib.sha1("|".join(sorted(ids)).encode()).hexdigest()[:10] + ".pkl")
    if cp.exists() and not os.environ.get("REFRESH_EXISTING"):
        return pickle.load(open(cp, "rb"))
    reg = json.load(open(c.DATA / "indicator_registry.json", encoding="utf-8"))["indicators"]
    files = sorted({f for i in ids if i in reg for f in reg[i].get("files", [])})
    out = {}
    for f in files:
        if f.startswith("geo_indicators_workforce_acs_"): continue   # this topic's own earlier output
        p = c.DATA / f
        if not p.exists(): continue
        for r in json.load(open(p, encoding="utf-8")):
            if r["indicator_id"] in ids:
                out[(r["indicator_id"], str(r["geography_id"]), r["year"], r["race_group"])] = r.get("value")
    pickle.dump(out, open(cp, "wb"))
    return out


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", default="acs5")
    ap.add_argument("--years")
    ap.add_argument("--levels")
    ap.add_argument("--families")
    ap.add_argument("--ids")
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()
    ds = a.dataset
    if ds == "acs5": years = list(range(2010, 2025)); levels = ["state", "county", "place", "tract", "zcta"]; suffix = ""
    else: years = [y for y in range(2010, 2026) if y != 2020]; levels = ["state", "county", "place"]; suffix = "_1yr"
    if a.years:
        y0, _, y1 = a.years.partition("-"); years = [y for y in years if int(y0) <= y <= int(y1 or y0)]
    if a.levels: levels = a.levels.split(",")
    allspecs = SP.build_specs()
    if a.families: allspecs = [s for s in allspecs if s["family"] in a.families.split(",")]
    if a.ids: allspecs = [s for s in allspecs if s["id"] in a.ids.split(",")]
    xw, county_name = crosswalk(); zctas = sorted(xw["zcta"]); pmap = place_bridge()
    ex_ids = {s["id"] + suffix for s in allspecs if s["existing"]}
    existing = existing_cells(ex_ids) if ex_ids else {}
    print(f"{ds}: {len(allspecs)} specs, years {years[0]}-{years[-1]}, levels {levels}; existing cells loaded for overlap guard: {len(existing)}", flush=True)
    stats = collections.Counter(); skips = []; prov = []
    agree = collections.Counter(); disagree = []
    rows_by_file = collections.defaultdict(list)
    seen = set()
    tables_needed = sorted({(st["table"] + (SP.LETTER[r] if st["iter"] else ""), st["table"]) for s in allspecs for st in s["sets"] for r in st["races"]})
    for yr in years:
        lcache = {}

        def lbls(t):
            if t not in lcache:
                d = c.fetch(f"https://api.census.gov/data/{yr}/acs/{ds}/groups/{t}.json", {}, "grp", use_key=False)
                lcache[t] = None if not d else {k: v.get("label", "") for k, v in d["variables"].items()}
            return lcache[t]

        for level in levels:
            recs = {}

            def get(t):
                if t in recs: return recs[t]
                recs[t] = None
                if lbls(t) is None:
                    skips.append(dict(year=yr, dataset=ds, table=t, level=level, reason="table not published in this vintage")); return None
                q = {"get": f"NAME,group({t})"}; q.update(geo_query(level, yr, zctas))
                try:
                    d = c.fetch(f"https://api.census.gov/data/{yr}/acs/{ds}", q, f"{ds}_{level}")
                except RuntimeError as e:
                    skips.append(dict(year=yr, dataset=ds, table=t, level=level, reason="api error", detail=str(e)[:120])); return None
                if not d:
                    skips.append(dict(year=yr, dataset=ds, table=t, level=level, reason="no data returned (geography or table not published for this vintage)")); return None
                h = d[0]; out = {}
                for row in d[1:]:
                    rec = dict(zip(h, row)); gid = geo_id(rec, level)
                    if gid is not None: out[gid] = rec
                recs[t] = out
                prov.append(dict(year=yr, dataset=ds, table=t, level=level, endpoint=f"https://api.census.gov/data/{yr}/acs/{ds}", rows=len(out)))
                return out

            for s in allspecs:
                for st in s["sets"]:
                    if "years" in st and yr not in st["years"]: continue
                    if ds == "acs1" and st["table"] == "B23001": continue
                    for race in st["races"]:
                        t = st["table"] + (SP.LETTER[race] if st["iter"] else "")
                        d = get(t)
                        if d is None: continue
                        try:
                            nv = resolve(lbls(t), t, st["num"]); dv = resolve(lbls(t), t, st["den"])
                        except Layout as e:
                            skips.append(dict(year=yr, dataset=ds, table=t, level=level, indicator=s["id"], reason="layout changed or cell missing", detail=str(e)[:160])); continue
                        iid = s["id"] + suffix
                        for gid, rec in d.items():
                            if level == "zcta" and gid not in xw["zcta"]: stats["zcta_not_in_site_geography"] += 1; continue
                            if level == "tract" and gid not in xw["tract"]: stats["tract_not_in_site_geography"] += 1; continue
                            if level == "place" and gid not in pmap: stats["place_not_in_bridge"] += 1; continue
                            val, moe, n_, d_, reason = compute(nv, dv, rec, s["min_den"])
                            row = {"indicator_id": iid, "indicator": s["label"] + (" (ACS 1-year)" if suffix else ""), "domain": s["domain"],
                                   "geography_id": gid, "geography_level": level, "geo_type": level, "race_group": race, "raceth_label": SP.LABEL[race],
                                   "value": val, "unit": "percent", "year": yr, "period": (f"{yr-4}-{yr}" if ds == "acs5" else str(yr)),
                                   "source": f"{ds.upper()}-{yr}", "table": t}
                            if moe is not None: row["moe"] = moe
                            if n_ is not None: row["numerator"] = n_
                            if d_ is not None: row["denominator"] = d_
                            row["suppressed"] = val is None
                            if val is not None:
                                rl = tier(val, moe)
                                if rl: row["reliability"] = rl
                            else:
                                row["suppression_reason"] = reason
                            if level == "state": row["geography_name"] = "Nebraska"
                            elif level == "county": row["geography_name"] = rec["NAME"]
                            elif level == "place":
                                pm = pmap[gid]; row["geography_id"] = pm["city_id"]; row["place_fips"] = gid; row["geography_name"] = pm["name"]
                            elif level == "tract": row["geography_name"] = rec["NAME"]; row["tract_boundaries"] = "2020" if yr >= 2020 else "2010"
                            else: row["geography_name"] = rec.get("NAME", "ZCTA5 " + gid)
                            k = (iid, row["geography_id"], yr, race)
                            if k in seen: stats["duplicate_key"] += 1; continue
                            seen.add(k)
                            if k in existing:           # overlap guard: compare, do not rewrite
                                ev = existing[k]; same = (ev is None and val is None) or (ev is not None and val is not None and abs(ev - val) < 0.0051)
                                agree[("same" if same else "different", level)] += 1
                                if not same and len(disagree) < 200: disagree.append(dict(key=list(k), existing=ev, fresh=val))
                                continue
                            stats[f"{level}_{'valued' if val is not None else 'suppressed'}"] += 1
                            rows_by_file[(s["family"], level, yr)].append(row)
        print(yr, "done", {k: v for k, v in stats.items()}, flush=True)
    summary = dict(pulled_at=c.now_iso(), dataset=ds, years=years, levels=levels, stats=dict(stats), skips=skips, provenance=prov,
                   overlap_agreement={f"{k[0]}|{k[1]}": v for k, v in agree.items()}, overlap_disagreements=disagree)
    tag = f"{ds}_{years[0]}_{years[-1]}_{'-'.join(levels)}"
    c.write_json(c.SCRATCH / f"pull_summary_{tag}.json", summary)
    # ---- write files (split: state+county by family/dataset; place/tract/zcta per year; companions for suppressed small-area rows)
    written = write_files(ds, rows_by_file, a.dry)
    c.write_json(c.SCRATCH / f"written_{tag}.json", written)
    print("overlap agreement:", dict(agree)); print("skips:", len(skips), "stats:", dict(stats))


def est_bytes(rows):
    n = min(len(rows), 300)
    return len(json.dumps(rows[:n], separators=(",", ":"))) / max(n, 1) * len(rows)


def write_files(ds, rows_by_file, dry):
    byf = collections.defaultdict(lambda: collections.defaultdict(list))   # (family, group) -> {year: rows}
    for (fam, level, yr), rows in rows_by_file.items():
        grp = "state_county" if level in ("state", "county") else level
        byf[(fam, grp)][yr] += rows
    written = {}
    for (fam, grp), by_year in sorted(byf.items()):
        years = sorted(by_year)
        # split years into chunks <= 18 MB each (estimated)
        chunks, cur, cur_b = [], [], 0.0
        for y in years:
            main = [r for r in by_year[y] if not (r["value"] is None and r["geography_level"] in ("place", "tract", "zcta"))]
            b = est_bytes(main) if main else 0
            if cur and cur_b + b > 18e6: chunks.append(cur); cur, cur_b = [], 0.0
            cur.append(y); cur_b += b
        if cur: chunks.append(cur)
        for ch in chunks:
            rows = [r for y in ch for r in by_year[y]]
            main = [r for r in rows if not (r["value"] is None and r["geography_level"] in ("place", "tract", "zcta"))]
            comp = [r for r in rows if r["value"] is None and r["geography_level"] in ("place", "tract", "zcta")]
            span = f"{ch[0]}" if ch[0] == ch[-1] else f"{ch[0]}_{ch[-1]}"
            base = f"geo_indicators_workforce_acs_{fam}_{ds}_{grp}_{span}"
            for suffix, part in (("", main), ("_suppressed", comp)):
                if not part: continue
                # companion files can still be large: split by year
                if suffix and est_bytes(part) > 22e6:
                    for y in ch:
                        py = [r for r in part if r["year"] == y]
                        if py: emit(base + f"_suppressed_{y}.json", py, dry, written)
                else:
                    emit(base + suffix + ".json", part, dry, written)
    return written


def emit(name, rows, dry, written):
    rows.sort(key=lambda r: (r["indicator_id"], r["year"], r["geography_level"], str(r["geography_id"]), r["race_group"]))
    if not dry: c.write_json(c.DATA / name, rows)
    written[name] = len(rows)
    print("wrote" if not dry else "dry", name, len(rows), flush=True)


if __name__ == "__main__":
    main()
