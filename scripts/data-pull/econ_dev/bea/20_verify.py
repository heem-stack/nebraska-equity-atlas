"""Independent verification of the staged BEA files (contract item 11). Different code path on purpose:
  * reads the SECOND download (raw2/) with pandas (the builder used the csv module on the first download, raw/);
  * hard-codes its own unit factors and line mappings;
  * recomputes every derived share from the raw cells.
Checks: (1) every staged cell vs the re-downloaded file; (2) every source cell of a staged line is staged (completeness);
(3) accounting identities; (4) 93 counties summed vs the state row; (5) state rows vs SAINC/SAGDP (another BEA product) and duplicate lines
across tables; (6) seeded random sample (>= 300 cells) against the partner BEA product; (7) FRED re-publication of BEA series (no key);
(8) first download vs second download identical (hash and zip CRC).
Run: python -I scripts/data-pull/econ_dev/bea/20_verify.py [--no-fred]
BEA API comparison: 'API unavailable (key not held)'. Nothing here prints or uses a key.
"""
import sys, io, re, json, zipfile, random, math, collections, hashlib, time, urllib.request, urllib.error, argparse
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parents[4]
CACHE = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "bea"
RAW, RAW2 = CACHE / "raw", CACHE / "raw2"
DATA = ROOT / "public" / "data"
MAN = ROOT / "scripts" / "data-pull" / "manifests"
NOTES = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports")
SEED = 20261224
UA = "NebraskaEquityAtlas-research/1.0 (public-data verification)"

FACT = {"Thousands of dollars": 1e3, "Millions of dollars": 1e6, "Millions of current dollars": 1e6, "Dollars": 1.0,
        "Thousands of chained 2017 dollars": 1e3, "Millions of chained 2017 dollars": 1e6, "Millions of constant 2017 dollars": 1e6,
        "Constant 2017 dollars": 1.0, "Number of persons": 1.0, "Number of jobs": 1.0, "Quantity index": 1.0, "Index": 1.0,
        "Percent change": 1.0, "Percentage points": 1.0, "Ratio": 1.0}
TABLE_ZIP = {"SAINC": "SAINC", "SAGDP": "SAGDP", "SAPCE": "SAPCE", "SQINC": "SQINC", "SQGDP": "SQGDP", "SARPP": "SARPP", "SARPI": "SARPP", "SAIRPD": "SARPP",
             "MARPP": "MARPP", "MAIRPD": "MARPP"}

_df = {}


def zip_for(stem):
    for p, z in TABLE_ZIP.items():
        if stem.startswith(p):
            return z
    return stem


def load(stem, root=RAW2):
    """pandas load of the Nebraska part of one BEA csv -> dict {(geo, line): {year_label: raw string}} plus meta."""
    k = (stem, str(root))
    if k in _df:
        return _df[k]
    z = zipfile.ZipFile(root / zip_for(stem) / f"{zip_for(stem)}.zip")
    names = [n for n in z.namelist() if n.endswith(".csv") and n.startswith(stem)]
    pick = None
    for tag in ("_NE_", "_STATE_", "_MSA_", "__ALL_AREAS_"):
        c = [n for n in names if tag in n and re.fullmatch(rf"{re.escape(stem)}{re.escape(tag)}\d{{4}}_\d{{4}}\.csv", n)]
        if c:
            pick = c[0]
            break
    df = pd.read_csv(io.BytesIO(z.read(pick)), dtype=str, encoding="latin-1", keep_default_na=False, skipinitialspace=True, on_bad_lines="skip", engine="python")
    df = df[df["GeoFIPS"].str.fullmatch(r"\d{5}") & df["LineCode"].str.fullmatch(r"\d+")]
    ycols = [c for c in df.columns if re.fullmatch(r"\d{4}(:Q[1-4])?", c)]
    out, descs = {}, {}
    for rec in df[["GeoFIPS", "GeoName", "LineCode", "Description", "Unit"] + ycols].itertuples(index=False):
        geo, name, line, desc, unit = rec[0], rec[1], int(rec[2]), rec[3], rec[4]
        out[(geo, line)] = {y: v.strip() for y, v in zip(ycols, rec[5:])}
        descs[(geo, line)] = (re.sub(r"\s+\d+/(\s*\d+/)*\s*$", "", desc.strip()), unit.strip(), name.strip())
    _df[k] = (out, descs, pick)
    return _df[k]


def num(raw):
    raw = raw.strip()
    if re.fullmatch(r"-?\d+(\.\d+)?", raw):
        return float(raw)
    return None


def close(a, b, tol_abs=1e-6, tol_rel=1e-9):
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= max(tol_abs, tol_rel * max(abs(a), abs(b)))


