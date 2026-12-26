"""QCEW (Quarterly Census of Employment and Wages) annual averages for Nebraska state + 93 counties, 2010-latest.
Source: BLS QCEW open data. 2014+ : area slices https://data.bls.gov/cew/data/api/<year>/a/area/<fips>.csv (no key).
        2010-2013: the slices do not exist (404), so the annual by-area files https://data.bls.gov/cew/data/files/<year>/csv/<year>_annual_by_area.zip
        (documented 'QCEW Data Files'; downloaded once to the scratch dir, only the 94 Nebraska members are read).
Kept cells (lean): all industries x all ownerships (agglvl 50/70); all industries by ownership federal/state/local/private (51/71);
NAICS sector x private ownership (54/74) for establishments, employment and average weekly wage; total wages also for the
first two groups. Cells BLS withholds (disclosure code N) are rows with value null and reason (never 0).
Usage: python qcew.py [--years 2010-2025] [--zipdir DIR]"""
import argparse, csv, io, json, re, sys, zipfile
from pathlib import Path
import common as C

SRC = "BLS QCEW"
IND = {  # indicator id -> (label, unit, field)
    "qcew_establishments": ("Establishments covered by unemployment insurance (QCEW, annual average)", "count", "annual_avg_estabs"),
    "qcew_employment": ("Employment in jobs covered by unemployment insurance (QCEW, annual average)", "count", "annual_avg_emplvl"),
    "qcew_total_wages": ("Total annual wages in covered employment (QCEW)", "usd", "total_annual_wages"),
    "qcew_avg_weekly_wage": ("Average weekly wage in covered employment (QCEW)", "usd", "annual_avg_wkly_wage"),
}
OWN = {"0": "all ownerships", "1": "federal government", "2": "state government", "3": "local government", "5": "private sector"}
KEEP_AGG = {"50": "total", "70": "total", "51": "own", "71": "own", "54": "sector", "74": "sector"}


def titles():
    rows = C.cached_csv("https://data.bls.gov/cew/doc/titles/industry/industry_titles.csv", "industry_titles.csv")
    return {r["industry_code"]: re.sub(r"^(NAICS )?[\d-]+ ", "", r["industry_title"]) for r in rows}


def measure_label(kind, own, ind, ttl):
    if kind == "total":
        return "All industries, all ownerships"
    if kind == "own":
        return "All industries, " + OWN[own]
    return "Private sector: " + ttl.get(ind, ind)


def convert(src_rows, area, aname, year, ttl):
    out = []
    level = "state" if area == "31000" else "county"
    gid = "31" if level == "state" else area
    gname = "Nebraska" if level == "state" else aname
    for r in src_rows:
        kind = KEEP_AGG.get(r["agglvl_code"])
        if not kind or r["size_code"] != "0":
            continue
        own = r["own_code"]
        if kind == "total" and own != "0": continue
        if kind == "own" and own not in ("1", "2", "3", "5"): continue
        if kind == "sector" and own != "5": continue
        if kind == "sector" and (r["industry_code"] not in ttl or r["industry_code"] == "99"): continue   # 99 = unclassified (no meaningful reader label)
        meas = measure_label(kind, own, r["industry_code"], ttl)
        sup = r["disclosure_code"].strip() == "N"
        for iid, (lab, unit, fld) in IND.items():
            if kind == "sector" and iid == "qcew_total_wages":
                continue
            v, why = None, "source_disclosure_suppressed"
            if not sup:
                x = r[fld].strip()
                v = int(float(x)) if x != "" else None
                why = "not_reported"
                if iid == "qcew_avg_weekly_wage" and r["annual_avg_emplvl"].strip() in ("0", ""):
                    v, why = None, "zero_employment_wage_undefined"
            out.append(C.row(iid, lab, gid, gname, level, year, v, unit, f"BLS-QCEW-{year}", "QCEW-annual-averages", measure=meas,
                             reason=why,
                             naics_code=r["industry_code"], ownership=OWN[own] if own in OWN else own))
    return out


