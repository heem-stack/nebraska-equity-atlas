"""Generic ACS 5-year race-iteration puller used by the per-table scripts in this folder.

A table spec says which cells to fetch for each race letter and how to derive indicators.
Everything is cached raw (scripts/data-pull/.cache/economics) so reruns are free and idempotent.
"""
import math, sys, json
from pathlib import Path
import _lib as L
import _meta

# race_group -> (table letter, site label, raceth_label used by existing acs_allrace files)
RACE_ORDER = ["white", "black", "aian", "asian", "nhpi", "multiracial", "hispanic", "other", "all"]
LETTER = {"white": "H", "black": "B", "aian": "C", "asian": "D", "nhpi": "E", "multiracial": "G",
          "hispanic": "I", "other": "F", "all": ""}
LABEL = {"white": "White", "black": "Black", "aian": "Native American", "asian": "Asian American",
         "nhpi": "Pacific Islander", "multiracial": "Mixed/other", "hispanic": "Latino",
         "other": "Other", "all": "All"}

MIN_DENOM = 100         # rate suppressed when its denominator (people/households) is below this
BRACKET_FLOOR, BRACKET_CAP = (2499.0,), (250001.0,)
MAX_MOE_PP = 30.0       # ...or when its 90% MOE is >= 30 percentage points (uninformative)
Z90 = 1.645


def tbl(base, race, allbase=None):
    """Table id for race. base like 'C23002' -> 'C23002H'; 'all' uses allbase (e.g. 'B23025') or None."""
    if race == "all":
        return allbase
    return base + LETTER[race]


def fetch_cells(year, table, cells, geo_for, geo_in, tag):
    """Return {geoid_key: {cell: (est, moe)}} + names. cells are ints. Splits calls to <=48 vars."""
    out, names = {}, {}
    per = 22  # cells per call -> 44 vars + NAME + geo
    for part in L.chunks(list(cells), per):
        get = ["NAME"] + [f"{table}_{c:03d}{s}" for c in part for s in ("E", "M")]
        try:
            res = L.acs5(year, get, geo_for, geo_in, cache_name=f"{tag}{L.DATASET if L.DATASET != 'acs5' else ''}_{year}")
        except RuntimeError as e:
            print(f"   ! {e}", file=sys.stderr)
            return None, None
        if not res:
            return None, None
        for r in res:
            gk = _geokey(r)
            names[gk] = r["NAME"]
            d = out.setdefault(gk, {})
            for c in part:
                d[c] = (L.num(r.get(f"{table}_{c:03d}E")), L.num(r.get(f"{table}_{c:03d}M")))
    return out, names


def _geokey(r):
    if "zip code tabulation area" in r:
        return ("zcta", r["zip code tabulation area"])
    if "tract" in r:
        return ("tract", "31" + r["county"] + r["tract"])
    if "place" in r:
        return ("place", "31" + r["place"])
    if "county" in r:
        return ("county", "31" + r["county"])
    return ("state", "NE")


def ssum(cells, ids):
    """Sum estimate+MOE over cell ids. None if any component missing (Census null)."""
    e, m2 = 0.0, 0.0
    for i in ids:
        v = cells.get(i)
        if v is None or v[0] is None:
            return None, None
        e += v[0]
        m2 += (v[1] or 0.0) ** 2
    return e, math.sqrt(m2)


def prop(num, den):
    """Proportion (percent) with Census-approximate MOE. num/den are (est, moe). Returns (pct, moe_pct)."""
    n, nm = num
    d, dm = den
    if n is None or d is None or d <= 0:
        return None, None
    p = n / d
    if nm is None or dm is None:
        return 100 * p, None
    rad = nm ** 2 - (p ** 2) * (dm ** 2)
    if rad < 0:
        rad = nm ** 2 + (p ** 2) * (dm ** 2)
    return 100 * p, 100 * math.sqrt(rad) / d


def ratio(num, den):
    """Ratio (not percent) of two estimates with MOE (for independent estimates)."""
    n, nm = num
    d, dm = den
    if n is None or d is None or d <= 0:
        return None, None
    r = n / d
    if nm is None or dm is None:
        return r, None
    return r, math.sqrt(nm ** 2 + (r ** 2) * (dm ** 2)) / d