def staged_files():
    mf = json.loads((MAN / "econ_dev_bea.json").read_text(encoding="utf-8"))
    return [e["output_file"] for e in mf["entries"]]


def geo_code(row):
    return "31000" if row["geography_level"] == "state" else row["geography_id"]


def run(args):
    res = {"method": "second download (raw2) parsed with pandas + own unit factors; compared with the staged JSON; see module docstring",
           "seed": SEED, "bea_api_comparison": "API unavailable (key not held)", "checks": {}, "disagreements": {}}
    files = staged_files()
    # ---- (1) cell-by-cell vs the re-download; (2) completeness
    n = ok = 0
    dis = []
    staged_keys = set()
    per_file = {}
    der_n = der_ok = 0
    staged_lines = collections.defaultdict(set)      # stem -> lines staged (raw rows)
    sample_pool = []
    for fn in files:
        rows = json.loads((DATA / fn).read_text(encoding="utf-8"))
        fn_n = fn_ok = 0
        for r in rows:
            g = geo_code(r)
            yl = f"{r['year']}:{r['measure']}" if r.get("measure") else str(r["year"])
            if r.get("quality_flag") == "derived_share":
                m = re.fullmatch(r"derived (\w+):(\d+) / (\w+):(\d+)", r["table"])
                (ns, nl, ds, dl) = m.group(1), int(m.group(2)), m.group(3), int(m.group(4))
                nraw = load(ns)[0].get((g, nl), {}).get(yl); draw = load(ds)[0].get((g, dl), {}).get(yl)
                nf = FACT[load(ns)[1][(g, nl)][1]]; df_ = FACT[load(ds)[1][(g, dl)][1]]
                nv, dv = (num(nraw) if nraw is not None else None), (num(draw) if draw is not None else None)
                der_n += 1
                if nv is None or dv is None or dv == 0:
                    good = r["value"] is None and r.get("suppression_reason") == "derived_input_withheld"
                else:
                    exp = 100.0 * (nv * nf) / (dv * df_)
                    good = r["value"] is not None and close(r["value"], exp, 1e-6, 1e-9) and close(r.get("numerator"), nv * nf, 1e-6) and close(r.get("denominator"), dv * df_, 1e-6)
                der_ok += good
                if not good:
                    dis.append({"file": fn, "id": r["indicator_id"], "geo": g, "year": yl, "staged": r["value"], "table": r["table"], "kind": "derived"})
                fn_n += 1; fn_ok += good
                continue
            stem, line = r["table"].split(":")
            line = int(line)
            cells, descs, _m = load(stem)
            raw = cells.get((g, line), {}).get(yl)
            n += 1
            fn_n += 1
            staged_keys.add((stem, g, line, yl))
            staged_lines[stem].add(line)
            if raw is None:
                good = False; exp = "no such source cell"
            else:
                unit = descs[(g, line)][1]
                v = num(raw)
                if v is None:
                    exp = None; good = r["value"] is None and r.get("source_flag", "") == raw.strip() and r["suppressed"] is True
                else:
                    exp = v * FACT[unit]; good = r["value"] is not None and close(r["value"], exp, 1e-6, 1e-9) and not r["suppressed"] and "source_flag" not in r
            ok += good
            fn_ok += good
            if not good:
                dis.append({"file": fn, "id": r["indicator_id"], "geo": g, "year": yl, "staged": r["value"], "flag": r.get("source_flag"), "source_raw": raw, "expected": exp, "table": r["table"]})
            elif r["value"] is not None and r["geography_level"] in ("state", "county"):
                sample_pool.append((r["indicator_id"], g, r["year"], r["value"], stem, line))
        per_file[fn] = {"cells": fn_n, "agree": fn_ok}
        del rows
    res["checks"]["cells_vs_redownload"] = {"cells": n, "agree": ok, "rate": ok / n if n else None, "per_file": per_file}
    res["checks"]["derived_shares_recomputed"] = {"cells": der_n, "agree": der_ok, "rate": der_ok / der_n if der_n else None}
    res["disagreements"]["cells_vs_redownload"] = dis[:2000]
    res["checks"]["cells_vs_redownload"]["n_disagreements_total"] = len(dis)
    # ---- completeness: every post-2009 source cell of a staged line (right geography level) is staged
    miss = []
    tot = 0
    for stem, lines in staged_lines.items():
        cells, descs, _m = load(stem)
        for (g, line), yrs in cells.items():
            if line not in lines:
                continue
            if g != "31000" and not re.fullmatch(r"31\d{3}", g) and stem not in ("MARPP", "MAIRPD"):
                continue
            for yl in yrs:
                y = int(yl[:4])
                if y < 2010:
                    continue
                if stem in ("MARPP", "MAIRPD") and not re.search(r"\bNE\b|NE-|-NE", re.sub(r"^[^,]+,\s*", "", descs[(g, line)][2].split("(")[0])):
                    continue
                tot += 1
                if (stem, g, line, yl) not in staged_keys:
                    miss.append((stem, g, line, yl))
    res["checks"]["completeness_source_cells_staged"] = {"source_cells_of_staged_lines": tot, "missing_from_staged": len(miss), "rate": 1 - len(miss) / tot if tot else None,
                                                         "note": "cells of lines whose state-only/county-only staging is by design (for example CAINC91 has no state row) are not counted because those geographies do not exist in the source line"}
    res["disagreements"]["completeness"] = [list(x) for x in miss[:500]]
    # ---- (3) identities (raw2 values, in published units; tolerance = rounding)
    ids = identity_checks()
    res["checks"]["identities"] = ids["summary"]
    res["disagreements"]["identities"] = ids["bad"]
    # ---- (4) counties vs state
    cs = county_sum_checks()
    res["checks"]["county_sum_vs_state"] = cs["summary"]
    res["disagreements"]["county_sum_vs_state"] = cs["bad"]
    # ---- (5) state rows / duplicate lines vs another BEA product
    cp = cross_product_checks()
    res["checks"]["cross_product"] = cp["summary"]
    res["disagreements"]["cross_product"] = cp["bad"]
    # ---- (6) seeded sample against partner product
    sm = seeded_sample(sample_pool)
    res["checks"]["seeded_sample_vs_partner_product"] = sm["summary"]
    res["disagreements"]["seeded_sample"] = sm["bad"]
    res["sample_cells"] = sm["cells"]
    # ---- (8) download repeat
    res["checks"]["redownload_identical"] = redownload_check()
    # ---- (7) FRED
    if not args.no_fred:
        fr = fred_check()
        res["checks"]["fred_republication"] = fr["summary"]
        res["disagreements"]["fred"] = fr["bad"]
    out = NOTES / "econ-dev-bea-verification.json"
    out.write_text(json.dumps(res, indent=1, default=str), encoding="utf-8")
    print(json.dumps({k: (v if not isinstance(v, dict) else {kk: vv for kk, vv in v.items() if kk != "per_file"}) for k, v in res["checks"].items()}, indent=1, default=str)[:6000])