def run(y0, y1, zipdir):
    ttl = titles()
    names = C.county_names()
    areas = ["31000"] + sorted(names)
    rows, status = [], {}
    for y in range(y0, y1 + 1):
        got = 0
        for a in areas:
            if y >= 2014:
                src = slice_rows(y, a)
            else:
                src = zip_rows(zipdir, y, a, names)
            if src is None:
                status.setdefault(y, []).append(a); continue
            rows += convert(src, a, "Nebraska" if a == "31000" else names[a], y, ttl); got += 1
        print(y, "areas", got, "missing", len(status.get(y, [])), "rows so far", len(rows), flush=True)
    return rows, status


_ZIPS = {}
def zip_rows(zipdir, y, a, names):
    z = _ZIPS.get(y) or _ZIPS.setdefault(y, zipfile.ZipFile(Path(zipdir) / str(y) / f"{y}_annual_by_area.zip"))   # shared source cache
    mem = f"{y}.annual.by_area/{y}.annual {a} " + ("Nebraska -- Statewide" if a == "31000" else names[a]) + ".csv"
    try:
        b = z.read(mem)
    except KeyError:
        return None
    return slim(list(csv.DictReader(io.StringIO(b.decode("utf-8-sig")))))



SLIM_COLS = ["area_fips", "own_code", "industry_code", "agglvl_code", "size_code", "year", "disclosure_code", "annual_avg_estabs",
             "annual_avg_emplvl", "total_annual_wages", "annual_avg_wkly_wage"]


def slim(rows):
    keep = []
    for r in rows:
        k = KEEP_AGG.get(r["agglvl_code"])
        if k and r["size_code"] == "0" and (k != "sector" or r["own_code"] == "5"):
            d = {c: r.get(c, "") for c in SLIM_COLS}
            if "annual_avg_estabs" not in r:      # 2010-2013 by-area files name the column annual_avg_estabs_count
                d["annual_avg_estabs"] = r["annual_avg_estabs_count"]
            keep.append(d)
    return keep


def slice_rows(y, a):
    """2014+ area slice, cached as a slim JSON (only the columns/aggregation levels this module uses; raw files are 430 KB each)."""
    cf = C.CACHE / f"qcew_slim_{y}_{a}.json"
    if cf.exists():
        try:
            return json.loads(cf.read_text(encoding="utf-8")) or None
        except ValueError:      # truncated by an interrupted run: refetch
            pass
    st, b = C.get_bytes(f"https://data.bls.gov/cew/data/api/{y}/a/area/{a}.csv", "data.bls.gov", 0.5)
    C._log("csv", f"qcew {y} {a}", st, False, {"bytes": len(b)})
    if st == 404:
        cf.write_text("[]", encoding="utf-8"); return None
    if st != 200:
        raise RuntimeError(f"HTTP {st} qcew {y} {a}")
    k = slim(list(csv.DictReader(io.StringIO(b.decode("utf-8-sig")))))
    tmp = cf.with_name(cf.name + ".tmp"); tmp.write_text(json.dumps(k), encoding="utf-8"); tmp.replace(cf)
    return k

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2010-2025"); ap.add_argument("--zipdir", default=str(C.SCRATCH.parents[1] / "source-cache" / "bls-qcew"))
    a = ap.parse_args(); y0, _, y1 = a.years.partition("-")
    rows, status = run(int(y0), int(y1), a.zipdir)
    (C.CACHE / "qcew_status.json").write_text(json.dumps(status), encoding="utf-8")
    # split by year groups to stay under 25 MB per file
    groups = [(2010, 2013), (2014, 2017), (2018, 2021), (2022, 2026)]
    for g0, g1 in groups:
        part = [r for r in rows if g0 <= r["year"] <= g1]
        if part:
            fn = f"geo_indicators_workforce_bls_qcew_{g0}_{min(g1, max(r['year'] for r in part))}.json"
            C.write_json(C.DATA_DIR / fn, part); print("wrote", fn, len(part))
