"""Run every pull_*.py in sequence (idempotent: HTTP responses are cached, so reruns are cheap).
Usage: python run_all.py [--years 2015,...] [--geos state,county,place,zcta] [only_spec ...]"""
import argparse, os, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, here)
import specs
ap = argparse.ArgumentParser(); ap.add_argument('--years'); ap.add_argument('--geos'); ap.add_argument('only', nargs='*')
a = ap.parse_args()
for k in (a.only or specs.SPECS):
    cmd = [sys.executable, '-I', os.path.join(here, f'pull_{k}.py')]
    if a.years: cmd += ['--years', a.years]
    if a.geos: cmd += ['--geos', a.geos]
    r = subprocess.run(cmd)
    if r.returncode: print('FAILED', k, r.returncode, flush=True)