# ------------------------------------------------------------------------------------------------------------------------------
def v(cells, geo, line, yl):
    r = cells.get((geo, line))
    return None if r is None else num(r.get(yl, ""))


def identity_checks():
    summary, bad = {}, []

    def test(name, stem, lhs, rhs_lines, tol_units, geos=None, years=None, sign=None):
        cells, descs, _m = load(stem)
        n = good = untestable = 0
        mx = 0.0
        for (g, line), yrs in cells.items():
            if line != lhs or (geos and not geos(g)):
                continue
            for yl in yrs:
                if years and int(yl[:4]) < years:
                    continue
                if int(yl[:4]) < 2010:
                    continue
                a = v(cells, g, lhs, yl)
                parts = [v(cells, g, p, yl) for p in rhs_lines]
                if a is None or any(p is None for p in parts):
                    untestable += 1
                    continue
                s = sum(parts)
                n += 1
                d = abs(a - s)
                mx = max(mx, d)
                if d <= tol_units:
                    good += 1
                else:
                    bad.append({"identity": name, "geo": g, "year": yl, "lhs": a, "sum_of_parts": s, "diff": a - s})
        summary[name] = {"tested": n, "within_tolerance": good, "untestable_because_a_part_is_withheld": untestable, "max_abs_diff_published_units": mx, "tolerance_published_units": tol_units}

    allg = None
    test("CAINC4: personal income = nonfarm + farm (10 = 11 + 12)", "CAINC4", 10, [11, 12], 3, allg)
    test("CAINC4: personal income = net earnings + dividends/interest/rent + transfers (10 = 45 + 46 + 47)", "CAINC4", 10, [45, 46, 47], 4, allg)
    test("CAINC4: earnings = wages + supplements + proprietors (35 = 50 + 60 + 70)", "CAINC4", 35, [50, 60, 70], 4, allg)
    test("CAINC4: proprietors = farm + nonfarm (70 = 71 + 72)", "CAINC4", 70, [71, 72], 3, allg)
    test("CAINC4: supplements = pensions/insurance + govt social insurance (60 = 61 + 62)", "CAINC4", 60, [61, 62], 3, allg)
    test("CAINC4: social-insurance contributions (36 = 37 + 38)", "CAINC4", 36, [37, 38], 3, allg)
    test("CAINC4: net earnings = earnings - contributions + residence adjustment (45 = 35 - 36 + 42)", "CAINC4", 45, [35], 10 ** 12)  # replaced below
    summary.pop("CAINC4: net earnings = earnings - contributions + residence adjustment (45 = 35 - 36 + 42)")
    bad[:] = [b for b in bad if not b["identity"].startswith("CAINC4: net earnings = earnings")]
    cells, _d, _m = load("CAINC4")
    n = good = unt = 0; mx = 0.0
    for (g, line), yrs in cells.items():
        if line != 45:
            continue
        for yl in yrs:
            if int(yl[:4]) < 2010:
                continue
            a, e, c, r_ = (v(cells, g, 45, yl), v(cells, g, 35, yl), v(cells, g, 36, yl), v(cells, g, 42, yl))
            if None in (a, e, c, r_):
                unt += 1; continue
            n += 1; d = abs(a - (e - c + r_)); mx = max(mx, d)
            if d <= 4:
                good += 1
            else:
                bad.append({"identity": "CAINC4 45 = 35 - 36 + 42", "geo": g, "year": yl, "lhs": a, "sum_of_parts": e - c + r_, "diff": a - (e - c + r_)})
    summary["CAINC4: net earnings = earnings - contributions + residence adjustment (45 = 35 - 36 + 42)"] = {"tested": n, "within_tolerance": good, "untestable_because_a_part_is_withheld": unt, "max_abs_diff_published_units": mx, "tolerance_published_units": 4}
    # earnings by industry
    test("CAINC5N: earnings = farm + nonfarm (35 = 81 + 82)", "CAINC5N", 35, [81, 82], 3)
    test("CAINC5N: nonfarm = private nonfarm + government (82 = 90 + 2000)", "CAINC5N", 82, [90, 2000], 3)
    test("CAINC5N: private nonfarm = sum of 2-digit sectors (90 = 100+200+...+1900)", "CAINC5N", 90, [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900], 10)
    test("CAINC5N: government = federal civilian + military + state and local (2000 = 2001 + 2002 + 2010)", "CAINC5N", 2000, [2001, 2002, 2010], 3)
    test("CAINC5N: manufacturing = durable + nondurable (500 = 510 + 530)", "CAINC5N", 500, [510, 530], 3)
    test("CAINC6N: compensation = wages + supplements... (1 = 81 + 82)", "CAINC6N", 1, [81, 82], 3)
    # GDP current dollars
    test("CAGDP2: all industries = private + government (1 = 2 + 83)", "CAGDP2", 1, [2, 83], 3)
    test("CAGDP2: private = sum of 14 industry groups (2 = 3+6+10+11+12+34+35+36+45+50+59+68+75+82)", "CAGDP2", 2, [3, 6, 10, 11, 12, 34, 35, 36, 45, 50, 59, 68, 75, 82], 10)
    test("CAGDP2: private = goods-producing + services-providing (2 = 91 + 92)", "CAGDP2", 2, [91, 92], 3)
    test("CAGDP2: manufacturing = durable + nondurable (12 = 13 + 25)", "CAGDP2", 12, [13, 25], 3)
    test("CAGDP2: finance, insurance, real estate = finance + real estate (50 = 51 + 56)", "CAGDP2", 50, [51, 56], 3)
    test("CAGDP2: professional and business = 54+55+56 (59 = 60 + 64 + 65)", "CAGDP2", 59, [60, 64, 65], 3)
    test("CAEMP25N: total jobs = wage and salary + proprietors (10 = 20 + 40)", "CAEMP25N", 10, [20, 40], 0)
    test("CAEMP25N: proprietors = farm + nonfarm (40 = 50 + 60)", "CAEMP25N", 40, [50, 60], 0)
    # per capita = income / population (published rounded to dollars)
    cells, descs, _m = load("CAINC1")
    n = good = 0; mx = 0.0
    for (g, line), yrs in cells.items():
        if line != 3:
            continue
        for yl in yrs:
            if int(yl[:4]) < 2010:
                continue
            pc, pi, pop = v(cells, g, 3, yl), v(cells, g, 1, yl), v(cells, g, 2, yl)
            if None in (pc, pi, pop) or not pop:
                continue
            n += 1
            e = pi * 1000 / pop
            d = abs(pc - e); mx = max(mx, d)
            if d <= 1.0 + 500.0 / pop:
                good += 1
            else:
                bad.append({"identity": "CAINC1 per capita = income / population", "geo": g, "year": yl, "lhs": pc, "sum_of_parts": e, "diff": pc - e})
    summary["CAINC1: per capita personal income = personal income x 1000 / population (within $1 + rounding of income)"] = {"tested": n, "within_tolerance": good, "max_abs_diff_dollars": mx}
    # quantity index = 100 x real GDP / real GDP 2017
    c8, _d8, _ = load("CAGDP8"); c9, _d9, _ = load("CAGDP9")
    n = good = 0; mx = 0.0
    for (g, line), yrs in c8.items():
        if line != 1:
            continue
        base = v(c9, g, 1, "2017")
        if not base:
            continue
        for yl in yrs:
            if int(yl[:4]) < 2010:
                continue
            q, r_ = v(c8, g, 1, yl), v(c9, g, 1, yl)
            if q is None or r_ is None:
                continue
            n += 1
            d = abs(q - 100.0 * r_ / base); mx = max(mx, d)
            if d <= 0.0006 + 1e-7 * 100 / max(1, base) * 1000:
                good += 1
            else:
                bad.append({"identity": "CAGDP8 line 1 = 100 x CAGDP9 line 1 / 2017 value", "geo": g, "year": yl, "lhs": q, "sum_of_parts": 100.0 * r_ / base, "diff": q - 100.0 * r_ / base})
    summary["CAGDP8 vs CAGDP9: quantity index = 100 x real GDP / real GDP in 2017"] = {"tested": n, "within_tolerance": good, "max_abs_diff_index_points": mx}
    return {"summary": summary, "bad": bad[:1500]}


