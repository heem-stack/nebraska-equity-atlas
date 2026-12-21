"""Reproduce every economics/workforce data file (idempotent; raw responses cached in scripts/data-pull/.cache/economics).
Requires CENSUS_API_KEY in the environment or .env.local (never printed).
Usage: python scripts/data-pull/economics/run_all.py [--skip-zcta] [--skip-validate]"""
import subprocess, sys, os
here = os.path.dirname(os.path.abspath(__file__))
py = sys.executable
steps = []
for s in ("c23002_labor_force.py", "b17001_poverty.py", "b17001_poverty_child.py", "b19_income.py B19013", "b19_income.py B19301",
          "b19_income.py B19113", "b20017_earnings.py", "b22005_snap.py"):
    steps.append(f"{s} --levels state,county --years 2015-2024")
for s in ("c24010_occupation.py", "b08105_commute.py"):
    steps.append(f"{s} --levels state,county --years 2019-2024")
for s_ in ("c23002_labor_force.py", "b17001_poverty.py", "b17001_poverty_child.py", "b19_income.py B19013", "b19_income.py B19301",
           "b19_income.py B19113", "b20017_earnings.py"):
    steps.append(f"{s_} --levels state,county --years 2015-2025 --dataset acs1")   # ACS 1-year: areas 65k+ only (state, Douglas, Lancaster, Sarpy)
if "--skip-zcta" not in sys.argv:
    steps.append("zcta_all.py --years 2015-2024")
steps += ["saipe_poverty_income.py --years 2015-2024", "cbp_nonemployer_business.py --years 2015-2024", "abs_business_ownership.py",
          "qwi_race_workforce.py --years 2015-2025", "qwi_industry_race.py --years 2015-2017", "qwi_industry_race.py --years 2018-2020",
          "qwi_industry_race.py --years 2021-2023", "qwi_industry_race.py --years 2024-2025", "place_tract_all.py place", "place_tract_all.py tract",
          "b19001_income_distribution.py --levels state,county --years 2015-2024", "b19083_gini.py --levels state,county --years 2015-2024",
          "build_manifest.py", "zcta_coverage.py"]
if "--skip-validate" not in sys.argv:
    steps += ["validate_economics.py", "validate_other_sources.py"]
for st in steps:
    print("==", st, flush=True)
    r = subprocess.run([py] + st.split(), cwd=here, capture_output=True, text=True)
    out = [l for l in (r.stdout + r.stderr).splitlines() if l.startswith(("wrote", "===", "  spot", "TOTAL", "duplicate")) or "rror" in l or "Trace" in l]
    print("\n".join(out[-8:]), flush=True)
    if r.returncode:
        print("FAILED", st, flush=True)
