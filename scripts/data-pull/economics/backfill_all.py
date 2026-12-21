"""Gap back-fill (additive files only, named with their own year span): older vintages and levels the source publishes.
Usage: python backfill_all.py sc|place|tract|zcta|acs1   (each group runs its steps sequentially; run groups in parallel)
 sc    state+county ACS5 2010-2014 (all tables) and occupation 2010-2018
 place places ACS5 2010-2014 (all tables), occupation 2010-2018, Gini 2010-2024
 tract tracts ACS5 2010-2014 and 2015-2019 (2010 boundaries), Gini 2010-2024
 zcta  ZCTAs ACS5 2010-2014 (per-year files), occupation 2010-2018
 acs1  ACS 1-year state/county(>=65k)/place(>=65k): all tables 2005-2014 (state/county) and places 2005-2025, plus occupation/income distribution/Gini"""
import subprocess, sys, os
here = os.path.dirname(os.path.abspath(__file__)); g = sys.argv[1]
CORE = ["c23002_labor_force.py", "b17001_poverty.py", "b17001_poverty_child.py", "b19_income.py B19013", "b19_income.py B19301",
        "b19_income.py B19113", "b20017_earnings.py", "b19001_income_distribution.py"]
steps = []
if g == "sc":
    steps += [f"{s} --levels state,county --years 2010-2014" for s in CORE + ["b19083_gini.py"]]
    steps += ["c24010_occupation.py --levels state,county --years 2010-2018"]
elif g == "place":
    steps += [f"{s} --levels place --years 2010-2014" for s in CORE]
    steps += ["c24010_occupation.py --levels place --years 2010-2018", "b19083_gini.py --levels place --years 2010-2024"]
elif g == "tract":
    for span in ("2010-2014", "2015-2019"):
        steps += [f"{s} --levels tract --years {span}" for s in CORE + ["c24010_occupation.py"]]
    steps += ["b19083_gini.py --levels tract --years 2010-2024"]
elif g == "y2009":
    # ACS 5-year 2009 vintage (2005-2009) is the first the API publishes for these tables (occupation/SNAP start 2010; ZCTA starts 2011)
    for lv in ("state,county", "place", "tract"):
        steps += [f"{s} --levels {lv} --years 2009" for s in CORE + ["b19083_gini.py"]]
elif g == "zcta":
    steps += ["zcta_all.py --years 2010-2014", "zcta_all.py --years 2015-2018 --only occupation"]
elif g == "acs1":
    # existing 2015-2025 state/county ACS1 files cover the first 7 tables: back-fill 2005-2014 only (no overlapping years -> no duplicate keys)
    for s_ in CORE[:7]:
        steps += [f"{s_} --levels state,county --years 2005-2014 --dataset acs1", f"{s_} --levels place --years 2005-2025 --dataset acs1"]
    for s_ in ["b19001_income_distribution.py", "c24010_occupation.py", "b19083_gini.py"]:
        steps += [f"{s_} --levels state,county --years 2005-2025 --dataset acs1", f"{s_} --levels place --years 2005-2025 --dataset acs1"]
for st in steps:
    r = subprocess.run([sys.executable] + st.split(), cwd=here, capture_output=True, text=True)
    out = [l[-110:] for l in r.stdout.splitlines() if l.startswith("wrote")]
    print(st, out or "NO OUTPUT", "rc", r.returncode, flush=True)
    if r.returncode: print(r.stderr[-300:], flush=True)
