"""Build manifests/workforce_jobs_acs.json + workforce_jobs_acs_indicator_metadata.json and the coverage ledger from the staged files.

Reads only this topic's staged files (geo_indicators_workforce_acs_*.json). Re-runnable. Also checks label collisions against the
site registry (a new id must not reuse the label of another id)."""
import collections, glob, json, os, sys
import common as c
import specs as SP

OUT_MANIFEST = c.MANIFESTS / "workforce_jobs_acs.json"
OUT_META = c.MANIFESTS / "workforce_jobs_acs_indicator_metadata.json"
LEDGER = os.environ.get("LEDGER", r"C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\coverage-ledger-workforce-jobs-acs.csv")
SUBTOPIC = {"commute": "commute", "ftyr": "work_experience", "industry": "industry", "class": "class_of_worker", "workstatus": "work_status", "insurance": "work_status", "labor": "labor_force"}


def ledger_note(i, lvl, missing, extends):
    base = i[:-4] if i.endswith("_1yr") else i
    n = []
    if extends and not i.endswith("_1yr"): n.append("extends an existing id: years not listed here are already served by the registered files (cells present in both were compared: identical)")
    if lvl == "zcta" and 2010 in missing: n.append("ACS 5-year 2010 (2006-2010) publishes no ZCTA tables")
    if base in ("wf_acs_employed_uninsured_share", "wf_acs_employment_rate_with_disability", "wf_acs_employment_rate_no_disability") and (2010 in missing or 2011 in missing): n.append("source table (B27011 / C18120) not published before the 2012 5-year vintage")
    if i.endswith("_1yr") and 2020 in missing: n.append("no standard 2020 ACS 1-year release")
    return "; ".join(n)


def main():
    specs = SP.build_specs()
    by_id = {s["id"]: s for s in specs}
    files = sorted(glob.glob(str(c.DATA / "geo_indicators_workforce_acs_*.json")))
    cov = collections.defaultdict(lambda: dict(rows=0, valued=0, years=set(), levels=set(), races=set(), files=set()))
    cells = collections.defaultdict(lambda: dict(valued=0, suppressed=0, years=set(), reasons=collections.Counter()))
    fmeta = {}
    for f in files:
        name = os.path.basename(f)
        rows = json.load(open(f, encoding="utf-8"))
        fmeta[name] = dict(rows=len(rows), bytes=os.path.getsize(f))
        for r in rows:
            i = r["indicator_id"]; k = cov[i]
            k["rows"] += 1; k["valued"] += r["value"] is not None
            k["years"].add(r["year"]); k["levels"].add(r["geography_level"]); k["races"].add(r["race_group"]); k["files"].add(name)
            cc = cells[(i, r["geography_level"], r["race_group"])]
            if r["value"] is not None: cc["valued"] += 1
            else: cc["suppressed"] += 1; cc["reasons"][r.get("suppression_reason")] += 1
            cc["years"].add(r["year"])
    meta = {}
    for i, k in sorted(cov.items()):
        one = i.endswith("_1yr"); base = i[:-4] if one else i
        s = by_id[base]
        iterated = any(st["iter"] for st in s["sets"])
        bname, bnote = s["race_basis"]
        meta[i] = {
            "label": s["label"] + (" (ACS 1-year)" if one else ""), "domain": s["domain"], "subtopic": "workforce_acs_" + SUBTOPIC[s["family"]],
            "unit": "percent", "kind": "share", "decimals": 1, "direction": s["direction"], "comparableAcrossRaces": bool(iterated),
            "definition": s["definition"] + (" ACS 1-year estimate: single survey year, published only for the state, counties and places with 65,000 or more residents; no standard 2020 release." if one else ""),
            "source": (SP.SRC1 if one else SP.SRC5) + f" (tables {s['source_tables']})",
            "vintage": ("ACS 1-year " if one else "ACS 5-year ") + f"{min(k['years'])}-{max(k['years'])}",
            "per": s["per"], "unitLabel": "percent", "race_basis": bname, "race_basis_note": bnote,
            "estimate_type": "survey estimate with margin of error (90%)", "precision_basis": "moe", "measureType": "share",
            "extends_existing_id": bool(s["existing"]),
            "files": sorted(k["files"]),
            "coverage": dict(rows=k["rows"], valued_rows=k["valued"], years=[min(k["years"]), max(k["years"])], geography_levels=sorted(k["levels"]), race_groups=sorted(k["races"])),
        }
    c.write_json(OUT_META, meta)
    json.dump(meta, open(OUT_META, "w", encoding="utf-8"), indent=1)
    entries = []
    for name, m in fmeta.items():
        ids = sorted({i for i, k in cov.items() if name in k["files"]})
        entries.append(dict(output_file=name, source="U.S. Census Bureau ACS (api.census.gov group() calls)", tables=sorted({by_id[i[:-4] if i.endswith('_1yr') else i]['source_tables'] for i in ids}),
                            indicators=ids, row_count=m["rows"], script="scripts/data-pull/workforce_jobs/acs/pull.py", pulled_at=c.now_iso(),
                            note="topic-workforce-jobs ACS pull; suppressed small-area rows live in the _suppressed companion files"))
    json.dump({"domain": "workforce_jobs_acs", "topic": "Workforce and jobs: ACS employment, industry, class of worker, commuting, earnings structure", "entries": entries, "updated_at": c.now_iso()},
              open(OUT_MANIFEST, "w", encoding="utf-8"), indent=1)
    # ---- label collisions vs the registry
    reg = json.load(open(c.DATA / "indicator_registry.json", encoding="utf-8"))["indicators"]
    lab = collections.defaultdict(set)
    for i, v in reg.items(): lab[(v.get("label") or "").strip().lower()].add(i)
    coll = [(i, m["label"], sorted(lab.get(m["label"].strip().lower(), set()) - {i, i[:-4]})) for i, m in meta.items() if lab.get(m["label"].strip().lower(), set()) - {i, i[:-4] if i.endswith('_1yr') else i}]
    print("label collisions vs registry:", coll)
    # ---- ledger
    import csv
    with open(LEDGER, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["indicator_id", "measure_label", "geography_level", "race_group", "status", "first_year", "last_year", "years_with_values", "years_missing_in_range", "n_valued_cells", "n_suppressed_cells", "suppression_reasons", "source", "note"])
        for (i, lvl, race), cc in sorted(cells.items()):
            one = i.endswith("_1yr"); yrs = sorted(cc["years"])
            rng = [y for y in range(2010, 2026) if (y != 2020 or not one) and (y <= 2024 or one)]
            missing = [y for y in rng if y not in cc["years"]]
            status = "loaded" if cc["valued"] and not missing else ("partially loaded" if cc["valued"] else "suppressed")
            w.writerow([i, meta[i]["label"], lvl, race, status, yrs[0], yrs[-1], len(yrs), " ".join(map(str, missing)), cc["valued"], cc["suppressed"],
                        ";".join(f"{k}:{v}" for k, v in cc["reasons"].items()), meta[i]["source"][:60], ledger_note(i, lvl, missing, meta[i]["extends_existing_id"])])
    tot = sum(m["rows"] for m in fmeta.values())
    print("files", len(fmeta), "rows", tot, "ids", len(meta)); json.dump(fmeta, open(c.SCRATCH / "staged_files.json", "w"), indent=1)


if __name__ == "__main__":
    main()
