"""All economics/workforce ACS tables at place (cities/villages/CDPs) and census tract level.
Place: 2015-2024 (compact: all-null cells omitted). Tract: 2020-2024 (2020 tract boundaries; compact).
Usage: python place_tract_all.py place|tract"""
import subprocess, sys, os
here = os.path.dirname(os.path.abspath(__file__))
level = sys.argv[1]
years = "2015-2024" if level == "place" else "2020-2024"
for st in ("c23002_labor_force.py", "b17001_poverty.py", "b17001_poverty_child.py", "b19_income.py B19013", "b19_income.py B19301",
           "b19_income.py B19113", "b20017_earnings.py", "b19001_income_distribution.py", "c24010_occupation.py"):
    y = years if st != "c24010_occupation.py" else ("2019-2024" if level == "place" else "2020-2024")
    r = subprocess.run([sys.executable] + st.split() + ["--levels", level, "--years", y], cwd=here, capture_output=True, text=True)
    print(st, [l[-95:] for l in r.stdout.splitlines() if l.startswith("wrote")], r.returncode, flush=True)
    if r.returncode: print(r.stderr[-400:], flush=True)
