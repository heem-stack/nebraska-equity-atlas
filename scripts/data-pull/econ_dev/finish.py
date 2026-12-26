"""Enriches the topic-econ-dev indicator-metadata manifests from the staged files (first/last year, geographies, race groups, row counts, reliability note, kind, sub_topic)
so stat-datawriter's registry builder has everything in one place. Idempotent; reads staged files, never network."""
import collections, json, sys
import common as K

KEYS = ["cbp", "cbp_zip", "cbp_sector", "nonemp", "abs", "abs_detail", "abs_characteristics", "abs_owner", "sbo", "sbo_detail", "ecn", "bds", "bfs", "susb"]
REL = {
    "cbp": "Census noise infusion (quality_flag noise_* shows the band); cells flagged D or S are withheld (null + reason); employment size range in value_band when published.",
    "cbp_zip": "Census noise infusion; ZIPs absent from the source have no published establishments (not zero); withheld cells null with reason.",
    "cbp_sector": "Census noise infusion; sector cells flagged D or S are withheld (null + reason); employment size range in value_band.",
    "nonemp": "Census noise infusion; a county x sector cell Census does not publish has no row in the source (recorded as not published, never zero).",
    "abs": "Relative standard errors of employer firms, employees, payroll and receipts (ABS fields FIRMPDEMP_S, EMP_S, PAYANN_S, RCPPDEMP_S) carried as rse_percent and a 90% moe; shares carry numerator and denominator; flagged cells (S, D, X, N) are null with reason; nonemployer (NES-D) cells have no published RSE (administrative records), so they are complete counts with no margin.",
    "abs_detail": "Same as abs: RSE and 90% moe for employer firms, employees and receipts; flagged cells null with reason; NES-D cells have no published RSE.",
    "abs_owner": "RSE and 90% moe for employer firms, employees and receipts (FIRMPDEMP_S, EMP_S, RCPPDEMP_S); flagged cells null with reason; NES-D cells have no published RSE.", "abs_characteristics": "RSE (counts) and 90% moe (percents, from the Census standard error) carried; All-race total only.",
    "sbo": "Relative standard errors carried as rse_percent and a 90% moe; flagged cells null; ASE has no flag columns (zero for an unpublished group is treated as not published only when null).",
    "sbo_detail": "Relative standard errors carried; flagged cells null.",
    "ecn": "Economic Census is a complete census of establishments (no sampling error) with disclosure suppression; cells the Census does not return are not published (never zero).",
    "bds": "BDS counts are administrative aggregates (no sampling error); county cells carry noise protection and D cells are withheld (null). Rates carry numerator (published counts) and the published DHS denominator (establishment rates: mean of the published establishment counts of t-1 and t) wherever those reproduce the published rate within 0.06 points; a county cell whose noised counts do not reproduce it carries no counts.",
    "bfs": "Counts of applications and formations (administrative); latest year only as same-months series; no sampling error.",
    "susb": "Census noise infusion (flag G/H/J in the source file); firms operating in several states are counted in each state.",
}
SUB = {"business_counts": "Business counts and payroll", "business_by_industry": "Business by industry", "business_by_size": "Business by firm size", "business_ownership": "Business ownership by race",
       "business_ownership_by_industry": "Business ownership by industry", "business_ownership_by_size": "Business ownership by firm size", "business_dynamics": "Business dynamics",
       "business_formation": "Business formation", "business_characteristics": "Business characteristics", "owner_characteristics": "Owner characteristics"}


def kind(ind, unit):
    if unit == "percent":
        return "share" if "share" in ind else "rate"
    return "amount" if unit == "usd" else "count"


def run():
    summary = {}
    for k in KEYS:
        mf = K.MANIFESTS / f"econ_dev_{k}.json"
        mmf = K.MANIFESTS / f"econ_dev_{k}_indicator_metadata.json"
        if not mf.exists() or not mmf.exists():
            print("skip", k); continue
        man = json.loads(mf.read_text(encoding="utf-8"))
        meta = json.loads(mmf.read_text(encoding="utf-8"))
        agg = collections.defaultdict(lambda: {"years": set(), "levels": set(), "races": set(), "rows": 0, "sup": 0, "sources": set()})
        for e in man["entries"]:
            for r in json.loads((K.DATA / e["output_file"]).read_text(encoding="utf-8")):
                a = agg[r["indicator_id"]]
                a["years"].add(r["year"]); a["levels"].add(r["geography_level"]); a["races"].add(r["race_group"]); a["rows"] += 1
                a["sup"] += 1 if r["suppressed"] else 0; a["sources"].add(r["source"].split("-")[0])
        for ind, m in meta.items():
            a = agg.get(ind)
            if not a:
                continue
            ys = sorted(a["years"])
            m.update({"kind": kind(ind, m["unit"]), "sub_topic": SUB.get(m.get("subtopic"), m.get("subtopic")), "pooled": False,
                      "vintage": f"{ys[0]}-{ys[-1]}" if ys[0] != ys[-1] else str(ys[0]), "first_year": ys[0], "last_year": ys[-1],
                      "years_missing_within_range": sorted(set(range(ys[0], ys[-1] + 1)) - set(ys)), "geographies": sorted(a["levels"]), "race_groups": sorted(a["races"]),
                      "rows": a["rows"], "suppressed_rows": a["sup"], "reliability_note": REL[k], "topic_session": "topic-econ-dev",
                      "race_basis_rule": "owner_race_overlapping" if m.get("race_basis") == "owner_race_any_ethnicity" else None})
            if m["race_basis_rule"] is None:
                m.pop("race_basis_rule")
        mmf.write_text(json.dumps(meta, indent=1), encoding="utf-8")
        summary[k] = {"ids": len(meta), "rows": sum(a["rows"] for a in agg.values())}
    print(json.dumps(summary))


if __name__ == "__main__":
    run()
