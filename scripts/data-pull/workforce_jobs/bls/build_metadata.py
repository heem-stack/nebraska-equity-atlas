"""Write scripts/data-pull/manifests/workforce_jobs_bls.json, workforce_jobs_bls_indicator_metadata.json and the coverage ledger
(fix-reports/coverage-ledger-workforce-jobs-bls.csv) from the staged geo_indicators_workforce_bls_*.json files.
Does not touch indicator_registry.json or fixes.json (stat-datawriter merges the metadata file)."""
import collections, csv, glob, gzip, json
from pathlib import Path
import common as C

LEDGER = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\coverage-ledger-workforce-jobs-bls.csv")
BASIS = "All residents or all covered jobs; BLS publishes no race or ethnicity detail for this series, so it cannot be used for race gaps."
SRC = {
    "laus": "U.S. Bureau of Labor Statistics, Local Area Unemployment Statistics (LAUS), public data API (v1 and keyed v2; not seasonally adjusted)",
    "qcew": "U.S. Bureau of Labor Statistics, Quarterly Census of Employment and Wages (QCEW), annual averages (open data area slices and annual by-area files)",
    "ces": "U.S. Bureau of Labor Statistics, Current Employment Statistics (CES), state series via the public data API (v1 and keyed v2)",
    "jolts": "U.S. Bureau of Labor Statistics, Job Openings and Labor Turnover Survey (JOLTS), state series via the public data API (v1 and keyed v2)",
    "oews": "U.S. Bureau of Labor Statistics, Occupational Employment and Wage Statistics (OEWS), state estimates via the public data API (v1 and keyed v2)",
}
M = {  # id: (kind, unit, decimals, direction, per, sub, source key, definition, estimate_type, quality)
    "bls_laus_unemployment_rate": ("share", "percent_0_100", 1, "lower_better", None, "unemployment", "laus", "Unemployed people as a share of the civilian labor force, annual average of the 12 monthly estimates (county: labor-force-weighted mean of the monthly rates; state: unemployed divided by labor force). All races. 2025: BLS published no October 2025 estimate (no household survey during the federal shutdown), so the 2025 value is computed from BLS's own published 2025 annual averages, which BLS states are 11-month averages that exclude October (row field annual_basis). In counties with a labor force under about 650 the rate can differ from 100 x unemployed / labor force by up to 0.3 point because the unemployed count is a whole number of people.", "model-based estimate (LAUS)", "model_based_no_margin_published"),
    "bls_laus_labor_force": ("count", "count", 0, "neutral", None, "labor_force", "laus", "Civilian labor force (employed plus unemployed people age 16 and over), annual average of the 12 monthly estimates. 2025 uses BLS's published annual average, an 11-month average that excludes October 2025 (not collected during the federal shutdown); see the annual_basis field on each row.", "model-based estimate (LAUS)", "model_based_no_margin_published"),
    "bls_laus_unemployed": ("count", "count", 0, "neutral", None, "unemployment", "laus", "Unemployed people age 16 and over, annual average of the 12 monthly estimates (state, and county). 2025 uses BLS's published annual average, an 11-month average that excludes October 2025 (not collected during the federal shutdown); see the annual_basis field on each row.", "model-based estimate (LAUS)", "model_based_no_margin_published"),
    "bls_laus_employed": ("count", "count", 0, "neutral", None, "employment", "laus", "Employed people age 16 and over (residence basis), annual average of the 12 monthly estimates (state, and county). 2025 uses BLS's published annual average, an 11-month average that excludes October 2025 (not collected during the federal shutdown); see the annual_basis field on each row.", "model-based estimate (LAUS)", "model_based_no_margin_published"),
    "bls_laus_unemployment_rate_monthly": ("share", "percent_0_100", 1, "lower_better", None, "unemployment", "laus", "Monthly unemployment rate, not seasonally adjusted. The measure field is the month. The newest months are preliminary and are revised each March.", "model-based estimate (LAUS)", "model_based_no_margin_published"),
    "bls_laus_labor_force_monthly": ("count", "count", 0, "neutral", None, "labor_force", "laus", "Monthly civilian labor force, not seasonally adjusted. The measure field is the month.", "model-based estimate (LAUS)", "model_based_no_margin_published"),
    "qcew_establishments": ("count", "count", 0, "neutral", None, "business_activity", "qcew", "Annual average number of establishments covered by state unemployment insurance. The measure field is the industry (NAICS sector, private ownership) or ownership group.", "administrative census of UI records", "administrative_count"),
    "qcew_employment": ("count", "count", 0, "neutral", None, "employment", "qcew", "Annual average monthly employment in jobs covered by state unemployment insurance (jobs located in the area, not residents). The measure field is the industry or ownership group.", "administrative census of UI records", "administrative_count"),
    "qcew_total_wages": ("amount", "usd", 0, "neutral", "dollars per year", "earnings", "qcew", "Total wages paid in covered employment during the year, in dollars. Only for all-industry rows (all ownerships and by ownership).", "administrative census of UI records", "administrative_count"),
    "qcew_avg_weekly_wage": ("amount", "usd", 0, "higher_better", "dollars per week", "earnings", "qcew", "Average weekly wage in covered employment: total wages divided by average employment divided by 52. Jobs located in the area. Not defined where covered employment is zero.", "administrative census of UI records", "administrative_count"),
    "qcew_establishments_by_size": ("count", "count", 0, "neutral", None, "business_activity", "qcew", "Number of private-sector establishments in the first quarter by establishment size class (employees). Statewide only: BLS publishes no county rows in the size-class slices. The measure field is the size class.", "administrative census of UI records", "administrative_count"),
    "qcew_employment_by_size": ("count", "count", 0, "neutral", None, "employment", "qcew", "Private-sector employment in the first quarter (mean of the three monthly levels) by establishment size class. Statewide only. The measure field is the size class.", "administrative census of UI records", "administrative_count"),
    "bls_ces_employment_by_industry": ("count", "count", 0, "neutral", None, "employment", "ces", "Nonfarm payroll jobs by supersector, annual average of 12 monthly values, jobs located in Nebraska. Annual values use the not seasonally adjusted state series once pulled, otherwise the seasonally adjusted series (see the seasonal_basis field on each row).", "survey estimate (CES)", "sample_based_no_se_published"),
    "bls_ces_total_nonfarm_employment_monthly": ("count", "count", 0, "neutral", None, "employment", "ces", "Monthly total nonfarm payroll jobs, seasonally adjusted. The measure field is the month.", "survey estimate (CES)", "sample_based_no_se_published"),
    "bls_oews_employment": ("count", "count", 0, "neutral", None, "occupations", "oews", "Estimated employment by major occupation group (SOC two-digit), state, May reference period.", "survey estimate (OEWS)", "sample_based_no_se_published"),
    "bls_oews_median_annual_wage": ("amount", "usd", 0, "higher_better", "dollars per year", "earnings", "oews", "Median annual wage by major occupation group, state, May reference period. Wages above the top-code are published as the cap.", "survey estimate (OEWS)", "sample_based_no_se_published"),
}
for el, (nm, lab) in {"job_openings": ("job_openings", "Job openings rate"), "hires": ("hires", "Hires rate"), "total_separations": ("total_separations", "Total separations rate"),
                      "quits": ("quits", "Quits rate"), "layoffs_discharges": ("layoffs_discharges", "Layoffs and discharges rate")}.items():
    d = "lower_better" if el == "layoffs_discharges" else "neutral"
    M[f"bls_jolts_{el}_rate"] = ("share", "percent_0_100", 1, d, "percent of employment", "job_flows", "jolts", f"{lab}: mean of the 12 monthly state rates (a descriptive average, not a BLS-published annual rate). Uses the not seasonally adjusted series once pulled, otherwise the seasonally adjusted series; see the seasonal_basis field on each row.", "survey estimate (JOLTS)", "sample_based_no_se_published")
    M[f"bls_jolts_{el}_rate_monthly"] = ("share", "percent_0_100", 1, d, "percent of employment", "job_flows", "jolts", f"{lab}, monthly, seasonally adjusted. The measure field is the month.", "survey estimate (JOLTS)", "sample_based_no_se_published")


