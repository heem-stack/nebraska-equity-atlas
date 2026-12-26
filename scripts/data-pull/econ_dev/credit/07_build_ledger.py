"""Coverage ledger: fix-reports/coverage-ledger-econ-dev-credit.csv (measure x geography level x race group, first/last year, missing years, status, counts, source, note).
Loaded series are derived from the staged files; unavailable / restricted sources are listed explicitly with the reason."""
import csv, json, glob, sys, collections
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]; DATA = ROOT / "public" / "data"
REP = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports")
meta = json.loads((ROOT / "scripts/data-pull/manifests/econ_dev_credit_indicator_metadata.json").read_text(encoding="utf-8"))
cells = collections.defaultdict(lambda: {"years": set(), "n": 0, "sup": 0, "src": None})
for fn in glob.glob(str(DATA / "geo_indicators_econdev_credit_*.json")):
    for r in json.loads(Path(fn).read_text(encoding="utf-8")):
        c = cells[(r["indicator_id"], r["geo_type"], r["race_group"])]; c["years"].add(r["year"]); c["n"] += 1; c["sup"] += 1 if r["suppressed"] else 0; c["src"] = r["source"]
def expected(i):
    if i.startswith("ppp_"): return list(range(2020, 2022))
    if i.startswith("sba7a_") or i.startswith("sba504_"): return list(range(2010, 2027))
    if i.startswith("eidl_covid_"): return [2020]
    if i == "econdev_fed_rd_rhs_direct_payments_usd": return list(range(2010, 2027))
    if i.startswith("rural_usaspending_"): return [2026]
    return list(range(2010, 2027))
NOTE = {
 "ppp": "PPP FOIA loan file as of 2024-09-30; borrower Race optional (73% unanswered in Nebraska) so race rows are lower bounds; pooled ids (_2020_2021) are the only series below county; place/ZIP rows exist only where at least one loan; shares need base >= 100 loans, means need >= 5 loans (value null with reason otherwise).",
 "sba": "SBA 7(a)/504 FOIA file as of 2026-09-30; no borrower race published; county/state rows include explicit zeros; place/ZIP rows only where at least one loan was approved that fiscal year (no row = no loan recorded).",
 "eidl": "SBA COVID-19 EIDL loan actions approved 2020-04-02 to 2020-11-14 only (file delivered April 2021); later approvals not published by locality; no borrower race.",
 "fed": "USAspending.gov obligations (nominal dollars, federal fiscal year) by place of performance county; county with no award has no row; state row includes awards with no county; no recipient race published. Years before FY2017 may be incomplete (DATA Act reporting began 2017).",
}
rows = []
for (i, lv, race), c in sorted(cells.items()):
    exp = expected(i); yrs = sorted(c["years"]); miss = [y for y in exp if y not in c["years"]]
    fam = "ppp" if i.startswith("ppp_") else "sba" if i.startswith("sba") else "eidl" if i.startswith("eidl") else "fed"
    note = NOTE[fam]
    status = "loaded"
    if fam == "fed" and miss:
        status = "partially loaded"
        if i == "econdev_fed_sba_assist_usd": note += " SBA business-assistance grants are on USAspending only from FY2017 (no Nebraska awards recorded earlier)."
        elif i in ("econdev_fed_sba_eidl_advance_usd", "econdev_fed_sba_svog_usd", "econdev_fed_sba_rrf_usd", "econdev_fed_sba_ppp_usd"): status = "loaded"; note += " Program existed only in the years with rows (COVID-19 era)."
        elif i == "econdev_fed_cdfi_fund_usd": note += " Years without a row: no CDFI Fund award to a Nebraska recipient recorded; CDFI series is by RECIPIENT county."
        else: note += " Years without a row: no award recorded for that series."
    if fam == "sba" and lv in ("place", "zcta") and miss: status = "loaded"; note += " (years without a row have no loan in that place/ZIP)"
    if c["sup"] and c["sup"] == c["n"]: status = "suppressed"
    rows.append({"measure": i, "geography_level": lv, "race_group": race, "first_year": yrs[0], "last_year": yrs[-1], "missing_years": ";".join(map(str, miss)) if lv in ("state", "county") else ("see note: row only where a loan exists" if miss else ""),
                 "status": status, "n_cells": c["n"], "n_suppressed": c["sup"], "source": c["src"], "note": note})