def county_sum_checks():
    summary, bad = {}, []
    specs = [("CAINC1", [1, 2]), ("CAINC4", [10, 11, 12, 35, 36, 42, 45, 46, 47, 50, 60, 70, 71, 72]), ("CAINC5N", [81, 82, 90, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000]),
             ("CAINC6N", [1, 81, 82, 90]), ("CAGDP2", [1, 2, 83, 3, 6, 11, 12, 34, 35, 36, 45, 50, 59, 68, 75, 82]), ("CAEMP25N", [10, 20, 40, 80, 90, 2000]), ("CAINC91", [10, 20, 30])]
    for stem, lines in specs:
        cells, descs, _m = load(stem)
        n = good = untest = 0; mx = 0.0; mxrel = 0.0
        for line in lines:
            for yl in {y for (g, l), yrs in cells.items() if l == line for y in yrs if int(y[:4]) >= 2010}:
                st = v(cells, "31000", line, yl)
                cs = [v(cells, f"31{(1 + 2 * i):03d}", line, yl) for i in range(93)]
                if st is None or any(c is None for c in cs):
                    untest += 1
                    continue
                n += 1
                d = abs(sum(cs) - st)
                mx = max(mx, d); mxrel = max(mxrel, d / abs(st) if st else 0)
                tol = 0.5 * 93 + 1
                if d <= tol:
                    good += 1
                else:
                    bad.append({"table": stem, "line": line, "year": yl, "state": st, "sum_of_93_counties": sum(cs), "diff": sum(cs) - st})
        if stem == "CAINC91":
            summary[stem] = {"note": "no state row in the CAINC91 Nebraska file: nothing to compare", "tested": 0}
            continue
        summary[stem] = {"lines_checked": lines, "tested_cells": n, "state_equals_county_sum_within_rounding": good, "untestable_because_state_or_a_county_is_withheld": untest,
                         "max_abs_diff_published_units": mx, "max_rel_diff": mxrel, "tolerance": "93 x half a published unit + 1"}
    return {"summary": summary, "bad": bad[:1500]}