def reliability(value, moe):
    if value is None or moe is None or value == 0:
        return None
    cv = (moe / Z90) / abs(value) * 100
    return "high" if cv <= 15 else ("medium" if cv <= 30 else "low")


def make_row(ind, geokey, name, race, year, value, moe, num, den, table, unit, domain="economics",
             min_denom=MIN_DENOM, kind="rate"):
    gt, gid = geokey
    base_ind = ind
    if L.DATASET != "acs5":
        ind = ind + "_" + L.DATASET.replace("acs", "") + "yr"      # e.g. acs_unemployment_rate_v2_1yr (never mixes with 5-year ids)
    suppressed, raw, reason = False, None, None
    # Suppression follows docs/data-standard.md section 6: rate rows are suppressed only when the universe (denominator) is below
    # STATS.MIN_DENOMINATOR = 100. Wide margins of error are NOT a reason to withhold a published estimate: moe + reliability ship with
    # the value and the standard's own CV rule decides display. (The earlier 30-pp-MOE / CV>50% rules left source-published cells unserved.)
    if value is None:
        suppressed = True
        reason = "zero_population" if (den is not None and den == 0) else "no_estimate"   # Census null / zero universe
    elif kind == "rate":
        if den is None or den < min_denom:
            reason = "small_denominator"
    elif kind == "median" and unit == "usd" and value in BRACKET_FLOOR + BRACKET_CAP:
        # Census open-ended brackets: 2,499 = "2,500-" (median in the lowest interval), 250,001 = "250,000+" (top-coded).
        # The number is the bracket bound, not an estimate (annotation fields EA/MA are '-' / '+').
        reason = "api_bracket_floor" if value in BRACKET_FLOOR else "api_bracket_cap"
    if reason and value is not None:
        suppressed, raw, value, moe = True, value, None, None
    row = {
        "indicator_id": ind, "indicator": _meta.label(base_ind) + ("" if L.DATASET == "acs5" else " (ACS 1-year)"), "domain": domain, "geography_id": gid,
        "geography_name": name, "geo_type": gt, "geography_level": gt, "race_group": race,
        "value": None if value is None else (round(value, 3 if unit == "index" else 2) if unit != "usd" else float(round(value))),
        "year": year, "source": f"{L.DATASET.upper()}-{year}", "raceth_label": LABEL[race],
        "unit": unit, "moe": None if moe is None else round(moe, 2),
        "numerator": None if num is None else round(num, 1),
        "denominator": None if den is None else round(den, 1),
        "suppressed": suppressed, "reliability": reliability(value, moe), "table": table,
    }
    if suppressed:
        row["suppression_reason"] = reason
        if gt in ("state", "county") or (reason or "").startswith("api_bracket"):
            row["raw_value_suppressed"] = None if raw is None else round(raw, 2)   # audit only; never display
    return row


def finalize_rows(rows):
    """Apply wiring conventions to any row list (also used by the non-ACS scripts):
    state id '31'; place id 'City:<Name>' via public/data/geo_place_bridge.json (+place_fips); indicator label;
    geography_level; suppressed/null consistency."""
    import json as _j
    bridge = {b["place_fips"]: b for b in _j.loads((L.DATA_DIR / "geo_place_bridge.json").read_text(encoding="utf-8-sig"))}
    miss = set()
    for r in rows:
        gt = r["geo_type"]
        r["geography_level"] = gt
        if "indicator" not in r:
            r["indicator"] = _meta.label(r["indicator_id"])
        if gt == "state":
            r["geography_id"] = "31"
        elif gt == "place" and not str(r["geography_id"]).startswith("City:"):
            fips = r["geography_id"]
            b = bridge.get(fips)
            r["place_fips"] = fips
            if b:
                r["geography_id"] = b["city_id"]
            else:
                miss.add((fips, r["geography_name"]))     # place existed in an older vintage but is not in the current place bridge
                r["_drop"] = True
        if r["value"] is None:
            r["suppressed"] = True
            r.setdefault("suppression_reason", "not_published")
            if gt in ("zcta", "place", "tract"):          # compact: drop empty optional fields on suppressed small-area rows
                for k in ("moe", "numerator", "denominator", "reliability"):
                    if r.get(k) is None:
                        r.pop(k, None)
    if miss:
        print("   ! places not in geo_place_bridge.json (rows dropped):", sorted(miss)[:10], "...", len(miss), file=sys.stderr)
    rows[:] = [r for r in rows if not r.pop("_drop", False)]
    return rows


