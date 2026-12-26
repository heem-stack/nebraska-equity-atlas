"""Stream the SBA open-data CSVs (data.sba.gov, static files, public domain, no key, no registration) and keep ONLY Nebraska rows.

Source pages (terms: U.S. Government Works, dataset pages list the files; robots.txt on data.sba.gov allows /dataset and /sites/default/files):
  7(a)/504 FOIA   https://data.sba.gov/dataset/7a-504-foia   (loan level; borrower city/state/ZIP, project county; NO borrower race)
  PPP FOIA        https://data.sba.gov/dataset/ppp-foia     (loan level; Race, Ethnicity, Gender, Veteran; as of 2024-09-30)
Nothing is stored except the Nebraska rows, and from those the direct identifiers (borrower name and street address) are dropped at read time.
National per-state totals are accumulated on the fly (counts and dollars per state and year) for the cross-checks.
One sequential connection, 1 file at a time, identity encoding, retried; resumable (a finished file is skipped).
Run:  python -I scripts/data-pull/econ_dev/credit/01_stream_sba.py [--only name_substring]
"""
import csv, io, json, sys, time, urllib.request, hashlib, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / "scripts" / "data-pull" / ".cache" / "econ_dev" / "credit" / "sba_ne"
OUT.mkdir(parents=True, exist_ok=True)
UA = "NebraskaEquityAtlas-research (public open-data pull; contact via repo owner)"
B = "https://data.sba.gov/sites/default/files/"
PPP = B + "distribution/SBA-OCA-2022-07-001/"
FILES = [
    ("foia504_fy2010_present", B + "uploaded_resources/FOIA_504_FY2010_Present_asof_260930.csv", "foia"),
    ("foia7a_fy2010_2019", B + "uploaded_resources/FOIA_7a_FY2010_FY2019_asof_260930.csv", "foia"),
    ("foia7a_fy2020_present", B + "uploaded_resources/FOIA_7a_FY2020_Present_asof_260930.csv", "foia"),
    ("ppp_150k_plus", PPP + "public_150k_plus_240930.csv", "ppp"),
] + [(f"ppp_up_to_150k_{i}", PPP + f"public_up_to_150k_{i}_240930.csv", "ppp") for i in range(1, 13)]

KEEP_FOIA = ["AsOfDate", "Program", "LocationID", "BorrCity", "BorrState", "BorrZip", "GrossApproval", "SBAGuaranteedApproval", "ThirdPartyDollars",
             "ApprovalDate", "ApprovalFY", "ProcessingMethod", "TermInMonths", "NaicsCode", "ProjectCounty", "ProjectState", "BusinessType",
             "BusinessAge", "LoanStatus", "JobsSupported", "FranchiseCode", "GrossChargeOffAmount"]
KEEP_PPP = ["LoanNumber", "DateApproved", "ProcessingMethod", "BorrowerCity", "BorrowerState", "BorrowerZip", "LoanStatus", "InitialApprovalAmount",
            "CurrentApprovalAmount", "ForgivenessAmount", "ProjectCity", "ProjectCountyName", "ProjectState", "ProjectZip", "JobsReported", "NAICSCode",
            "Race", "Ethnicity", "Gender", "Veteran", "BusinessType", "RuralUrbanIndicator", "LMIIndicator", "HubzoneIndicator", "NonProfit",
            "BusinessAgeDescription", "BorrowerName"]   # BorrowerName kept ONLY to count 'Exemption 6' withheld rows, blanked below


def fnum(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def process(name, url, kind):
    final = OUT / f"{name}.ne.json"
    if final.exists():
        print("skip (done):", name); return
    keep = KEEP_PPP if kind == "ppp" else KEEP_FOIA
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
            t0 = time.time(); nrows = 0; ne = []; states = {}; blank = {"n": 0, "usd": 0.0}; exemption6 = 0
            with urllib.request.urlopen(req, timeout=120) as resp:
                size = int(resp.headers.get("Content-Length", 0))
                text = io.TextIOWrapper(resp, encoding="utf-8", errors="replace", newline="")
                rd = csv.reader(text)
                hdr = next(rd)
                ix = {h: i for i, h in enumerate(hdr)}
                OPTIONAL = {"SBAGuaranteedApproval", "ThirdPartyDollars", "FranchiseCode", "GrossChargeOffAmount", "BusinessAge", "TermInMonths"}   # 504 has no guarantee column, 7(a) no ThirdPartyDollars
                missing = [c for c in keep if c not in ix and c not in OPTIONAL]
                if missing: raise SystemExit(f"header changed in {name}: missing {missing}")
                if kind == "ppp":
                    sti, pst, amt, dt = ix["BorrowerState"], ix["ProjectState"], ix["InitialApprovalAmount"], ix["DateApproved"]
                else:
                    sti, pst, amt, dt = ix["BorrState"], ix["ProjectState"], ix["GrossApproval"], ix["ApprovalFY"]
                for row in rd:
                    if len(row) != len(hdr):
                        states.setdefault("_malformed", {"n": 0})["n"] += 1; continue
                    nrows += 1
                    st = row[sti].strip().upper(); ps = row[pst].strip().upper()
                    yr = row[dt][-4:] if kind == "ppp" else row[dt]
                    a = fnum(row[amt])
                    k = (st or "(blank)") + "|" + yr
                    s = states.setdefault(k, {"n": 0, "usd": 0.0}); s["n"] += 1; s["usd"] += a
                    if not st:
                        blank["n"] += 1; blank["usd"] += a
                        if kind == "ppp" and row[ix["BorrowerName"]].strip().lower().startswith("exemption"): exemption6 += 1
                    if st == "NE" or ps == "NE":
                        d = {c: (row[ix[c]] if c in ix else "") for c in keep}
                        d.pop("BorrowerName", None)
                        ne.append(d)
            res = {"file": name, "url": url, "kind": kind, "content_length": size, "rows_total": nrows, "ne_rows": len(ne), "blank_state": blank,
                   "exemption6_rows": exemption6, "state_year_totals": states, "pulled_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                   "seconds": round(time.time() - t0), "ne": ne}
            tmp = final.with_suffix(".tmp"); tmp.write_text(json.dumps(res), encoding="utf-8"); tmp.replace(final)
            print(f"{name}: {nrows} rows, NE {len(ne)}, blank-state {blank['n']}, {res['seconds']}s", flush=True)
            return
        except SystemExit: raise
        except Exception as e:
            print(f"{name}: attempt {attempt+1} failed: {type(e).__name__} {str(e)[:100]}", flush=True); time.sleep(5 * (attempt + 1))
    print(f"{name}: FAILED", flush=True)


if __name__ == "__main__":
    only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
    for n, u, k in FILES:
        if only and only not in n: continue
        process(n, u, k)
