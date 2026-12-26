"""Download the public LEHD QWI CSV files for Nebraska (release R2026Q4) used by the INDEPENDENT verification path (verify_qwi.py).
rh = race x ethnicity, sa = sex x age x education; gs = state, gc = county; ns = NAICS sector (the files include the all-industry rows), oslp = all ownership.
Stored in the shared source-cache (checked first; temp then rename). One file at a time."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
B = 'https://lehd.ces.census.gov/data/qwi/latest_release/ne/'
FILES = ['qwi_ne_rh_f_gs_ns_oslp_u.csv.gz', 'qwi_ne_sa_f_gs_ns_oslp_u.csv.gz', 'qwi_ne_rh_f_gc_ns_oslp_u.csv.gz', 'qwi_ne_sa_f_gc_ns_oslp_u.csv.gz', 'version_qwi.txt']
if __name__ == '__main__':
    C.MIN_INTERVAL = 2.0
    for f in FILES:
        print(f, C.public_file(B + f, f, shared=('lehd-qwi-ne', 'R2026Q4')), flush=True)
