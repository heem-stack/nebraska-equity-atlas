"""BLS Local Area Unemployment Statistics (LAUS), annual averages, state + 93 counties, ALL RACES (LAUS publishes no race detail).
Keyless BLS Public Data API v1 (25 series/query, 10 years/query, 25 queries/day): responses are cached so reruns cost 0 queries.
Indicators: bls_laus_unemployment_rate (percent, measure 003), bls_laus_labor_force (count, measure 006). Annual value = mean of the 12 monthly labor-force levels; rate = labor-force-weighted mean of the 12 monthly rates (keyless v1 has no M13 annual averages).
Usage: python bls_laus.py [--years 2015-2025]"""
import argparse, json, hashlib, time, urllib.request
import acs_race_core as C
import _lib as L

URL = "https://api.bls.gov/publicAPI/v1/timeseries/data/"
MEAS = {"003": ("bls_laus_unemployment_rate", "percent"), "006": ("bls_laus_labor_force", "count")}


def post(series, y0, y1):
    body = {"seriesid": series, "startyear": str(y0), "endyear": str(y1)}
    h = hashlib.sha1(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16]
    cf = L.CACHE / f"bls_{h}.json"
    if cf.exists():
        d = json.loads(cf.read_text(encoding="utf-8")); L._log(URL, body, 200, len(d["Results"]["series"]), True, cf.name); return d
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), headers={"Content-type": "application/json"})
    d = json.loads(urllib.request.urlopen(req, timeout=90).read().decode())
    L._log(URL, {"series": len(series), "y0": y0, "y1": y1}, d.get("status"), len(d.get("Results", {}).get("series", [])), False, cf.name)
    if d.get("status") != "REQUEST_SUCCEEDED":
        raise RuntimeError("BLS: " + "; ".join(d.get("message", [])))
    cf.write_text(json.dumps(d), encoding="utf-8"); time.sleep(1)
    return d


def run(y0, y1):
    names = {"31" + r["county"]: r["NAME"] for r in L.acs5(2023, ["NAME"], "county:*", "state:31", cache_name="names")}
    sid = {}
    for m in MEAS:
        sid[f"LASST31{'0' * 10}{m}"] = ("31", "Nebraska", "state", m)
        for fips, nm in names.items():
            sid[f"LAUCN{fips}{'0' * 7}{m}"] = (fips, nm, "county", m)
    ids = list(sid)
    monthly = {}   # (gid, nm, gt, year) -> {measure: {month: value}}
    wins = [(a, min(a + 9, y1)) for a in range(y0, y1 + 1, 10)]
    for a, b in wins:
        for i in range(0, len(ids), 25):
            d = post(ids[i:i + 25], a, b)
            for s in d["Results"]["series"]:
                gid, nm, gt, m = sid[s["seriesID"]]
                for p in s["data"]:
                    if not p["period"].startswith("M") or p["period"] == "M13": continue
                    v = L.num(p["value"].replace(",", "")) if p["value"] not in ("-", "") else None
                    monthly.setdefault((gid, nm, gt, int(p["year"])), {}).setdefault(m, {})[p["period"]] = v
    rows = []
    # NOTE: BLS returns "-" (no value) for 2025-10, so the 2025 annual value cannot be computed; it is never imputed.
    for (gid, nm, gt, yr), mm in monthly.items():
        rate, lf = mm.get("003", {}), mm.get("006", {})
        full = len(rate) == 12 and len(lf) == 12 and all(v is not None for v in list(rate.values()) + list(lf.values()))
        r_ann = (100 * sum(rate[k] / 100 * lf[k] for k in rate) / sum(lf[k] for k in rate)) if full else None   # LF-weighted = sum(unemployed)/sum(LF)
        l_ann = (sum(lf.values()) / 12) if full else None
        for ind, unit, v in (("bls_laus_unemployment_rate", "percent", r_ann), ("bls_laus_labor_force", "count", l_ann)):
            rows.append({"indicator_id": ind, "domain": "economics", "geography_id": gid, "geography_name": nm, "geo_type": gt,
                         "race_group": "all", "value": None if v is None else (round(v, 1) if unit == "percent" else float(round(v))), "year": yr,
                         "source": f"BLS-LAUS-{yr}", "raceth_label": "All", "unit": unit, "suppressed": v is None,
                         "suppression_reason": None if v is not None else "source_month_missing", "table": "LAUS-monthly-to-annual"})
    return [r for r in rows if r["value"] is not None or r["year"] < y1 + 1]


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--years", default="2015-2025"); a = ap.parse_args()
    y0, _, y1 = a.years.partition("-")
    rows = run(int(y0), int(y1))
    yrs = sorted({r["year"] for r in rows})
    out = f"geo_indicators_economics_bls_laus_state_county_{yrs[0]}_{yrs[-1]}.json"
    C.write_output(L.DATA_DIR / out, rows, {"output_file": out, "source": "BLS LAUS public API v1 (api.bls.gov/publicAPI/v1)", "tables": "LAUS monthly series 003 (rate), 006 (labor force) aggregated to calendar year",
        "vintages": yrs, "geo_levels": ["state", "county"], "indicators": sorted({r["indicator_id"] for r in rows}), "scale": "percent 0-100; count",
        "script": "scripts/data-pull/economics/bls_laus.py", "note": "all races only; 2025 = latest annual average published"})