PAIRS_SAINC = {"CAINC1": "SAINC1", "CAINC4": "SAINC4", "CAINC5N": "SAINC5N", "CAINC6N": "SAINC6N", "CAINC30": "SAINC30"}
PAIRS_SAGDP = {"CAGDP2": "SAGDP2", "CAGDP9": "SAGDP9", "CAGDP8": "SAGDP8", "CAGDP11": "SAGDP11"}
# duplicate lines (same meaning in two county tables): (table, line) -> (partner table, line); proven equal for the state and all 93 counties
DUPS = {("CAINC4", 10): ("CAINC1", 1), ("CAINC4", 20): ("CAINC1", 2), ("CAINC4", 30): ("CAINC1", 3),
        ("CAINC30", 10): ("CAINC1", 1), ("CAINC30", 45): ("CAINC4", 45), ("CAINC30", 50): ("CAINC4", 47), ("CAINC30", 90): ("CAINC4", 46),
        ("CAINC30", 100): ("CAINC1", 2), ("CAINC30", 110): ("CAINC1", 3), ("CAINC30", 180): ("CAINC4", 35), ("CAINC30", 190): ("CAINC4", 50),
        ("CAINC30", 200): ("CAINC4", 60), ("CAINC30", 201): ("CAINC4", 61), ("CAINC30", 202): ("CAINC4", 38), ("CAINC30", 210): ("CAINC4", 70),
        ("CAINC30", 220): ("CAINC4", 71), ("CAINC30", 230): ("CAINC4", 72), ("CAINC4", 62): ("CAINC4", 38),
        ("CAINC5N", 10): ("CAINC1", 1), ("CAINC5N", 20): ("CAINC1", 2), ("CAINC5N", 30): ("CAINC1", 3), ("CAINC5N", 35): ("CAINC4", 35),
        ("CAINC5N", 36): ("CAINC4", 36), ("CAINC5N", 37): ("CAINC4", 37), ("CAINC5N", 38): ("CAINC4", 38), ("CAINC5N", 42): ("CAINC4", 42),
        ("CAINC5N", 45): ("CAINC4", 45), ("CAINC5N", 46): ("CAINC4", 46), ("CAINC5N", 47): ("CAINC4", 47), ("CAINC5N", 50): ("CAINC4", 50),
        ("CAINC5N", 60): ("CAINC4", 60), ("CAINC5N", 61): ("CAINC4", 61), ("CAINC5N", 62): ("CAINC4", 38), ("CAINC5N", 70): ("CAINC4", 70),
        ("CAINC5N", 71): ("CAINC4", 71), ("CAINC5N", 72): ("CAINC4", 72),
        ("CAINC6N", 5): ("CAINC4", 50), ("CAINC6N", 6): ("CAINC4", 60), ("CAINC6N", 7): ("CAINC4", 61), ("CAINC6N", 8): ("CAINC4", 38),
        ("CAGDP1", 1): ("CAGDP9", 1), ("CAGDP1", 2): ("CAGDP8", 1), ("CAGDP1", 3): ("CAGDP2", 1)}


