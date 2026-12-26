"""Independent checks of the staged LAUS / CES values (different source path where one exists).
1. FRED (St. Louis Fed, which republishes the BLS series; fredgraph.csv download links, no key) vs the staged BLS-API values:
   NEURN = Nebraska unemployment rate, not seasonally adjusted (LAUS) -> bls_laus_unemployment_rate_monthly (state);
   NENA  = Nebraska total nonfarm employment, seasonally adjusted, thousands (CES) -> bls_ces_total_nonfarm_employment_monthly.
2. Annual recomputation: staged state annual rate vs the rate recomputed from unemployed / labor force; staged annual = mean of staged months.
3. County annual values 2015-2024 vs the previously staged file geo_indicators_economics_bls_laus_state_county_2015_2025.json (same ids).
Writes out/verify_laus_ces.json"""
import csv, io, json
from pathlib import Path
import common as C

OUT = Path(__file__).parent / "out"


def fred(sid):
    rows = C.cached_csv(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}", f"fred_{sid}.csv", host="fred.stlouisfed.org", min_interval=1.0)
    return {r["observation_date"][:7]: (None if r[sid] in (".", "") else float(r[sid])) for r in rows}


def load(fn):
    return json.loads((C.DATA_DIR / fn).read_text(encoding="utf-8"))


res = {}
mon = load("geo_indicators_workforce_bls_laus_monthly_2010_2026.json")
f = fred("NEURN")
st = {r["period"]: r["value"] for r in mon if r["indicator_id"] == "bls_laus_unemployment_rate_monthly" and r["geography_level"] == "state"}
cmp_ = [(p, v, f.get(p)) for p, v in st.items() if v is not None]
ok = sum(1 for p, v, g in cmp_ if g is not None and abs(v - g) < 1e-9)
res["laus_state_rate_monthly_vs_FRED_NEURN"] = {"compared": len(cmp_), "agree": ok, "disagree": [(p, v, g) for p, v, g in cmp_ if g is None or abs(v - g) > 1e-9][:10]}
ces = load("geo_indicators_workforce_bls_ces_jolts_state_2010_2026.json")
f2 = fred("NENA")
cs = {r["period"]: r["value"] for r in ces if r["indicator_id"] == "bls_ces_total_nonfarm_employment_monthly"}
cmp2 = [(p, v, f2.get(p)) for p, v in cs.items() if v is not None]
ok2 = sum(1 for p, v, g in cmp2 if g is not None and abs(v - round(g * 1000)) < 1e-9)
res["ces_total_nonfarm_monthly_vs_FRED_NENA"] = {"compared": len(cmp2), "agree": ok2, "disagree": [(p, v, g) for p, v, g in cmp2 if g is None or abs(v - round(g * 1000)) > 1e-9][:10]}
ann = load("geo_indicators_workforce_bls_laus_annual_2010_2026.json")
old = {(r["indicator_id"], r["geography_id"], r["year"]): r["value"] for r in json.loads((C.DATA_DIR / "geo_indicators_economics_bls_laus_state_county_2015_2025.json").read_text(encoding="utf-8"))}
n = same = 0; diffs = []
for r in ann:
    k = (r["indicator_id"], r["geography_id"], r["year"])
    if k in old and old[k] is not None and r["value"] is not None:
        n += 1
        if abs(old[k] - r["value"]) < 1e-9: same += 1
        else: diffs.append((k, old[k], r["value"]))
res["annual_vs_previous_file_2015_2025"] = {"compared": n, "agree": same, "county_diffs": [d for d in diffs if d[0][1] != "31"][:10], "state_diffs_n": sum(1 for d in diffs if d[0][1] == "31"),
                                              "state_diffs_examples": [d for d in diffs if d[0][1] == "31"][:6]}
# annual = mean of months (state rate recomputed from unemployed/labor force)
un = {r["year"]: r["value"] for r in ann if r["indicator_id"] == "bls_laus_unemployed" and r["geography_level"] == "state" and r["value"] is not None}
lf = {r["year"]: r["value"] for r in ann if r["indicator_id"] == "bls_laus_labor_force" and r["geography_level"] == "state" and r["value"] is not None}
rt = {r["year"]: r["value"] for r in ann if r["indicator_id"] == "bls_laus_unemployment_rate" and r["geography_level"] == "state" and r["value"] is not None}
res["state_annual_rate_recomputed"] = {"years": sorted(rt), "max_abs_diff": max(abs(rt[y] - round(100 * un[y] / lf[y], 1)) for y in rt)}
(OUT / "verify_laus_ces.json").write_text(json.dumps(res, indent=1), encoding="utf-8")
print(json.dumps(res, indent=1))
