"""Which of the requested DOL workforce datasets does the DOL Open Data Portal API actually serve? Keyless: reads the public
catalog (/v4/datasets?limit=1000). Writes out/dol_catalog_findings.json and caches the catalog. Run: python catalog.py"""
import json, re
import dol_api as D

WANT = {
    "wioa_performance": {"label": "WIOA performance (title I adult / dislocated worker / youth, wagner-peyser, by race)", "pattern": r"wioa|workforce innovation|performance accountab|participant annual report|PIRL|ETA.?9169|quarterly performance"},
    "apprenticeship_by_race": {"label": "Registered apprenticeship participants by race (RAPIDS)", "pattern": r"apprentice"},
    "ui_claimant_characteristics_eta203": {"label": "UI claimant characteristics by race/ethnicity (ETA 203)", "pattern": r"\b203\b|claimant characteristics|characteristics of (the )?(unemployment|claimants|insured)|race.{0,30}claimant|claimant.{0,30}(race|ethnic)"},
    "ui_weekly_claims_state": {"label": "UI state weekly claims (ETA 539)", "pattern": r"unemployment insurance state weekly claims|ui_state_weekly"},
    "ui_other": {"label": "Other UI datasets (benefit payments, recipiency, overpayments)", "pattern": r"unemployment insurance|\bUI\b benefit|recipiency|overpayment"},
    "trade_adjustment": {"label": "Trade adjustment assistance petitions", "pattern": r"otaa|trade adjustment|\bTAA\b"},
    "job_corps_youthbuild": {"label": "Job Corps / YouthBuild / reentry grants", "pattern": r"job corps|youthbuild|reentry"},
}


def main():
    cat = D.get_public("/datasets", {"limit": 1000})["datasets"]
    res = {"generated": D.now_iso(), "catalog_size": len(cat), "endpoint": D.BASE + "/datasets?limit=1000", "families": {}}
    for k, w in WANT.items():
        rx = re.compile(w["pattern"], re.I)
        hits = [x for x in cat if rx.search(" ".join([x["name"], x.get("description") or "", x["api_url"], " ".join(x.get("tag_list") or [])]))]
        res["families"][k] = {"label": w["label"], "served_by_api": bool(hits),
                              "datasets": [{"id": x["id"], "agency": x["agency"]["abbr"], "api_url": x["api_url"], "name": x["name"], "frequency": x["frequency"]} for x in hits],
                              "status": "served" if hits else "not published via API"}
    res["catalog_agencies"] = sorted({x["agency"]["abbr"] for x in cat})
    D.write_json(D.OUT / "dol_catalog_findings.json", res)
    for k, f in res["families"].items():
        print(f"{k}: {f['status']} {[(d['id'], d['api_url']) for d in f['datasets']]}")


if __name__ == "__main__":
    main()
