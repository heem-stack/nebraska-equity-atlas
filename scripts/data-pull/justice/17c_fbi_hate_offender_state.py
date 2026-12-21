"""FBI CDE hate-crime OFFENDER race (known offenders), Nebraska state, 1991-2025 (keyless cde.ucr.cjis.gov/LATEST/hate-crime/state/NE, bias_section.offender_race).
Output: geo_indicators_criminal_justice_fbi_cde_hate_offender_state_2025.json (counts only; offender rates are not meaningful). Omaha 2021-Jul 2023 gap years suppressed."""
import sys, concurrent.futures as cf, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
U = 'https://cde.ucr.cjis.gov/LATEST/hate-crime/state/NE'
def one(y):
    try:
        d = get(U, params={'type': 'totals', 'from': f'01-{y}', 'to': f'12-{y}'}, timeout=120, retries=5, min_gap=1.0)
        return y, d['bias_section']['offender_race'], None
    except Exception as e: return y, None, str(e)[:100]
data = {}; errs = []
with cf.ThreadPoolExecutor(max_workers=2) as ex:
    for y, r, e in ex.map(one, range(1991, 2026)):
        (errs.append((y, e)) if e else data.__setitem__(y, r))
RL = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'), 'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'), 'other': ('08', 'Other')}
CAT = {'White': 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', 'Asian': 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', 'Multiple': 'multiracial', 'Unknown': 'other'}
IID = 'nea_cj_fbi_hate_crime_offenders_count'; LAB = 'Known offenders in hate crime incidents - count (by offender race)'
rows = []
for y, r in sorted(data.items()):
    cnt = {'all': sum(r.values())}
    for k, s in CAT.items():
        if r.get(k): cnt[s] = r[k]
    for s, n in cnt.items():
        code, rl = RL[s]
        row = {'indicator_id': IID, 'indicator': LAB, 'domain': 'criminal_justice', 'geo_type': 'state', 'geography_level': 'state', 'geography_id': '31', 'geography_name': 'Nebraska',
               'race_group': s, 'raceth_label': 'Unknown' if s == 'other' else rl, 'year': y, 'value': n, 'unit': 'count', 'suppressed': False, 'source': 'FBI CDE hate crime', 'pulled_by': 'data-gap-justice',
               'quality_flag': 'race_is_offender_race_not_victim_group; race_alone_incl_hispanic'}
        if 2021 <= y <= 2023: row['quality_flag'] += '; omaha_pd_not_reporting_2021_to_jul2023_state_totals_incomplete'; suppress_keep_raw(row, 'agency_not_reporting')
        rows.append(row)
c = collections.Counter((r['race_group'], r['year']) for r in rows); assert not [k for k, v in c.items() if v > 1]
write_json('geo_indicators_criminal_justice_fbi_cde_hate_offender_state_2025.json', rows)
print(len(data), 'years', 'errors', errs, len(rows), 'rows')
