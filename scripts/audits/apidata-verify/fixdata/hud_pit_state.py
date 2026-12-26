"""Package hud_pit_state: HUD AHAR Part 1 PIT counts, Nebraska (state), cells published but not served.
Usage: python -I hud_pit_state.py <out_dir>. Source: huduser.gov/portal/sites/default/files/xls/2007-2025-PIT-Counts-by-State.xlsb (cached hud_dl/). Needs pyxlsb."""
import json, os, sys
from pyxlsb import open_workbook
OUT = sys.argv[1]
XL = 'C:/Users/meeha/gate-scratch/stat-verify/stat-apidata/hud_dl/2007-2025-PIT-Counts-by-State.xlsb'
URL = 'https://www.huduser.gov/portal/sites/default/files/xls/2007-2025-PIT-Counts-by-State.xlsb'
wb = open_workbook(XL)
data = {}
for sh in wb.sheets[:19]:
    with wb.get_sheet(sh) as s:
        rows = [[c.v for c in r] for r in s.rows()]
    hdr = [str(h).strip() if h is not None else '' for h in rows[0]]
    ne = [r for r in rows if r and r[0] == 'NE'][0]
    data[int(sh)] = {h: v for h, v in zip(hdr, ne)}
# served (verified earlier from shards): nea_housing_homeless_pit homeless_count black/white 2015-2025, homeless_total all 2015-2025, 2025 homeless_total by race ('Only' columns); nea_sj_pit_homelessness_count 2015-2024
def col(y, *names):
    d = data[y]
    for n in names:
        if n in d and d[n] is not None: return d[n]
    return None
RACECOLS = {  # slug -> candidate columns (race, any ethnicity)
 'black': ['Overall Homeless - Black or African American', 'Overall Homeless - Black, African American, or African'],
 'white': ['Overall Homeless - White'],
 'asian': ['Overall Homeless - Asian', 'Overall Homeless - Asian or Asian American'],
 'aian': ['Overall Homeless - American Indian or Alaska Native', 'Overall Homeless - American Indian, Alaska Native, or Indigenous'],
 'nhpi': ['Overall Homeless - Native Hawaiian or Other Pacific Islander'],
 'multiracial': ['Overall Homeless - Multiple Races', 'Overall Homeless - Multi-Racial'],
 'hispanic': ['Overall Homeless - Hispanic/Latina/o'],
}
ONLY = {  # 'Only' = single race, non-Hispanic (2024-2025 file format)
 'black': 'Overall Homeless - Black, African American, or African Only', 'white': 'Overall Homeless - White Only', 'asian': 'Overall Homeless - Asian or Asian American Only',
 'aian': 'Overall Homeless - American Indian, Alaska Native, or Indigenous Only', 'nhpi': 'Overall Homeless - Native Hawaiian or Other Pacific Islander Only',
 'multiracial': 'Overall Homeless - Multi-Racial Only', 'hispanic': 'Overall Homeless - Hispanic/Latina/o Only'}
LAB = {'all': 'All', 'white': 'White', 'black': 'Black', 'hispanic': 'Latino', 'asian': 'Asian American', 'aian': 'Native American', 'nhpi': 'Pacific Islander', 'multiracial': 'Mixed/other'}
SRC = 'HUD AHAR Part 1, Point-in-Time counts by State (2007-2025-PIT-Counts-by-State.xlsb)'
def row(iid, label, race, y, v, meas, flag):
    return {'indicator_id': iid, 'indicator': label, 'domain': 'housing', 'geography_level': 'state', 'geography_id': '31', 'geography_name': 'Nebraska',
            'race_group': race, 'raceth_label': LAB[race], 'year': y, 'period': str(y), 'value': float(v), 'unit': 'count', 'numerator': None, 'denominator': None, 'moe': None,
            'suppressed': False, 'suppression_reason': None, 'quality_flag': flag, 'source': SRC, 'vintage': f'HUD PIT {y} (count night: last 10 days of January {y}); AHAR Part 1 {max(data)} edition file',
            'pulled_by': 'stat-apidata-fixdata', 'measure': meas, 'source_url': URL}
