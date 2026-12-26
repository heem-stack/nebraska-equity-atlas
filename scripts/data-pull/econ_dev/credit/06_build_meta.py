"""Write the manifest and indicator metadata for the econdev credit family, and check label uniqueness against the live registry.
 scripts/data-pull/manifests/econ_dev_credit.json
 scripts/data-pull/manifests/econ_dev_credit_indicator_metadata.json
"""
import json, sys, collections, glob
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from _rows import now_iso
ROOT = Path(__file__).resolve().parents[4]; DATA = ROOT / "public" / "data"; MAN = ROOT / "scripts" / "data-pull" / "manifests"

FILES = sorted(Path(p).name for p in glob.glob(str(DATA / "geo_indicators_econdev_credit_*.json")))
by_id = collections.defaultdict(lambda: {"files": set(), "levels": set(), "years": set(), "races": set(), "n": 0, "label": None, "unit": None, "source": None})
by_file = {}
for fn in FILES:
    rows = json.loads((DATA / fn).read_text(encoding="utf-8"))
    by_file[fn] = {"rows": len(rows), "levels": sorted({r["geo_type"] for r in rows}), "years": sorted({r["year"] for r in rows}), "ids": sorted({r["indicator_id"] for r in rows}),
                   "bytes": (DATA / fn).stat().st_size}
    for r in rows:
        b = by_id[r["indicator_id"]]; b["files"].add(fn); b["levels"].add(r["geo_type"]); b["years"].add(r["year"]); b["races"].add(r["race_group"]); b["n"] += 1
        b["label"] = r["indicator"]; b["unit"] = r["unit"]; b["source"] = r["source"]

PPP_BASIS = ("alone_any_origin", "PPP borrower Race is a single self-reported field (White, Black or African American, Asian, American Indian or Alaska Native, Native Hawaiian or Other Pacific Islander, or Unanswered) and "
             "Ethnicity is a separate field: race groups are race alone in any ethnicity, hispanic = Ethnicity 'Hispanic or Latino' of any race (overlaps the race groups, never add them). Both fields are optional "
             "for the borrower (race Unanswered on 73 percent of Nebraska loans, ethnicity not stated on 66 percent), so values by race are lower bounds and the not_reported group is kept as its own group, never dropped or assigned. "
             "This is the race of the BORROWER (business owner as reported), not of the people the business employs or serves.")
NOAPP = ("not_applicable", "No race or ethnicity of the borrower or recipient is published in this source: all borrowers combined (race_group all).")