def tolerance(u1, u2):
    return 0.5 * max(FACT[u1], FACT[u2]) + 1e-6


def cross_product_checks():
    summary, bad = {}, []
    # duplicate lines across county tables (all geographies)
    for (t1, l1), (t2, l2) in DUPS.items():
        c1, d1, _ = load(t1); c2, d2, _ = load(t2)
        n = good = 0
        for (g, line), yrs in c1.items():
            if line != l1:
                continue
            for yl in yrs:
                if int(yl[:4]) < 2010:
                    continue
                a = num(yrs[yl]); b = num(c2.get((g, l2), {}).get(yl, ""))
                fa = FACT[d1[(g, line)][1]]; fb = FACT[d2[(g, l2)][1]] if (g, l2) in d2 else fa
                raw_a, raw_b = yrs[yl], c2.get((g, l2), {}).get(yl, "")
                n += 1
                if (a is None and b is None and raw_a == raw_b) or (a is not None and b is not None and abs(a * fa - b * fb) <= 1e-6):
                    good += 1
                else:
                    bad.append({"duplicate_pair": f"{t1}:{l1} vs {t2}:{l2}", "geo": g, "year": yl, "a": raw_a, "b": raw_b})
        summary[f"{t1}:{l1} = {t2}:{l2}"] = {"cells": n, "equal": good}
    # state row (county tables, Dec 2026) vs state tables (SAINC Sept 2026, SAGDP Sept 2026)
    for t1, t2 in {**PAIRS_SAINC, **PAIRS_SAGDP}.items():
        c1, d1, _ = load(t1); c2, d2, _ = load(t2)
        n = good = withheld_both = 0
        by_desc2 = {d2[(g, l)][0]: l for (g, l) in c2 if g == "31000"} if t2.startswith("SAGDP") else None
        for (g, line), yrs in c1.items():
            if g != "31000":
                continue
            l2 = line if by_desc2 is None else by_desc2.get(d1[(g, line)][0])
            if l2 is None or (g, l2) not in c2:
                continue
            for yl in yrs:
                if int(yl[:4]) < 2010:
                    continue
                a = num(yrs[yl]); b = num(c2[(g, l2)].get(yl, ""))
                if a is None and b is None:
                    withheld_both += 1
                    continue
                n += 1
                fa = FACT[d1[(g, line)][1]]; fb = FACT[d2[(g, l2)][1]]
                if a is not None and b is not None and abs(a * fa - b * fb) <= tolerance(d1[(g, line)][1], d2[(g, l2)][1]):
                    good += 1
                else:
                    bad.append({"pair": f"{t1} state row vs {t2}", "line_a": line, "line_b": l2, "desc": d1[(g, line)][0], "year": yl, "a_raw": yrs[yl], "b_raw": c2[(g, l2)].get(yl)})
        summary[f"{t1} state row vs {t2} (Dec 2026 county release vs Sept 2026 state release)"] = {"cells": n, "agree_within_unit_rounding": good, "both_withheld": withheld_both}
    return {"summary": summary, "bad": bad[:2000]}