def clean_name(n, gt):
    if gt == "state":
        return "Nebraska"
    if gt == "zcta":
        return n.replace("ZCTA5 ", "ZCTA5 ").strip()
    return n


def geo_specs(level, zctas=None):
    """(for, in) pairs per geo level for api.census.gov acs5."""
    if level == "state":
        return [("state:31", None)]
    if level == "county":
        return [("county:*", "state:31")]
    if level == "place":
        return [("place:*", "state:31")]
    if level == "tract":
        return [("tract:*", "state:31 county:*")]
    raise ValueError(level)


OMITTED_SINK = None   # set to a list to collect the place/tract rows run() omits (zero universe / Census null); default: omitted silently


def run(spec, levels, years, races=RACE_ORDER, tag=None, drop_null_levels=("place", "tract"), zcta_list=None):
    """spec: {base, allbase, cells:[int], derive: fn(cells, race)->[(ind, value, moe, num, den, unit, kind, domain)]}
    Returns list of rows."""
    rows = []
    tag = tag or spec["base"]
    races = spec.get("races", races)
    for year in years:
        for race in races:
            table = tbl(spec["base"], race, spec.get("allbase"))
            if table is None:
                continue
            cells = spec["cells"] if race != "all" else spec.get("allcells", spec["cells"])
            for level in levels:
                if level == "zcta":
                    out, names = _fetch_zcta(year, table, cells, zcta_list, tag)
                else:
                    out, names = {}, {}
                    for gf, gi in geo_specs(level):
                        o, n = fetch_cells(year, table, cells, gf, gi, tag)
                        if o is None:
                            out = None
                            break
                        out.update(o)
                        names.update(n)
                if not out:
                    print(f"   - {tag} {year} {race} {level}: no data", file=sys.stderr)
                    continue
                for gk, cellvals in out.items():
                    derived = spec["derive"](cellvals, race)
                    for (ind, value, moe, num, den, unit, kind, domain) in derived:
                        r = make_row(ind, gk, clean_name(names[gk], gk[0]), race, year, value, moe, num, den,
                                     table if race != "all" else spec.get("alltable", table),
                                     unit, domain=domain, kind=kind)
                        # place/tract: omit only cells the source publishes nothing for (zero universe / Census null). Cells with a
                        # universe below the standard's minimum are kept as EXPLICIT suppressed rows so coverage is auditable.
                        if r["value"] is None and gk[0] in drop_null_levels and r.get("suppression_reason") in ("zero_population", "no_estimate"):
                            if OMITTED_SINK is not None:      # emit_unpublished.py collects these to serve the audited subset as explicit suppressed rows
                                OMITTED_SINK.append(r)
                            continue
                        rows.append(r)
        print(f"  {tag} {year}: cumulative rows {len(rows)}", file=sys.stderr)
    return rows


def _fetch_zcta(year, table, cells, zcta_list, tag):
    """ZCTA pull. <=2019 vintages: wildcard + in=state:31 (2010 ZCTAs). >=2020: explicit list of current NE ZCTAs
    (2020 vintages cannot be filtered by state). Result restricted to zcta_list (current 586)."""
    out, names = {}, {}
    keep = set(zcta_list)
    for part in L.chunks(list(cells), 22):
        get = ["NAME"] + [f"{table}_{c:03d}{s}" for c in part for s in ("E", "M")]
        reqs = []
        if year <= 2019:
            reqs.append({"get": ",".join(get), "for": "zip code tabulation area:*", "in": "state:31"})
        else:
            for z in L.chunks(sorted(keep), 400):
                reqs.append({"get": ",".join(get), "for": "zip code tabulation area:" + ",".join(z)})
        for p in reqs:
            try:
                data = L.fetch_json(f"https://api.census.gov/data/{year}/acs/acs5", p, f"{tag}z_{year}")
            except RuntimeError as e:
                print(f"   ! {e}", file=sys.stderr)
                return None, None
            if not data:
                continue
            for r in L.rows(data):
                gk = _geokey(r)
                if gk[1] not in keep:
                    continue
                names[gk] = r["NAME"]
                d = out.setdefault(gk, {})
                for c in part:
                    d[c] = (L.num(r.get(f"{table}_{c:03d}E")), L.num(r.get(f"{table}_{c:03d}M")))
    return out, names