def spec(i):
    """(direction, kind, measureType, decimals, definition, vintage, race_basis tuple, dollars, per-note) by id"""
    d = {}
    if i.startswith("ppp_"):
        pooled = i.endswith("_2020_2021"); base = i[:-10] if pooled else i
        per = "the 2020 and 2021 approval years combined (all first-draw and second-draw loans approved April 2020 to 2021; pooled because cells below county are thin)" if pooled else "loans approved in the calendar year (approval date)"
        m = {"ppp_loans": ("higher_better", "count", "count", 0, "Number of Paycheck Protection Program loans approved to borrowers with a Nebraska address, by borrower race (Race field) and, as a separate overlapping group, borrower ethnicity (Hispanic or Latino)."),
             "ppp_amount_usd": ("higher_better", "amount", "total", 0, "Initial approval amount in nominal dollars (as approved at origination, current-year dollars, not inflation-adjusted) of PPP loans to Nebraska borrowers, by borrower race."),
             "ppp_jobs_reported": ("higher_better", "count", "count", 0, "Number of employees reported by the borrower (JobsReported) on PPP loans to Nebraska borrowers, by borrower race. Self-reported by the borrower or lender, not audited."),
             "ppp_avg_loan_usd": ("neutral", "amount", "mean", 0, "Average initial approval amount per PPP loan (nominal dollars) = dollars divided by loans, by borrower race. Suppressed when fewer than 5 loans."),
             "ppp_loan_share_of_all": ("neutral", "share", "composition", 1, "Loans to borrowers of the group as a percent of ALL PPP loans in the area (denominator includes loans whose borrower race was not reported, so the six groups plus not_reported sum to 100 percent except hispanic, which overlaps). Suppressed when the area has fewer than 100 loans."),
             "ppp_dollar_share_of_all": ("neutral", "share", "composition", 1, "Dollars to borrowers of the group as a percent of ALL PPP dollars in the area (denominator includes loans whose borrower race was not reported). Suppressed when the area has fewer than 100 loans."),
             "ppp_loan_share_of_reported": ("neutral", "share", "composition", 1, "Loans to borrowers of the group as a percent of PPP loans with the characteristic reported: race groups use loans whose Race was answered, hispanic uses loans whose Ethnicity was stated. Reported-only basis, a separate measure from the share of all loans; it overstates every reported group's share because most borrowers did not answer. Suppressed when the base is under 100 loans."),
             "ppp_dollar_share_of_reported": ("neutral", "share", "composition", 1, "Dollars to borrowers of the group as a percent of PPP dollars to borrowers with the characteristic reported (same base as the loan share of reported). Suppressed when the base is under 100 loans.")}[base]
        return {"direction": m[0], "kind": m[1], "measureType": m[2], "decimals": m[3], "definition": m[4] + " Period: " + per + ". Source: SBA PPP FOIA public loan file (as of 2024-09-30), borrower address in Nebraska; county = project county; place = borrower city; ZIP = borrower ZIP code (ZIP-code based, not a Census ZCTA boundary).",
                "vintage": "2020-2021", "race": PPP_BASIS, "dollars": "nominal" if "usd" in base or "dollar" in base else "n/a", "comparable": False}
    if i.startswith("sba7a_") or i.startswith("sba504_"):
        prog = "7(a)" if i.startswith("sba7a_") else "504"
        m = {"loans": ("higher_better", "count", "count", 0, f"Number of SBA {prog} loans approved in the federal fiscal year (October-September) to borrowers with a Nebraska address, including loans later cancelled or not funded (approvals as recorded in the FOIA file as of 2026-09-30)."),
             "gross_approval_usd": ("higher_better", "amount", "total", 0, f"Gross approval amount of SBA {prog} loans approved in the fiscal year, nominal dollars" + (" (total loan including the unguaranteed share)." if prog == "7(a)" else " (the SBA/CDC debenture share; the private third-party lender share is a separate measure).")),
             "guaranteed_usd": ("higher_better", "amount", "total", 0, "SBA guaranteed amount of 7(a) loans approved in the fiscal year, nominal dollars."),
             "third_party_usd": ("higher_better", "amount", "total", 0, "Third-party (bank) lender dollars in 504 projects approved in the fiscal year, nominal dollars; the SBA/CDC debenture share is the gross approval measure."),
             "jobs_supported": ("higher_better", "count", "count", 0, f"Jobs created plus jobs retained as reported by the lender on SBA {prog} loan applications, loans approved in the fiscal year. SBA does not review, audit or validate these numbers."),
             "avg_loan_usd": ("neutral", "amount", "mean", 0, f"Average gross approval per SBA {prog} loan (nominal dollars) = dollars divided by loans. Suppressed when fewer than 5 loans.")}
        k = i.split("_", 1)[1]; k = {"loans": "loans", "gross_approval_usd": "gross_approval_usd", "guaranteed_usd": "guaranteed_usd", "third_party_usd": "third_party_usd", "jobs_supported": "jobs_supported", "avg_loan_usd": "avg_loan_usd"}[k]
        mm = m[k]
        return {"direction": mm[0], "kind": mm[1], "measureType": mm[2], "decimals": mm[3], "definition": mm[4] + " Geography: borrower address state NE; county = project county; place = borrower city (exact match to a site place); ZIP = borrower ZIP code (ZIP-code based, not a Census ZCTA boundary). Below county only cells with at least one loan have a row.",
                "vintage": "FY2010-FY2026", "race": NOAPP, "dollars": "nominal" if "usd" in k else "n/a", "comparable": False}
    if i.startswith("eidl_covid_"):
        m = {"eidl_covid_loans": ("higher_better", "count", "count", 0, "Number of COVID-19 Economic Injury Disaster Loans approved April 2 to November 14 2020 (net of loans fully cancelled)."),
             "eidl_covid_amount_usd": ("higher_better", "amount", "total", 0, "Face value of COVID-19 EIDL loans approved April 2 to November 14 2020, net of later reductions, nominal dollars (cap $150,000 per loan in 2020)."),
             "eidl_covid_avg_loan_usd": ("neutral", "amount", "mean", 0, "Average COVID-19 EIDL loan (net face value per loan), nominal dollars. Suppressed when fewer than 5 loans.")}[i]
        return {"direction": m[0], "kind": m[1], "measureType": m[2], "decimals": m[3], "definition": m[4] + " Covers only the file SBA published (data as of 2020-12-01); later EIDL approvals are not in it. County = place of performance; ZIP and place = recipient address.",
                "vintage": "2020", "race": NOAPP, "dollars": "nominal" if "usd" in i else "n/a", "comparable": False}
    # federal awards
    disaster = "disaster" in i or "ppp" in i
    return {"direction": "neutral" if "disaster" in i else "higher_better", "kind": "amount", "measureType": "total", "decimals": 0,
            "definition": "Federal obligations (loans: face value of the action) in nominal dollars, federal fiscal year (October-September), as recorded on USAspending.gov, net of de-obligations (a value can be zero or negative). "
                          "Counties are the place of performance (CDFI Fund: recipient county, because those awards carry no place of performance); the state row also includes awards with no county recorded. "
                          "A county with no recorded award in a year has no row (not zero). USAspending records for fiscal years before FY2017 are less complete (DATA Act reporting began in 2017)." +
                          (" USAspending places only a small part of the COVID-19 EIDL loans by county (see eidl_covid_amount_usd for the SBA file); this series is NOT the full EIDL volume." if "disaster" in i else "") +
                          (" PPP loans are recorded here by federal fiscal year of the transaction; use ppp_* ids for loans by borrower race and calendar year." if "ppp" in i else "") +
                          (" Rental assistance and similar payments to landlords and tenants, not business credit." if "direct_payments" in i else ""),
            "vintage": "FY2010-FY2026", "race": NOAPP, "dollars": "nominal", "comparable": False}