out = []
OVL = 'hud_race_categories_include_hispanic_overlap_do_not_sum_across_groups'
# 1) all-race totals 2010-2014 (race breakdown not published before 2015)
for y in range(2010, 2015):
    v = col(y, 'Overall Homeless')
    out.append(row('nea_housing_homeless_pit', 'Homelessness (PIT)', 'all', y, v, 'homeless_total', 'hud_pit_total_only_no_race_breakdown_published_before_2015'))
    out.append(row('nea_sj_pit_homelessness_count', 'Point-in-Time Homelessness', 'all', y, v, 'pit_homeless_count', 'hud_pit_total_only_no_race_breakdown_published_before_2015'))
# 2) 2025 sj count
out.append(row('nea_sj_pit_homelessness_count', 'Point-in-Time Homelessness', 'all', 2025, col(2025, 'Overall Homeless'), 'pit_homeless_count', None))
# 3) race counts (any ethnicity) not served: asian/aian/nhpi/multiracial/hispanic 2015-2025; black/white are served 2015-2025
for y in range(2015, 2026):
    for slug in ('aian', 'asian', 'nhpi', 'multiracial', 'hispanic'):
        v = col(y, *[c for c in RACECOLS[slug]] + [c + ' ' for c in RACECOLS[slug]])
        if v is None: continue
        out.append(row('nea_housing_homeless_pit', 'Homelessness (PIT)', slug, y, v, 'homeless_count', OVL))
# 4) 2024 single-race non-Hispanic 'Only' counts (served for 2025 only as homeless_total)
for slug, c in ONLY.items():
    v = data[2024].get(c)
    if v is not None: out.append(row('nea_housing_homeless_pit', 'Homelessness (PIT)', slug, 2024, v, 'homeless_total', 'hud_single_race_only_non_hispanic'))
# validation vs served
served_all = {2015: 2744, 2016: 2754, 2017: 2501, 2018: 2421, 2019: 2365, 2020: 2404, 2021: 1935, 2022: 2246, 2023: 2462, 2024: 2720, 2025: 2656}
served_black = {2015: 586, 2016: 570, 2017: 579, 2018: 599, 2019: 546, 2020: 543, 2021: 430, 2022: 499, 2023: 528, 2024: 630, 2025: 650}
served_white = {2015: 1831, 2016: 1858, 2017: 1664, 2018: 1585, 2019: 1580, 2020: 1588, 2021: 1271, 2022: 1479, 2023: 1585, 2024: 1657, 2025: 1551}
chk = []
for y in range(2015, 2026):
    chk.append((y, 'all', served_all[y], col(y, 'Overall Homeless')))
    chk.append((y, 'black', served_black[y], col(y, *RACECOLS['black'] + [c + ' ' for c in RACECOLS['black']])))
    chk.append((y, 'white', served_white[y], col(y, 'Overall Homeless - White', 'Overall Homeless - White ')))
bad = [c for c in chk if c[2] != c[3]]
keys = {(r['indicator_id'], r['race_group'], r['year'], r['measure']) for r in out}; assert len(keys) == len(out)
out.sort(key=lambda r: (-r['year'], r['indicator_id'], r['race_group']))
os.makedirs(OUT, exist_ok=True)
json.dump(out, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1)
st = {'rows': len(out), 'served_cells_checked_vs_source': len(chk), 'served_cells_differing': bad, 'years_in_file': sorted(data), 'by_year': {y: sum(1 for r in out if r['year'] == y) for y in sorted({r['year'] for r in out})}}
json.dump(st, open(os.path.join(OUT, '_stats.json'), 'w'), indent=1); print(json.dumps(st))
