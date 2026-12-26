"""NCES CCD state ACGR (4-year adjusted cohort graduation rate) by race/ethnicity, Nebraska, school years 2012-13 .. 2019-20.
Source: https://nces.ed.gov/ccd/tables/ACGR_RE_*.xlsx (NCES Table 1 'Public high school 4-year ACGR by race/ethnicity', from EDFacts files 150/151). Open files.
Reads the xlsx files from the scratch dir (downloaded by the caller), writes the package. Run: python -I nces_acgr_history.py <xlsx_dir>"""
import json, os, sys, openpyxl
SRC_DIR = sys.argv[1]
OUT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\stat-apidata-fixdata\nces_acgr_state_race_history'
# column offsets in the Nebraska row (after the state name cell): per school year, name -> index in row (0 = state name column)
MAP = {
 '2012-13': {'all': 2, 'aian': 3, 'asian_pi': 4, 'hispanic': 6, 'black': 7, 'white': 8},
 '2013-14': {'all': 2, 'aian': 3, 'asian_pi': 5, 'hispanic': 6, 'black': 7, 'white': 8},
 '2014-15': {'all': 2, 'aian': 3, 'asian_pi': 5, 'hispanic': 6, 'black': 7, 'white': 8},
 '2015-16': {'all': 2, 'aian': 3, 'asian_pi': 5, 'asian': 6, 'nhpi': 7, 'hispanic': 9, 'black': 10, 'white': 11, 'multiracial': 12},
 '2016-17': {'all': 1, 'aian': 2, 'asian_pi': 4, 'asian': 5, 'nhpi': 6, 'hispanic': 8, 'black': 9, 'white': 10, 'multiracial': 11},
 '2017-18': {'all': 2, 'aian': 3, 'asian_pi': 5, 'asian': 6, 'nhpi': 7, 'hispanic': 9, 'black': 10, 'white': 11, 'multiracial': 12},
 '2018-19': {'all': 2, 'aian': 3, 'asian_pi': 5, 'asian': 6, 'nhpi': 7, 'hispanic': 9, 'black': 10, 'white': 11, 'multiracial': 12},
 '2019-20': {'all': 2, 'aian': 3, 'asian_pi': 5, 'asian': 6, 'nhpi': 7, 'hispanic': 9, 'black': 10, 'white': 11, 'multiracial': 12},
}
LAB = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American', 'aian': 'Native American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other'}
SRC = 'NCES Common Core of Data, Table 1: Public high school 4-year adjusted cohort graduation rate (ACGR) by race/ethnicity, states (EDFacts); race excludes Hispanic ethnicity'
rows, opt, raw = [], [], {}
for sy, m in MAP.items():
    ws = openpyxl.load_workbook(os.path.join(SRC_DIR, sy + '.xlsx'), data_only=True).worksheets[0]
    ne = None
    for r in ws.iter_rows(values_only=True):
        if r[0] and str(r[0]).strip().startswith('Nebraska'):
            ne = list(r); break
    assert ne, sy
    # 2016-17 file has the state name in col 0 and the total in col 1 (no spacer)
    year = int('20' + sy[-2:])
    raw[sy] = [None if c is None else str(c) for c in ne[:14]]
    for g, idx in m.items():
        v = ne[idx] if idx < len(ne) else None
        out_g = 'asian' if g == 'asian_pi' else g
        base = dict(indicator_id='education.graduation_4yr_cohort_race', indicator='Four-year cohort graduation rate', domain='education', geography_level='state', geography_id='31', geography_name='Nebraska',
                    race_group=out_g, raceth_label=LAB[out_g], year=year, period=sy, unit='percent', numerator=None, denominator=None, moe=None, source=SRC, vintage=sy, pulled_by='stat-apidata-fixdata')
        try:
            val = float(v); sup = False
        except (TypeError, ValueError):
            val = None; sup = True
        flag = 'nces_state_acgr_table_not_nde_cohort_file;small_groups_published_rounded_to_whole_percent' if g != 'asian_pi' else 'nces_asian_pacific_islander_combined_not_asian_alone;nces_state_acgr_table'
        d = dict(base, value=val, suppressed=sup, suppression_reason=(('published_as_range_or_suppressed:' + str(v)) if sup else None), quality_flag=flag)
        if sup and v is None: continue  # blank cell: not published for this group-year
        (opt if g == 'asian_pi' else rows).append(d)
os.makedirs(OUT, exist_ok=True)
json.dump(rows, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1)
json.dump(opt, open(os.path.join(OUT, 'rows_optional_asian_pi_combined.json'), 'w'), indent=1)
json.dump(raw, open(os.path.join(OUT, 'source_nebraska_rows_raw.json'), 'w'), indent=1)
print(len(rows), len(opt))