meta = {}
for i, b in sorted(by_id.items()):
    s = spec(i)
    src = b["source"]
    meta[i] = {"label": b["label"], "domain": "economics", "unit": b["unit"], "kind": s["kind"], "measureType": s["measureType"], "decimals": s["decimals"], "direction": s["direction"],
               "comparableAcrossRaces": s["comparable"], "definition": s["definition"], "vintage": s["vintage"], "source": src, "race_basis": s["race"][0], "race_basis_note": s["race"][1],
               "dollars": s["dollars"], "subtopic": "small_business_credit" if not i.startswith("econdev_fed") and not i.startswith("rural_") else "federal_economic_development_awards",
               "geo_levels": sorted(b["levels"]), "years": [min(b["years"]), max(b["years"])], "race_groups": sorted(b["races"]), "files": sorted(b["files"]),
               "reliability_note": "Administrative records (exact counts and dollars, not a sample), so no margin of error (moe null); reliability flags: small_n_1_to_4_loans, race_self_reported_optional_lower_bound, lender_reported_jobs; "
                                   "means need 5 or more loans, shares need a base of 100 or more loans (rows below are value null with a reason)."}
# the RD gap-fill ids that already exist in the rural manifest keep the rural label/definition: record that they are an extension
for i in meta:
    if i.startswith("rural_usaspending_"): meta[i]["direction"] = "neutral"   # same direction as the existing registry entry for these ids
    if i.startswith("rural_usaspending_"): meta[i]["definition"] = "EXTENSION to FY2026 of the existing series " + i + " (staged by topic-rural-data for FY2010-FY2025); same filters (sub-agency, award class, place of performance county). " + meta[i]["definition"]
(MAN / "econ_dev_credit_indicator_metadata.json").write_text(json.dumps(meta, indent=1, sort_keys=True), encoding="utf-8")
man = {"entries": [{"output_file": fn, "source": "; ".join(sorted({meta[i]["source"] for i in v["ids"]})), "tables": "see indicator metadata", "vintages": v["years"], "geo_levels": v["levels"], "indicators": v["ids"],
                   "script": "scripts/data-pull/econ_dev/credit/", "pulled_at": now_iso(), "row_count": v["rows"], "bytes": v["bytes"],
                   "note": "staged only; nothing registered. Rebuild order: 01_stream_sba.py, 01b_stream_eidl.py, 02_pull_usaspending.py, 02b_pull_usas_extra.py, 03_build_sba.py, 03b_build_eidl.py, 04_build_awards.py, 06_build_meta.py"} for fn, v in by_file.items()],
       "updated_at": now_iso(), "domain": "economics", "topic": "topic-econ-dev-credit"}
(MAN / "econ_dev_credit.json").write_text(json.dumps(man, indent=1), encoding="utf-8")
# label uniqueness vs the live registry
reg = json.loads((DATA / "indicator_registry.json").read_text(encoding="utf-8"))
regs = reg if isinstance(reg, list) else (reg.get("indicators") or reg)
labels = collections.defaultdict(list)
it = regs.items() if isinstance(regs, dict) else ((e.get("id"), e) for e in regs)
for k, e in it:
    lab = (e.get("label") or e.get("indicator") or "") if isinstance(e, dict) else ""
    labels[lab.strip().lower()].append(k)
mine = collections.Counter(m["label"].strip().lower() for m in meta.values())
print("ids", len(meta), "files", len(by_file))
print("duplicate labels inside my family:", [l for l, n in mine.items() if n > 1])
print("label collisions with OTHER registry ids:", {m["label"]: [x for x in labels[m["label"].strip().lower()] if x != i] for i, m in meta.items() if [x for x in labels.get(m["label"].strip().lower(), []) if x != i] and not i.startswith("rural_")})
for fn, v in by_file.items(): print(fn, v["rows"], round(v["bytes"] / 1e6, 1), "MB")
