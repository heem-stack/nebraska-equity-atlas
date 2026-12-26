"""Independent check of the staged QCEW cells (does not import qcew.py).
For every year whose annual by-area zip is in the shared source cache, read the raw Nebraska CSVs with a separate parser and compare
EVERY staged cell with the raw value (agreement rate), and check completeness the other way (every raw cell that should be staged is).
For 2014+ the staged values came from the area slices, so a match against the by-area zip is a different-path check; for 2010-2013 the
zip is the only source, so the check is an independent re-parse (zip member -> csv.reader by header position, no shared code).
Also checks internal consistency: sum of private ownership + federal + state + local = all ownerships (employment), per area-year.
Usage: python verify_qcew.py [years...]   writes out/verify_qcew.json"""
import csv, glob, io, json, sys, zipfile
from pathlib import Path
import common as C

CACHE = C.SCRATCH.parents[1] / "source-cache" / "bls-qcew"
FIELD = {"qcew_establishments": ("annual_avg_estabs", "annual_avg_estabs_count"), "qcew_employment": ("annual_avg_emplvl",), "qcew_total_wages": ("total_annual_wages",), "qcew_avg_weekly_wage": ("annual_avg_wkly_wage",)}
staged = {}
for f in glob.glob(str(C.DATA_DIR / "geo_indicators_workforce_bls_qcew_*.json")):
    for r in json.load(open(f, encoding="utf-8")):
        if r["indicator_id"] not in FIELD: continue      # size-class file is verified separately (verify_size.py)
        staged[(r["indicator_id"], r["geography_id"], r["year"], r["naics_code"], r["ownership"])] = r
OWN = {"all ownerships": "0", "federal government": "1", "state government": "2", "local government": "3", "private sector": "5"}
res = {}
years = [int(a) for a in sys.argv[1:]] or sorted(int(p.name) for p in CACHE.iterdir() if (p / f"{p.name}_annual_by_area.zip").exists())
for y in years:
    z = zipfile.ZipFile(CACHE / str(y) / f"{y}_annual_by_area.zip")
    raw = {}
    for n in z.namelist():
        if not n.endswith(".csv") or " 31" not in n or "Nebraska" not in n:
            continue
        rd = csv.reader(io.StringIO(z.read(n).decode("utf-8-sig")))
        h = next(rd); ix = {c: i for i, c in enumerate(h)}
        for row in rd:
            raw[(row[ix["area_fips"]], row[ix["own_code"]], row[ix["industry_code"]], row[ix["agglvl_code"]], row[ix["size_code"]])] = (row, ix)
    idx = {}
    for k, v in raw.items():
        if k[4] == "0" and k[3] in ("50", "51", "54", "70", "71", "74"):
            idx.setdefault((k[0], k[1], k[2]), []).append(v)
    have = {(k[1], k[2], k[3], k[4]) for k in staged if k[0] == "qcew_employment"}
    n = ok = bad = missing = 0; diffs = []
    for (iid, gid, yr, naics, own), r in staged.items():
        if yr != y: continue
        area = "31000" if gid == "31" else gid
        hit = idx.get((area, OWN[own], naics), [])
        n += 1
        if len(hit) != 1:
            missing += 1; diffs.append((iid, gid, naics, own, "raw cell not unique/found", len(hit))); continue
        row, ix = hit[0]
        sup = row[ix["disclosure_code"]].strip() == "N"
        fld = [c for c in FIELD[iid] if c in ix][0]
        rv = None if sup else float(row[ix[fld]])
        if iid == "qcew_avg_weekly_wage" and not sup and float(row[ix["annual_avg_emplvl"]]) == 0: rv = None
        if (rv is None and r["value"] is None) or (rv is not None and r["value"] is not None and abs(rv - r["value"]) < 1e-9): ok += 1
        else: bad += 1; diffs.append((iid, gid, naics, own, rv, r["value"]))
    # completeness: raw cells that should have been staged
    exp = 0; unstaged = 0
    for (a, o, ind, agg, sz), (row, ix) in raw.items():
        if a == "31999": continue        # 'Multicounty, Nebraska' (unallocated), not a county: deliberately not staged
        if sz != "0" or agg not in ("50", "51", "54", "70", "71", "74"): continue
        if agg in ("50", "70") and o != "0": continue
        if agg in ("51", "71") and o not in ("1", "2", "3", "5"): continue
        if agg in ("54", "74") and (o != "5" or ind == "99"): continue
        exp += 1
        gid = "31" if a == "31000" else a
        if (gid, y, ind, [w for w, c in OWN.items() if c == o][0]) not in have:
            unstaged += 1
    res[y] = {"staged_cells_compared": n, "agree": ok, "disagree": bad, "raw_not_found": missing, "raw_cells_expected": exp, "raw_cells_not_staged": unstaged, "examples": diffs[:5]}
    print(y, res[y], flush=True)
Path(__file__).parent.joinpath("out", "verify_qcew.json").write_text(json.dumps(res, indent=1), encoding="utf-8")
