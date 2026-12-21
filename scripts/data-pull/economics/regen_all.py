"""Regenerate every ACS-derived economics/workforce file with the current generator rules (cached raw responses: no API calls
unless a cache file is missing). ONE job at a time, priority order = place, tract, then county/state, ZCTA, ACS1; newest span first.
Writes are atomic (temp + rename). Usage: python regen_all.py <phase>   phases: place | tract | sc | zcta | acs1 | all"""
import subprocess, sys, os, time
here = os.path.dirname(os.path.abspath(__file__)); ph = sys.argv[1]
CORE = ["c23002_labor_force.py", "b17001_poverty.py", "b17001_poverty_child.py", "b19_income.py B19013", "b19_income.py B19301",
        "b19_income.py B19113", "b20017_earnings.py", "b19001_income_distribution.py"]
S = []
def add(scripts, levels, years, ds=None):
    for s in scripts: S.append(f"{s} --levels {levels} --years {years}" + (f" --dataset {ds}" if ds else ""))
def place():
    add(CORE, "place", "2015-2024"); add(["c24010_occupation.py"], "place", "2019-2024"); add(["b19083_gini.py"], "place", "2010-2024")
    add(CORE, "place", "2010-2014"); add(["c24010_occupation.py"], "place", "2010-2018"); add(CORE + ["b19083_gini.py"], "place", "2009")
def tract():
    add(CORE + ["c24010_occupation.py"], "tract", "2020-2024"); add(CORE + ["c24010_occupation.py"], "tract", "2015-2019")
    add(CORE + ["c24010_occupation.py"], "tract", "2010-2014"); add(["b19083_gini.py"], "tract", "2010-2024")
def sc():
    add(CORE, "state,county", "2015-2024"); add(["b19083_gini.py"], "state,county", "2015-2024"); add(["c24010_occupation.py", "b08105_commute.py"], "state,county", "2019-2024")
    add(["b22005_snap.py"], "state,county", "2015-2024"); add(["c24010_occupation.py"], "state,county", "2010-2018")
    add(CORE + ["b19083_gini.py"], "state,county", "2010-2014"); add(CORE + ["b19083_gini.py"], "state,county", "2009")
def zcta():
    for y in range(2024, 2010, -1):
        S.append(f"zcta_all.py --years {y}-{y}")
def acs1():
    for s in CORE[:7]:
        add([s], "state,county", "2015-2025", "acs1"); add([s], "state,county", "2005-2014", "acs1"); add([s], "place", "2005-2025", "acs1")
    for s in ["b19001_income_distribution.py", "c24010_occupation.py", "b19083_gini.py"]:
        add([s], "state,county", "2005-2025", "acs1"); add([s], "place", "2005-2025", "acs1")
{"place": place, "tract": tract, "sc": sc, "zcta": zcta, "acs1": acs1}.get(ph, lambda: [f() for f in (place, tract, sc, zcta, acs1)])()
for i, st in enumerate(S):
    t = time.time()
    r = subprocess.run([sys.executable] + st.split(), cwd=here, capture_output=True, text=True)
    out = [l[-100:] for l in r.stdout.splitlines() if l.startswith("wrote")]
    print(f"[{i+1}/{len(S)}] {st} -> {out or 'NO OUTPUT'} rc={r.returncode} {time.time()-t:.0f}s", flush=True)
    if r.returncode: print(r.stderr[-400:], flush=True)