def seeded_sample(pool):
    rnd = random.Random(SEED)
    # candidates: staged state/county cells that have a partner in another BEA product (duplicate line for counties and states; SAINC/SAGDP for the state)
    inv = collections.defaultdict(list)
    for (t1, l1), (t2, l2) in DUPS.items():
        inv[(t2, l2)].append((t1, l1))
    cand = []
    for (ind, g, y, val, stem, line) in pool:
        if g == "31000" and (stem in PAIRS_SAINC or stem in PAIRS_SAGDP):
            cand.append((ind, g, y, val, stem, line, "state_table"))
        elif (stem, line) in inv:
            cand.append((ind, g, y, val, stem, line, "dup_line"))
    rnd.shuffle(cand)
    pick = cand[:600]
    res, bad, cells = 0, [], []
    n = good = 0
    for (ind, g, y, val, stem, line, kind) in pick:
        yl = str(y)
        if kind == "state_table":
            t2 = PAIRS_SAINC.get(stem) or PAIRS_SAGDP[stem]
            c2, d2, _ = load(t2); c1, d1, _ = load(stem)
            if t2.startswith("SAGDP"):
                desc = d1[(g, line)][0]
                l2 = next((l for (gg, l) in c2 if gg == "31000" and d2[(gg, l)][0] == desc), None)
            else:
                l2 = line
            if l2 is None or (g, l2) not in c2:
                continue
            b = num(c2[(g, l2)].get(yl, ""))
            fb = FACT[d2[(g, l2)][1]]
            tol = tolerance(d1[(g, line)][1], d2[(g, l2)][1])
            partner = f"{t2}:{l2}"
        else:
            t2, l2 = None, None
            for (t1, l1) in inv[(stem, line)]:
                c2, d2, _ = load(t1)
                if (g, l1) in c2:
                    b = num(c2[(g, l1)].get(yl, "")); fb = FACT[d2[(g, l1)][1]]; tol = 1e-6; partner = f"{t1}:{l1}"
                    break
            else:
                continue
        n += 1
        ok_ = b is not None and abs(val - b * fb) <= tol
        good += ok_
        cells.append({"id": ind, "geo": g, "year": y, "staged": val, "partner": partner, "partner_value": None if b is None else b * fb, "agree": bool(ok_)})
        if not ok_:
            bad.append(cells[-1])
        if n >= 400:
            break
    return {"summary": {"seed": SEED, "n_sampled": n, "agree": good, "rate": good / n if n else None, "candidate_pool": len(cand)}, "bad": bad, "cells": cells}


def redownload_check():
    out = {"zips": {}, "identical_zip_bytes": 0, "identical_member_crc": 0, "members_compared": 0, "differences": []}
    for d in sorted(p.name for p in RAW.iterdir() if p.is_dir()):
        a, b = RAW / d / f"{d}.zip", RAW2 / d / f"{d}.zip"
        if not b.exists():
            out["differences"].append({"zip": d, "issue": "second download missing"}); continue
        ha = hashlib.sha256(a.read_bytes()).hexdigest(); hb = hashlib.sha256(b.read_bytes()).hexdigest()
        out["zips"][d] = ha == hb
        out["identical_zip_bytes"] += ha == hb
        za, zb = zipfile.ZipFile(a), zipfile.ZipFile(b)
        ca = {i.filename: i.CRC for i in za.infolist()}; cb = {i.filename: i.CRC for i in zb.infolist()}
        for nme in ca:
            out["members_compared"] += 1
            if cb.get(nme) == ca[nme]:
                out["identical_member_crc"] += 1
            else:
                out["differences"].append({"zip": d, "member": nme, "issue": "crc differs or member missing in second download"})
    return out


