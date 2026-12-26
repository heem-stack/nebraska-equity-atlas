"""Pull the BEA Regional tables that the bulk-zip staging also covers, through the BEA API (topic-econ-dev, API-only scope).

Network only; every response is cached by api_lib (no key in any cache file name or body).  Resumable: cached calls are not repeated.
Limits kept: one shared limiter at 0.75 s per request (80/min; BEA allows 100/min), 4 worker threads, responses well under 100 MB/min.
Run (plain python, from this folder):  python -u api_pull.py            -> pulls everything, prints one progress line per 25 calls
                                       python -u api_pull.py --only CAINC1   (a single table, for a test)
"""
import argparse, concurrent.futures as cf, sys, time
import api_lib

YEARS = ",".join(str(y) for y in range(2010, 2026))
COUNTY_TABLES = ["CAINC1", "CAINC4", "CAINC5N", "CAINC6N", "CAINC30", "CAINC91", "CAGDP2", "CAGDP8", "CAGDP9", "CAGDP11"]
STATE_TABLES = ["SAINC1", "SAINC4", "SAINC11", "SAINC12", "SAINC30", "SAINC35", "SAINC50", "SAGDP1", "SAGDP2", "SAGDP3", "SAGDP4", "SAGDP5",
                "SAGDP6", "SAGDP7", "SAGDP9", "SAPCE1", "SAPCE2", "SARPI", "SARPP", "SAIRPD"]
QUARTERLY_TABLES = ["SQGDP1", "SQINC1"]
MSA_LINES = {"MARPP": [1, 2, 3, 4, 5], "MAIRPD": [1]}


def county_fips():
    r = api_lib.call({"method": "GETPARAMETERVALUESFILTERED", "DataSetName": "Regional", "TargetParameter": "GeoFips", "TableName": "CAINC1"})
    return sorted(x["Key"] for x in r["BEAAPI"]["Results"]["ParamValue"] if x["Key"].startswith("31") and x["Key"] != "31000")


def jobs(only=None):
    out = []
    cf_ = county_fips()
    for t in COUNTY_TABLES:
        for g in ["31000"] + cf_:
            out.append({"method": "GetData", "DataSetName": "Regional", "TableName": t, "LineCode": "ALL", "GeoFips": g, "Year": YEARS})
    for t in STATE_TABLES:
        out.append({"method": "GetData", "DataSetName": "Regional", "TableName": t, "LineCode": "ALL", "GeoFips": "31000", "Year": YEARS})
    for t in QUARTERLY_TABLES:
        out.append({"method": "GetData", "DataSetName": "Regional", "TableName": t, "LineCode": "ALL", "GeoFips": "31000", "Year": "ALL"})
    for t, lines in MSA_LINES.items():
        for ln in lines:
            out.append({"method": "GetData", "DataSetName": "Regional", "TableName": t, "LineCode": str(ln), "GeoFips": "MSA", "Year": YEARS})
    if only:
        out = [j for j in out if j["TableName"] == only]
    return out


def run(j):
    try:
        api_lib.call(j)
        return None
    except api_lib.BeaError as e:
        return (j["TableName"], j["GeoFips"], j["LineCode"], str(e)[:120])


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--only"); a = ap.parse_args()
    J = jobs(a.only)
    print("calls planned:", len(J), flush=True)
    errs = []; done = 0; t0 = time.time()
    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        for r in ex.map(run, J):
            done += 1
            if r: errs.append(r)
            if done % 25 == 0:
                print(f"{done}/{len(J)} errors={len(errs)} elapsed={int(time.time()-t0)}s", flush=True)
    print("DONE", done, "errors", len(errs), flush=True)
    for e in errs[:40]: print("ERR", e, flush=True)


if __name__ == "__main__":
    main()