UN = [
 ("FFIEC CRA small business lending aggregates (loans to businesses with revenue under $1M by loan size, county and tract, 2010-latest)", "county;tract", "all", "", "", "", "restricted", 0, 0, "FFIEC (ffiec.gov)",
  "www.ffiec.gov returns an HTTP 403 CAPTCHA page to automated clients (robots.txt and every CRA page tested 2026-12-24). Not bypassed. Manual export needed: a person downloads the CRA Aggregate/Disclosure flat files (craflatfiles) in a browser and places them in scripts/data-pull/.cache/econ_dev/credit/cra_manual/; no parser was written without a sample file (cannot verify). CRA has no borrower race by design (loan size and revenue size only)."),
 ("HMDA small-business related fields", "county;tract", "all", "", "", "", "not publicly published", 0, 0, "CFPB/FFIEC HMDA",
  "Checked by documentation only (mortgage data are loaded by another session; not redone): HMDA LAR has business_or_commercial_purpose (2018 onward), an indicator that a mortgage-secured loan is for business purposes; it has no small-business revenue-size or loan-size-by-business fields. Small-business credit lives in CRA, not HMDA."),
 ("SBA 7(a)/504 loans by borrower race", "all levels", "black;white;asian;aian;nhpi;hispanic", "", "", "", "not publicly published", 0, 0, "SBA FOIA 7(a)/504",
  "The public 7(a)/504 FOIA loan files carry no borrower race, ethnicity, gender or veteran fields (columns checked against the data dictionary 2026-12-24)."),
 ("SBA microloans by locality", "county;place;zcta", "all", "", "", "", "not publicly published", 0, 0, "SBA",
  "Microloans are made by intermediaries; no loan-level or locality microloan file is on data.sba.gov. USAspending 59.046 records the intermediary award (not the borrower location) so it is not staged."),
 ("SBA 7(a) and 504 dollars from USAspending (59.012, 59.041)", "county", "all", "", "", "", "not publicly published", 0, 0, "USAspending",
  "USAspending records only the subsidy cost and re-estimates for these guaranteed loans (Nebraska FY2012 7(a) on USAspending 0.9 million dollars versus 105.8 million of approvals in the FOIA file): not a lending volume, so not staged. Use sba7a_*/sba504_* ids."),
 ("COVID-19 EIDL loans approved after 2020-11-14, EIDL by locality 2021-2023", "county;place;zcta", "all", "", "", "", "not publicly published", 0, 0, "SBA / USAspending",
  "SBA's published loan file stops at 2020-11-14; USAspending places only a small part of EIDL loans by county (FY2020 Nebraska disaster loans on USAspending 112 million dollars versus 836.7 million net in the SBA file)."),
 ("MBDA (Minority Business Development Agency) awards", "county", "all", "", "", "", "not publicly published", 0, 0, "USAspending",
  "No MBDA award with a Nebraska place of performance or recipient is recorded on USAspending for FY2010-FY2026 (queried by sub-agency and by CFDA 11.018, 11.800, 11.803, on both place of performance and recipient location)."),
 ("Treasury SSBCI capital program by locality", "county;place;zcta", "all", "", "", "", "not publicly published", 0, 0, "Treasury / state of Nebraska",
  "SSBCI capital goes to the State; transaction-level data are reported by the state to Treasury and are not published by locality. Only the technical-assistance grants (CFDA 21.031, 21.034) are on USAspending (staged as econdev_fed_ssbci_ta_usd, state and one county)."),
 ("Treasury Emergency Rental Assistance (ERA)", "county", "all", "", "", "", "not yet pulled", 0, 0, "USAspending CFDA 21.023",
  "ERA is rental assistance (about 286 million dollars to Nebraska recipients), not a small-business program, so out of this slice; flagged for the housing session."),
 ("PPP loans by NAICS sector and by lender", "all levels", "all", "", "", "", "not yet pulled", 0, 0, "SBA PPP FOIA",
  "NAICS and lender fields exist in the file but were not aggregated (no race-equity use); can be added from the cached Nebraska rows."),
]
for u in UN:
    rows.append(dict(zip(["measure", "geography_level", "race_group", "first_year", "last_year", "missing_years", "status", "n_cells", "n_suppressed", "source", "note"], u)))
out = REP / "coverage-ledger-econ-dev-credit.csv"
with open(out, "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, fieldnames=["measure", "geography_level", "race_group", "first_year", "last_year", "missing_years", "status", "n_cells", "n_suppressed", "source", "note"]); w.writeheader(); w.writerows(rows)
print(len(rows), collections.Counter(r["status"] for r in rows))