def _cell_key(r):
    return (r["indicator_id"], str(r["geography_id"]), r["race_group"], r["year"], r.get("measure"))


def _guard_no_cell_loss(path, rows):
    """Builder guard: every cell (indicator, geography, race, year) present in the previous version of this file must still be
    present (published or explicit suppressed row). A regeneration may add cells and may change published -> suppressed (reason
    recorded), but it must never silently drop a cell. Override only with ALLOW_CELL_LOSS=1."""
    import json as _j, os as _os
    p = Path(path)
    if not p.exists() or _os.environ.get("ALLOW_CELL_LOSS") == "1":
        return
    try:
        prev = _j.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return
    old_keys = {_cell_key(r) for r in prev}
    new_keys = {_cell_key(r) for r in rows}
    lost = old_keys - new_keys
    if lost:
        raise RuntimeError(f"GUARD: {len(lost)} cells present in the previous {p.name} are missing from the new build, e.g. {sorted(lost)[:3]}")
    old_pub = sum(1 for r in prev if r["value"] is not None); new_pub = sum(1 for r in rows if r["value"] is not None)
    if new_pub < old_pub:
        print(f"   note: {p.name} published cells {old_pub} -> {new_pub} (suppression rule change; cells kept as suppressed rows)", file=sys.stderr)


def write_output(path, rows, entry):
    finalize_rows(rows)
    _guard_no_cell_loss(path, rows)          # guard sees ALL cells (main + companion) before the split below
    _export_meta(rows)
    key = lambda r: (r["indicator_id"], r["year"], r["geo_type"], r["geography_id"], r["race_group"])
    rows.sort(key=key)
    levels = set(entry.get("geo_levels", []))
    path = Path(path)
    # place/tract: explicit small-denominator suppressed rows (coverage evidence, no values) go to companion files so the main
    # (registered, size-limited) file keeps only published rows + other suppression reasons. <25 MiB per file: split by year if needed.
    comp = [r for r in rows if levels & {"place", "tract"} and r["value"] is None and r.get("suppression_reason") == "small_denominator"] if (levels & {"place", "tract"}) else []
    main = [r for r in rows if not (levels & {"place", "tract"} and r["value"] is None and r.get("suppression_reason") == "small_denominator")]
    L.write_json(path, main)
    entry = dict(entry)
    entry["row_count"] = len(main); entry["pulled_at"] = L.now_iso()
    L.update_manifest("economics", entry)
    print(f"wrote {path} rows={len(main)}")
    if comp:
        est = len(json.dumps(comp[:200], separators=(",", ":"))) / 200 * len(comp)
        parts = [(None, comp)] if est < 18e6 else [(y, [r for r in comp if r["year"] == y]) for y in sorted({r["year"] for r in comp})]
        for y, part in parts:
            if not part: continue
            cname = path.stem + "_suppressed" + ("" if y is None else f"_{y}") + ".json"
            L.write_json(path.with_name(cname), part)
            e2 = dict(entry); e2.update({"output_file": cname, "row_count": len(part), "pulled_at": L.now_iso(),
                "note": "explicit suppressed rows (universe < 100, value null, denominator shipped); companion to " + path.name})
            L.update_manifest("economics", e2)
            print(f"wrote {path.with_name(cname)} rows={len(part)}")


def _export_meta(rows):
    import json as _j
    p = L.MANIFEST_DIR / "economics_indicator_metadata.json"
    cur = _j.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    for i in {r["indicator_id"] for r in rows}:
        bi = i[:-4] if i.endswith("_1yr") else i
        lab, unit, dec, direction, dfn = _meta.M[bi]
        if i != bi:
            lab, dfn = lab + " (ACS 1-year)", dfn + " ACS 1-year estimate: single-year sample, only areas with 65,000+ people; more current but noisier than 5-year."
        cur[i] = {"indicator": lab, "unit": unit, "decimals": dec, "direction": direction, "definition": dfn,
                  "scale": "percent 0-100" if unit == "percent" else unit}
    p.write_text(_j.dumps(cur, indent=2, sort_keys=True), encoding="utf-8")
