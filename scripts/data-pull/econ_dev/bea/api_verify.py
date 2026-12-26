"""Cell-by-cell comparison of the staged BEA files (built from the bulk zips) against the BEA API (topic-econ-dev, API-only scope).

Reads: public/data/geo_indicators_econdev_bea_*.json (all 60 files incl. *_suppressed) and the cached API responses written by api_pull.py.
No network, no key.  Plain python (my own script, not downloaded data).  Writes fix-reports/econ-dev-bea-api-verification.json.

Cell identity: (table, line, geography id, period).  The staged `table` field is "TABLE:line"; derived rows ("derived ...") are not source cells and are skipped.
Value rule: API DataValue x 10**UNIT_MULT is compared with the staged value (staged values are already scaled to dollars).  Equal when
abs diff <= 1e-6 or relative diff <= 1e-9.  Footnote codes: API "(D)"/"(NA)"/"(NM)"/"(L)"/"(T)" must match the staged source_flag with value null.
"""
import collections, glob, json, os, re, sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
PUB = ROOT / "public" / "data"
API = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "bea" / "api"
OUT = Path(os.environ.get("BEA_VERIFY_OUT", "")) if os.environ.get("BEA_VERIFY_OUT") else None


def staged():
    S = {}
    meta = collections.defaultdict(lambda: collections.Counter())
    for f in sorted(glob.glob(str(PUB / "geo_indicators_econdev_bea_*.json"))):
        for r in json.load(open(f, encoding="utf-8")):
            t = r.get("table") or ""
            if t.startswith("derived") or ":" not in t:
                continue
            tb, ln = t.split(":", 1)
            gid = r["geography_id"]
            gid = "31000" if gid == "31" else gid
            per = str(r["year"]) if r.get("period") in (None, "annual") else r["period"]
            key = (tb, ln, gid, per)
            if key in S:
                meta[tb]["staged_duplicate_key"] += 1
            S[key] = (r.get("value"), bool(r.get("suppressed")), r.get("source_flag"), r.get("vintage"))
            meta[tb]["staged_cells"] += 1
    return S, meta


def api():
    A = {}
    prod = {}
    for f in API.glob("GetData_Regional_*.json") if API.exists() else []:
        pass
    for f in API.glob("*.json"):
        if not f.name.startswith("GetData_Regional_"):
            continue
        d = json.loads(f.read_text(encoding="utf-8"))
        res = d["BEAAPI"]["Results"]
        data = res.get("Data") or []
        if isinstance(res, dict) and res.get("UTCProductionTime"):
            prod[res.get("PublicTable", "")[:8].split(" ")[0]] = res["UTCProductionTime"]
        for x in data:
            tb, _, ln = x["Code"].partition("-")
            gid = x["GeoFips"]
            A[(tb, ln, gid, x["TimePeriod"])] = (x["DataValue"], x.get("UNIT_MULT"), x.get("CL_UNIT"))
    return A, prod


def num(s):
    s = str(s).replace(",", "").strip()
    return Decimal(s)


def main():
    S, meta = staged()
    A, prod = api()
    tables = sorted({k[0] for k in S})
    rep = {}
    mism_examples = collections.defaultdict(list)
    for tb in tables:
        c = collections.Counter()
        api_has = any(k[0] == tb for k in A)
        if not api_has:
            rep[tb] = {"status": "not_in_api_pull", "staged_cells": meta[tb]["staged_cells"]}
            continue
        for key, (v, sup, flag, vint) in S.items():
            if key[0] != tb:
                continue
            a = A.get(key)
            if a is None:
                c["staged_cell_missing_from_api"] += 1
                c["missing_staged_null" if v is None else "missing_staged_value"] += 1
                continue
            dv, mult, unit = a
            if re.match(r"^\(.*\)$", str(dv).strip()):
                if v is None and sup and flag == str(dv).strip():
                    c["match_suppressed_same_flag"] += 1
                elif v is None and sup:
                    c["match_suppressed_flag_text_differs"] += 1
                    if len(mism_examples[tb]) < 5: mism_examples[tb].append(("flag", str(dv), flag))
                else:
                    c["api_flag_staged_value"] += 1
                    if len(mism_examples[tb]) < 5: mism_examples[tb].append(("api_flag_staged_value", str(dv), v))
                continue
            try:
                av = num(dv) * (Decimal(10) ** int(mult or 0))
            except (InvalidOperation, ValueError):
                c["api_unparseable"] += 1
                continue
            if v is None:
                if av == 0 and sup:
                    c["api_zero_where_staged_withheld__" + str(flag)] += 1
                    continue
                c["api_value_staged_null"] += 1
                if len(mism_examples[tb]) < 5: mism_examples[tb].append(("staged_null", str(av), flag))
                continue
            sv = Decimal(repr(float(v)))
            diff = abs(sv - av)
            rel = diff / abs(av) if av != 0 else (Decimal(0) if diff == 0 else Decimal(1))
            if diff <= Decimal("0.000001") or rel <= Decimal("1e-9"):
                c["match_value"] += 1
            else:
                c["value_mismatch"] += 1
                if len(mism_examples[tb]) < 5: mism_examples[tb].append(("value", str(av), str(sv), key[1], key[3]))
        # API cells for staged lines that the staging lacks (only counted for lines the staging holds at all)
        staged_lines = {k[1] for k in S if k[0] == tb}
        staged_geos = {k[2] for k in S if k[0] == tb}
        extra = 0; extra_unstaged_line = 0
        for k in A:
            if k[0] != tb or k in S:
                continue
            if k[1] in staged_lines and k[2] in staged_geos and int(k[3][:4]) >= 2010:
                extra += 1
            elif int(k[3][:4]) >= 2010:
                extra_unstaged_line += 1
        c["api_cells_staged_line_missing_in_staging"] = extra
        c["api_cells_for_lines_not_staged_by_design"] = extra_unstaged_line
        tot = meta[tb]["staged_cells"]
        c["staged_cells"] = tot
        rep[tb] = dict(c)
    out = {"tables": rep, "examples": {k: v for k, v in mism_examples.items()}, "api_production_times": prod}
    tot = collections.Counter()
    for t, v in rep.items():
        for k, n in v.items():
            if isinstance(n, int): tot[k] += n
    out["totals"] = dict(tot)
    p = HERE.parents[3] / "scripts" / "data-pull" / ".cache" / "econ_dev" / "bea" / "api_verification.json"
    p.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(json.dumps(out["totals"], indent=1))
    for t, v in rep.items():
        print(t, v)
    for t, ex in mism_examples.items():
        print("EX", t, ex[:3])


if __name__ == "__main__":
    main()