# registry vocabulary (reliability.ts PRECISION_BASES): administrative counts have no sampling error; LAUS is model-based and BLS's API
# publishes no standard error for CES, JOLTS or OEWS estimates
PB = {"administrative_count": "exact_count", "model_based_no_margin_published": "modeled", "sample_based_no_se_published": "source_publishes_none"}


def label_of(rows):
    return collections.Counter(r["indicator"] for r in rows).most_common(1)[0][0]


def main():
    files = sorted(glob.glob(str(C.DATA_DIR / "geo_indicators_workforce_bls_*.json")))
    by = collections.defaultdict(list); fmeta = {}
    for f in files:
        rows = json.loads(Path(f).read_text(encoding="utf-8"))
        fmeta[Path(f).name] = {"rows": len(rows), "gzip_kb": round(len(gzip.compress(Path(f).read_bytes(), 6)) / 1024)}
        for r in rows:
            by[r["indicator_id"]].append((Path(f).name, r))
    meta, ledger = {}, []
    for iid, items in sorted(by.items()):
        rows = [r for _, r in items]
        k = M[iid]
        years = sorted({r["year"] for r in rows if r["value"] is not None}); allyrs = sorted({r["year"] for r in rows})
        meta[iid] = {"label": label_of(rows), "domain": "workforce", "subtopic": k[5], "unit": k[1], "kind": k[0], "decimals": k[2], "direction": k[3],
                     "comparableAcrossRaces": False, "definition": k[7], "source": SRC[k[6]], "vintage": f"{allyrs[0]}-{allyrs[-1]}", "unitLabel": k[4] or ("percent" if k[1] == "percent_0_100" else "dollars" if k[1] == "usd" else "count"),
                     "race_basis": "not_applicable", "race_basis_note": BASIS, "estimate_type": k[8], "reliability_basis": k[9], "precision_basis": PB[k[9]], "measureType": k[0],
                     "files": sorted({n for n, _ in items}),
                     "coverage": {"rows": len(rows), "valued_rows": sum(r["value"] is not None for r in rows), "years": [allyrs[0], allyrs[-1]], "geography_levels": sorted({r["geography_level"] for r in rows}), "race_groups": ["all"]}}
        if k[4]: meta[iid]["per"] = k[4]
        # ledger: id x level, with years valued, missing years, suppression reasons
        for lvl in sorted({r["geography_level"] for r in rows}):
            lr = [r for r in rows if r["geography_level"] == lvl]
            yv = sorted({r["year"] for r in lr if r["value"] is not None}); ya = sorted({r["year"] for r in lr})
            miss = [y for y in range(2010, ya[-1] + 1) if y not in yv]
            reasons = collections.Counter(r["suppression_reason"] for r in lr if r["value"] is None)
            ledger.append({"measure": iid, "geography_level": lvl, "race_group": "all (no race detail published)", "first_year": yv[0] if yv else "", "last_year": yv[-1] if yv else "",
                           "years_without_value": " ".join(map(str, miss)), "status": "loaded" if yv and not miss else "partially loaded" if yv else "suppressed",
                           "n_cells": len(lr), "n_valued": sum(r["value"] is not None for r in lr), "source": SRC[k[6]], "note": "; ".join(f"{a}: {b}" for a, b in reasons.most_common())})
    json.dump(meta, open(C.MANIFEST_DIR / "workforce_jobs_bls_indicator_metadata.json", "w", encoding="utf-8"), indent=1)
    json.dump({"domain": "workforce_jobs_bls", "pulled_at": C.now_iso(), "topic": "BLS series for Nebraska: LAUS, QCEW, CES, JOLTS, OEWS", "files": fmeta,
               "total_rows": sum(v["rows"] for v in fmeta.values()), "indicator_ids": len(meta), "sources": sorted(set(m["source"] for m in meta.values())),
               "rerun": "cd scripts/data-pull/workforce_jobs/bls && python fetch_v1.py && python fetch_v2.py && python reconcile_v2.py && python qcew.py && python build_v1.py && python build_metadata.py"},
              open(C.MANIFEST_DIR / "workforce_jobs_bls.json", "w", encoding="utf-8"), indent=1)
    extra = json.loads((Path(__file__).parent / "ledger_extra.json").read_text(encoding="utf-8")) if (Path(__file__).parent / "ledger_extra.json").exists() else []
    cols = ["measure", "geography_level", "race_group", "first_year", "last_year", "years_without_value", "status", "n_cells", "n_valued", "source", "note"]
    with open(LEDGER, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore"); w.writeheader(); w.writerows(ledger + extra)
    print("metadata ids", len(meta), "ledger rows", len(ledger) + len(extra), fmeta)


if __name__ == "__main__":
    main()
