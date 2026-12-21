"""ZCTA x race x indicator x year coverage matrix for the economics/workforce ZCTA files.
For every current Nebraska ZCTA (586): has a published, unsuppressed value | suppressed (by reason) | absent from the API response.
Writes scripts/data-pull/manifests/economics_zcta_coverage.csv (long form) and economics_zcta_coverage_summary.md."""
import csv, glob, json, collections
import _lib as L, _cli

zl = set(_cli.zcta_list()); N = len(zl)
rows_out = []
for f in sorted(glob.glob(str(L.DATA_DIR / "geo_indicators_*_acs5_*zcta_20*.json"))):
    name = L.Path(f).name
    if not (name.startswith("geo_indicators_economics_acs5_") or name.startswith("geo_indicators_workforce_acs5_")):
        continue
    d = json.loads(L.Path(f).read_text(encoding="utf-8"))
    by = collections.defaultdict(lambda: collections.defaultdict(set))
    cnt = collections.defaultdict(collections.Counter)
    for r in d:
        k = (r["indicator_id"], r["race_group"], r["year"])
        by[k]["all"].add(r["geography_id"])
        cnt[k]["published" if r["value"] is not None else (r.get("suppression_reason") or "suppressed")] += 1
    for k, c in sorted(by.items()):
        pub = cnt[k]["published"]
        rows_out.append({"file": name, "indicator_id": k[0], "race_group": k[1], "year": k[2], "zctas_expected": N,
                         "zctas_in_response": len(c["all"] & zl), "published": pub,
                         "small_denominator": cnt[k]["small_denominator"], "high_moe": cnt[k]["high_moe"],
                         "unreliable_small_sample": cnt[k]["unreliable_small_sample"], "zero_population": cnt[k]["zero_population"],
                         "no_estimate_census_null": cnt[k]["no_estimate"],
                         "absent_from_api": N - len(c["all"] & zl)})
out = L.MANIFEST_DIR / "economics_zcta_coverage.csv"
with open(out, "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows_out[0].keys())); w.writeheader(); w.writerows(rows_out)
# summary: per race, per year(2024 + 2019 + 2015), share of ZCTAs with a published value, averaged over indicators
agg = collections.defaultdict(lambda: [0, 0]); absent = collections.Counter()
for r in rows_out:
    a = agg[(r["race_group"], r["year"])]; a[0] += r["published"]; a[1] += r["zctas_expected"]
    absent[r["year"]] += r["absent_from_api"]
lines = ["# Economics/workforce ZCTA coverage (share of the 586 current NE ZCTAs with a published, unsuppressed value; mean over indicators)\n",
         "| race | " + " | ".join(str(y) for y in range(2015, 2025)) + " |", "|---|" + "---|" * 10]
for race in ["all", "white", "black", "hispanic", "asian", "aian", "nhpi", "multiracial", "other"]:
    lines.append(f"| {race} | " + " | ".join(f"{100*agg[(race,y)][0]/agg[(race,y)][1]:.0f}%" if agg[(race, y)][1] else "-" for y in range(2015, 2025)) + " |")
lines.append("\nZCTA rows absent from the API response (ZCTA not published that vintage), summed over indicator x race: " + json.dumps(dict(sorted(absent.items()))))
(L.MANIFEST_DIR / "economics_zcta_coverage_summary.md").write_text("\n".join(lines), encoding="utf-8")
print("\n".join(lines))
