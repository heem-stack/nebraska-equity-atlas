"""QCEW establishment size-class slice (first quarter of each year), Nebraska statewide only (BLS publishes no county rows in the size slices).
Source: https://data.bls.gov/cew/data/api/<year>/1/size/<size>.csv, size 1-9, 2014+ (earlier years return 404). Kept: all industries, private ownership (agglvl 61).
Indicators: qcew_establishments_by_size (count), qcew_employment_by_size (count; mean of the three monthly employment levels of Q1).
Usage: python qcew_size.py [--years 2014-2025]"""
import argparse, csv, io, json
import common as C

SIZE = {"1": "Fewer than 5 employees", "2": "5 to 9 employees", "3": "10 to 19 employees", "4": "20 to 49 employees", "5": "50 to 99 employees",
        "6": "100 to 249 employees", "7": "250 to 499 employees", "8": "500 to 999 employees", "9": "1,000 or more employees"}


def one(y, s):
    cf = C.CACHE / f"qcew_size_{y}_{s}.json"
    if cf.exists():
        return json.loads(cf.read_text(encoding="utf-8"))
    st, b = C.get_bytes(f"https://data.bls.gov/cew/data/api/{y}/1/size/{s}.csv", "data.bls.gov", 0.5)
    C._log("csv", f"qcew size {y} {s}", st, False, {"bytes": len(b)})
    if st == 404:
        out = None
    elif st != 200:
        raise RuntimeError(f"HTTP {st} size {y} {s}")
    else:
        keep = ("area_fips", "own_code", "industry_code", "agglvl_code", "size_code", "year", "qtr", "disclosure_code", "qtrly_estabs", "month1_emplvl", "month2_emplvl", "month3_emplvl")
        out = [{k: r[k] for k in keep} for r in csv.DictReader(io.StringIO(b.decode("utf-8-sig"))) if r["area_fips"] == "31000" and r["agglvl_code"] == "61" and r["own_code"] == "5" and r["industry_code"] == "10"]
    tmp = cf.with_name(cf.name + ".tmp"); tmp.write_text(json.dumps(out), encoding="utf-8"); tmp.replace(cf)
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2014-2025"); a = ap.parse_args()
    y0, _, y1 = a.years.partition("-"); rows = []
    for y in range(int(y0), int(y1) + 1):
        for s, lab in SIZE.items():
            d = one(y, s)
            if not d:
                continue
            r = d[0]; sup = r["disclosure_code"].strip() == "N"
            e = None if sup else int(r["qtrly_estabs"])
            m = None if sup else int(round(sum(int(r[f"month{i}_emplvl"]) for i in (1, 2, 3)) / 3))
            for iid, label, v in (("qcew_establishments_by_size", "Establishments by size class (QCEW, first quarter)", e), ("qcew_employment_by_size", "Employment by establishment size class (QCEW, first quarter)", m)):
                rows.append(C.row(iid, label, "31", "Nebraska", "state", y, v, "count", f"BLS-QCEW-{y}Q1", "QCEW-size-class", measure=lab, reason="source_disclosure_suppressed",
                                  naics_code="10", ownership="private sector"))
        print(y, len(rows), flush=True)
    fn = f"geo_indicators_workforce_bls_qcew_size_state_{rows[0]['year']}_{rows[-1]['year']}.json"
    C.write_json(C.DATA_DIR / fn, rows); print("wrote", fn, len(rows))