# (series, label, geo, _, BEA table, BEA line, multiplier to dollars/persons, tolerance in staged units, is_bea_republication)
# FRED state GDP series are in millions of dollars with one decimal (rounded to $100,000), so their tolerance is $50,000; NEPOP is the Census Bureau's
# resident population (not a BEA series) and is reported but excluded from the agreement rate.
FRED_SERIES = [("NEPCPI", "state", "31000", 1, "CAINC1", 3, 1.0), ("NEPOP", "state", "31000", 1, "CAINC1", 2, 1000.0),
               ("NENGSP", "state", "31000", 1, "CAGDP2", 1, 1e6), ("NERGSP", "state", "31000", 1, "CAGDP9", 1, 1e6),
               ("PCPI31055", "Douglas", "31055", 1, "CAINC1", 3, 1.0), ("PCPI31109", "Lancaster", "31109", 1, "CAINC1", 3, 1.0),
               ("PCPI31005", "Arthur", "31005", 1, "CAINC1", 3, 1.0), ("PCPI31001", "Adams", "31001", 1, "CAINC1", 3, 1.0),
               ("PCPI31153", "Sarpy", "31153", 1, "CAINC1", 3, 1.0), ("PCPI31079", "Hall", "31079", 1, "CAINC1", 3, 1.0)]


def fred_check():
    d = CACHE / "fred"
    d.mkdir(parents=True, exist_ok=True)
    summary, bad = {"series": {}, "note": "FRED republishes BEA releases (fredgraph.csv, no key). robots.txt on fred.stlouisfed.org could not be read (connection reset), so only the documented graph-download URL was used: one request per series, 1.2 s apart."}, []
    c1, _, _ = load("CAINC1"); cg2, _, _ = load("CAGDP2"); cg9, _, _ = load("CAGDP9")
    tabs = {"CAINC1": c1, "CAGDP2": cg2, "CAGDP9": cg9}
    tot = good = 0
    for sid, name, geo, line, tab, bl, mult in FRED_SERIES:
        f = d / f"{sid}.csv"
        if not f.exists():
            import subprocess
            ok_ = False
            for attempt in range(2):
                cp_ = subprocess.run(["curl", "-sS", "--max-time", "45", "-A", "NebraskaEquityAtlas-research/1.0", "-o", str(f), "-w", "%{http_code}",
                                      f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}"], capture_output=True, text=True)
                code = cp_.stdout.strip()
                if code == "200" and f.exists() and f.stat().st_size > 50 and f.read_text(encoding="utf-8", errors="ignore").startswith(("observation_date", "DATE")):
                    ok_ = True
                    break
                if f.exists():
                    f.unlink()
                time.sleep(3)
            time.sleep(1.5)
            if not ok_:
                summary["series"][sid] = {"status": f"not retrieved (HTTP {code or 'none'}; {cp_.stderr.strip()[:80]})"}
                continue
        df = pd.read_csv(f)
        df.columns = ["date", "value"]
        n = g_ = 0
        mism = []
        for date, val in zip(df["date"], df["value"]):
            y = int(str(date)[:4])
            if y < 2010 or pd.isna(val):
                continue
            raw = tabs[tab].get((geo, bl), {}).get(str(y))
            if raw is None:
                continue
            b = num(raw)
            fa = FACT[load(tab)[1][(geo, bl)][1]]
            if b is None:
                continue
            n += 1
            e = b * fa
            fv = float(val) * mult
            tol = 50001.0 if sid in ("NENGSP", "NERGSP") else (0.5 + 1e-6 if tab == "CAINC1" and bl == 3 else 500.0)
            if abs(e - fv) <= tol:
                g_ += 1
            else:
                mism.append({"series": sid, "year": y, "fred": fv, "bea_file": e})
        summary["series"][sid] = {"cells": n, "agree": g_, "last_fred_year": int(str(df['date'].iloc[-1])[:4]) if len(df) else None}
        if sid == "NEPOP":
            summary["series"][sid]["note"] = "FRED NEPOP is the Census Bureau resident-population series (not a BEA republication); differs from BEA's mid-year population by 0.03% to 0.4% in 13 of 16 years; excluded from the BEA agreement rate"
            bad += [dict(m, excluded_from_rate=True) for m in mism]
            continue
        tot += n; good += g_
        bad += mism
    summary["cells"] = tot; summary["agree"] = good; summary["rate"] = good / tot if tot else None
    return {"summary": summary, "bad": bad}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-fred", action="store_true")
    ap.add_argument("--only-fred", action="store_true", help="recompute only the FRED section of an existing verification file")
    a = ap.parse_args()
    if a.only_fred:
        out = NOTES / "econ-dev-bea-verification.json"
        res = json.loads(out.read_text(encoding="utf-8"))
        fr = fred_check()
        res["checks"]["fred_republication"] = fr["summary"]
        res["disagreements"]["fred"] = fr["bad"]
        out.write_text(json.dumps(res, indent=1, default=str), encoding="utf-8")
        print(json.dumps(fr["summary"], indent=1)[:3000])
    else:
        run(a)
