"""DOL Open Data Portal pulls for Nebraska (keyed; DOL_API_KEY read in-process from .env.local by NAME, never printed or stored).
Commands (run in this order once the key is present):
  python pull_dol.py probe   check the key, record the auth mode, compare live columns with the public catalog metadata
  python pull_dol.py ui      UI state weekly claims (ETA 539, dataset 10306)  -> geo_indicators_workforce_dol_ui_claims_state_*.json
  python pull_dol.py appr    registered apprenticeship by race and county (RAPIDS, dataset 10264) -> geo_indicators_workforce_dol_apprenticeship_*.json
  python pull_dol.py meta    manifest + indicator metadata (precision_basis) + coverage ledger for the staged DOL files
If DOL_API_KEY is absent every keyed command stops with a one-line report (exit 2). WIOA performance and ETA 203 claimant
characteristics are not in the API catalog (catalog.py) and are recorded as 'not published via API'; nothing is scraped or downloaded by hand."""
import csv, glob, gzip, json, sys
from pathlib import Path
import dol_api as D, dol_build as B, secure as S

LEDGER = Path(r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\coverage-ledger-workforce-jobs-dol-api.csv")


def need_key():
    if not S.have_key("DOL_API_KEY"):
        print("DOL_API_KEY is absent: stopping the DOL source (nothing keyed can run). Report it; do not look for a key elsewhere."); sys.exit(2)


def county_names():
    import re
    p = D.ROOT / "scripts" / "data-pull" / ".cache" / "workforce_jobs_bls" / "area_titles.csv"
    if not p.exists():
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bls")); import common as C; return C.county_names()
    rows = list(csv.DictReader(open(p, encoding="utf-8-sig")))
    return {r["area_fips"]: r["area_title"] for r in rows if re.fullmatch(r"31\d{3}", r["area_fips"]) and r["area_title"].endswith(" County, Nebraska")}


def fetch_rows(api_url, field, values, fields=None):
    """Rows of a dataset restricted to one state. Tries filter_object with each candidate value and verifies every returned row."""
    last = None
    for v in values:
        params = {"filter_object": json.dumps({"field": field, "operator": "eq", "value": v})}
        if fields:
            params["fields"] = ",".join(fields)
        try:
            rows = list(D.pages("ETA", api_url, params))
        except RuntimeError as e:
            last = str(e); continue
        if rows and all(str(r.get(field, "")).strip().upper() == str(v).upper() for r in rows):
            return rows, {"filter": f"{field} eq {v}", "rows": len(rows)}
        last = f"filter {field}={v} returned {len(rows)} rows, not all matching"
    raise RuntimeError("server-side state filter failed: " + str(last))


def cmd_probe():
    need_key()
    out = {"generated": D.now_iso(), "datasets": {}}
    for did, api_url in ((10306, "ui_state_weekly_claims"), (10264, "apprenticeship_data")):
        cat = [c["column_name"] for c in D.get_public(f"/datasets/{did}")["dataset"]["dataset_metadatum"]]
        meta = D.get(f"/get/ETA/{api_url}/json/metadata")
        sample = D.get(f"/get/ETA/{api_url}/json", {"limit": 3})
        rows = sample.get("data", [])
        live = sorted(rows[0].keys()) if rows else []
        out["datasets"][api_url] = {"catalog_columns": len(cat), "live_columns": len(live), "missing_in_live": sorted(set(cat) - set(live)),
                                    "extra_in_live": sorted(set(live) - set(cat)), "metadata_keys": sorted(meta)[:10] if isinstance(meta, dict) else f"list[{len(meta)}]"}
    out["auth_mode"] = D._mode[0]
    D.write_json(D.OUT / "dol_probe.json", out); print(json.dumps(out, indent=1))


def stage(name, rows):
    ys = sorted({r["year"] for r in rows})
    fn = f"geo_indicators_workforce_dol_{name}_{ys[0]}_{ys[-1]}.json"
    D.write_json(D.DATA_DIR / fn, rows); print("wrote", fn, len(rows), "rows, years", ys[0], "-", ys[-1]); return fn


def cmd_ui():
    need_key()
    rows, how = fetch_rows("ui_state_weekly_claims", "st", ["NE", "Nebraska"])
    out, gaps, summ = B.ui_annual(rows)
    D.write_json(D.OUT / "dol_ui_summary.json", {"fetch": how, "gaps": gaps, "years": summ, "first_week": min(r["rptdate"] for r in rows), "last_week": max(r["rptdate"] for r in rows)})
    print(how, "gaps:", gaps); stage("ui_claims_state", out)


def cmd_appr():
    need_key()
    cols = ["fiscal_year", "table_name", "apprentice_id", "apprentice_number", "apprentice_status_code", "race", "ethnicity", "appr_state", "appr_county_fips", "appr_county_name"]
    rows, how = fetch_rows("apprenticeship_data", "appr_state", ["NE", "Nebraska", "31"], cols)
    out, summ = B.apprenticeship_counts(rows, county_names())
    summ["fetch"] = how
    summ["race_values"] = sorted({str(r.get("race")) for r in rows}); summ["ethnicity_values"] = sorted({str(r.get("ethnicity")) for r in rows})
    summ["table_name_values"] = sorted({str(r.get("table_name")) for r in rows}); summ["status_values"] = sorted({str(r.get("apprentice_status_code")) for r in rows})
    # Reproducibility evidence: the served rows are not people (apprentice_id repeats) and offset paging has no stable order.
    ids = [r.get("apprentice_id") for r in rows]
    summ["distinct_apprentice_ids"] = len(set(ids)); summ["rows_per_apprentice_id"] = round(len(ids) / max(1, len(set(ids))), 2)
    if not out:
        summ["decision"] = ("NOT STAGED. The API serves this dataset, but fiscal_year, table_name, apprentice_status_code, start_date and exit_date are null in every "
                            "Nebraska row (and in the unfiltered sample), so a record cannot be placed in a year or classed new / active / completed; the "
                            "new_adjust / active_adjust / completer_adjust columns are wage-average quality flags, not those classes. Rows repeat per apprentice, and "
                            "offset paging has no stable order (two pulls of the same filter gave different distinct-apprentice counts). Recorded as 'served, "
                            "but not usable for counts by year or status'.")
        D.write_json(D.OUT / "dol_apprenticeship_summary.json", summ); print(json.dumps(summ, indent=1)[:1800])
        print("apprenticeship: nothing staged (see decision in dol/out/dol_apprenticeship_summary.json)"); return
    D.write_json(D.OUT / "dol_apprenticeship_summary.json", summ); print(json.dumps(summ, indent=1)[:1500])
    stage("apprenticeship", out)


MD = {
    "dol_ui_initial_claims_annual": ("count", "count", "claims", "unemployment_insurance", "none",
        "Initial claims for regular state unemployment insurance (ETA 539 column c3), summed over the report weeks of the calendar year. Claims are filed in Nebraska; they are not a count of people (a person can file more than once).", "state UI program"),
    "dol_ui_continued_weeks_claimed_annual": ("count", "count", "weeks claimed", "unemployment_insurance", "none",
        "Continued weeks claimed under the regular state unemployment insurance program (ETA 539 column c8), summed over the weeks of unemployment in the calendar year. A measure of weeks, not of people.", "state UI program"),
}
for k, (lab, d) in {"new": ("New registered apprentices", "Registered apprentices who started in the federal fiscal year (October 1 to September 30)."),
                    "active": ("Active registered apprentices", "Registered apprentices in the active file for the federal fiscal year."),
                    "completed": ("Registered apprentices who completed", "Apprentices in the exiter file with completer status in the federal fiscal year.")}.items():
    MD[f"dol_apprentices_{k}"] = ("count", "count", "apprentices", "apprenticeship", "mixed",
        d + " Counts of distinct apprentice IDs in DOL RAPIDS, apprentices residing in Nebraska (county of the apprentice's zip code); programs registered in other states are included when the apprentice lives in Nebraska. Race: Hispanic or Latino (any race) is its own group; other groups are by race alone; records with no reported ethnicity are placed by race; records with no reported race count in 'all' only.", "DOL RAPIDS")


def cmd_meta():
    files = sorted(glob.glob(str(D.DATA_DIR / "geo_indicators_workforce_dol_*.json")))
    if not files:
        print("no staged DOL files yet"); return
    import collections
    by = collections.defaultdict(list); fmeta = {}
    for f in files:
        rows = json.loads(Path(f).read_text(encoding="utf-8")); n = Path(f).name
        fmeta[n] = {"rows": len(rows), "gzip_kb": round(len(gzip.compress(Path(f).read_bytes(), 6)) / 1024)}
        for r in rows:
            by[r["indicator_id"]].append((n, r))
    meta, ledger = {}, []
    for iid, items in sorted(by.items()):
        rows = [r for _, r in items]; k = MD[iid]; ys = sorted({r["year"] for r in rows}); levels = sorted({r["geography_level"] for r in rows}); groups = sorted({r["race_group"] for r in rows})
        label = collections.Counter(r["indicator"] for r in rows).most_common(1)[0][0]
        has_race = groups != ["all"]
        meta[iid] = {"label": label, "domain": "workforce", "subtopic": k[3], "unit": k[1], "kind": k[0], "decimals": 0, "direction": "neutral", "comparableAcrossRaces": False,
                     "definition": k[5], "source": f"U.S. Department of Labor Open Data Portal API v4 ({k[6]})", "vintage": f"{ys[0]}-{ys[-1]}", "unitLabel": k[2],
                     "race_basis": "mixed" if has_race else "not_applicable",
                     "race_basis_note": k[5].split("Race:")[1].strip() if has_race else "All claimants; the UI weekly claims data carry no race or ethnicity.",
                     "estimate_type": "administrative count", "reliability_basis": "administrative_count", "precision_basis": "exact_count", "measureType": k[0], "per": k[2],
                     "files": sorted({n for n, _ in items}),
                     "coverage": {"rows": len(rows), "valued_rows": sum(r["value"] is not None for r in rows), "years": [ys[0], ys[-1]], "geography_levels": levels, "race_groups": groups}}
        for lvl in levels:
            for g in groups:
                lr = [r for r in rows if r["geography_level"] == lvl and r["race_group"] == g]
                if not lr:
                    continue
                yv = sorted({r["year"] for r in lr if r["value"] is not None}); allyrs = list(range(ys[0], ys[-1] + 1))
                ledger.append({"measure": iid, "geography_level": lvl, "race_group": g, "first_year": yv[0] if yv else "", "last_year": yv[-1] if yv else "",
                               "years_without_value": " ".join(str(y) for y in allyrs if y not in yv) if lvl == "state" and g == "all" else "(sparse: a county-year-group with no record is absent, not zero-filled)",
                               "status": "loaded" if yv else "no data", "n_cells": len(lr), "n_valued": sum(r["value"] is not None for r in lr), "source": meta[iid]["source"], "note": ""})
    cat = json.loads((D.OUT / "dol_catalog_findings.json").read_text(encoding="utf-8")) if (D.OUT / "dol_catalog_findings.json").exists() else {"families": {}}
    for fam in ("wioa_performance", "ui_claimant_characteristics_eta203", "job_corps_youthbuild"):
        f = cat["families"].get(fam)
        if f and not f["served_by_api"]:
            ledger.append({"measure": fam, "geography_level": "state", "race_group": "all and by race", "first_year": "", "last_year": "", "years_without_value": "",
                           "status": "not published via API", "n_cells": 0, "n_valued": 0, "source": "DOL Open Data Portal API v4 catalog (apiprod.dol.gov/v4/datasets, 46 datasets)", "note": f["label"]})
    asum = D.OUT / "dol_apprenticeship_summary.json"
    if asum.exists():
        a = json.loads(asum.read_text(encoding="utf-8"))
        if a.get("decision") and not any(i.startswith("dol_apprentices_") for i in meta):
            ledger.append({"measure": "registered_apprentices_by_race_and_county", "geography_level": "county", "race_group": "all and by race", "first_year": "", "last_year": "", "years_without_value": "",
                           "status": "served by API, not usable for counts", "n_cells": 0, "n_valued": 0, "source": "DOL Open Data Portal API v4, ETA apprenticeship_data (dataset 10264)",
                           "note": f"{a.get('fetch', {}).get('rows', '')} Nebraska rows pulled; fiscal_year, table_name, status and dates null in every row; rows repeat per apprentice ({a.get('rows_per_apprentice_id')} rows per id); offset paging unstable. Not staged."})
    json.dump(meta, open(D.MANIFEST_DIR / "workforce_jobs_dol_indicator_metadata.json", "w", encoding="utf-8"), indent=1)
    json.dump({"domain": "workforce_jobs_dol", "pulled_at": D.now_iso(), "topic": "DOL ETA UI state weekly claims for Nebraska (API); registered apprenticeship is served but not usable for counts (see ledger)", "files": fmeta,
               "total_rows": sum(v["rows"] for v in fmeta.values()), "indicator_ids": len(meta), "rerun": "cd scripts/data-pull/workforce_jobs/dol && python catalog.py && python pull_dol.py probe && python pull_dol.py ui && python pull_dol.py appr && python pull_dol.py meta"},
              open(D.MANIFEST_DIR / "workforce_jobs_dol.json", "w", encoding="utf-8"), indent=1)
    cols = ["measure", "geography_level", "race_group", "first_year", "last_year", "years_without_value", "status", "n_cells", "n_valued", "source", "note"]
    with open(LEDGER, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore"); w.writeheader(); w.writerows(ledger)
    print("metadata ids", len(meta), "ledger rows", len(ledger), fmeta)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    {"probe": cmd_probe, "ui": cmd_ui, "appr": cmd_appr, "meta": cmd_meta}.get(cmd, lambda: print(__doc__))()
