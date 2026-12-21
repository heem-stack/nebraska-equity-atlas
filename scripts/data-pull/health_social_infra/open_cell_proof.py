"""Cell-level proof for data-integrity's OPEN place/tract cells (B18101, B17010, B22003 families).
Their denominator = race-table total universe (<T><letter>_001E) >= 100.  Ours = the indicator's own universe (age band / families with
children / ...).  For every cell they count as published-but-unserved, classify it by the indicator's own universe from the API:
  served_value | low_n (own universe <100) | zero_population | api_no_estimate | real_gap (own universe >=100, no value row).
Re-runs the cached pull with KEEP_SUPP=1 (suppressed place/tract rows retained IN THE CACHE ONLY; nothing written to public/data).
Usage: python -I open_cell_proof.py  -> <notes>/coverage-handoff/data-gap-health-proof.{md,json}"""
import collections, json, os, sys
os.environ['KEEP_SUPP'] = '1'
sys.path.insert(0, os.path.dirname(__file__))
import _common as c, acs_engine as eng, specs
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
NOTES = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/coverage-handoff'
GEOS = ['place', 'tract']; YEARS = list(range(2015, 2025))
LETTER = {'white': 'H', 'black': 'B', 'aian': 'C', 'asian': 'D', 'nhpi': 'E', 'other': 'F', 'multiracial': 'G', 'hispanic': 'I'}
TABLE_OF = {'acs5_b18101': 'B18101', 'acs5_b17010': 'B17010', 'acs5_b22003': 'B22003'}
IDS = {'acs5_b18101_disability_18_64_pct', 'acs5_b18101_disability_65plus_pct', 'acs5_b18101_disability_under18_pct', 'acs5_b18101_disability_pct',
       'acs5_b17010_family_child_poverty_pct', 'acs5_b17010_single_mother_family_poverty_pct', 'acs5_b17010_family_poverty_pct',
       'acs5_b22003_snap_households_below_poverty_pct', 'acs5_b22003_poor_households_receiving_snap_pct'}
# 1. own-universe classification from the engine (cached API)
own = {}  # (id, level, race, year, gid) -> (status, n)
for sp in ('b18101', 'b18101all', 'b17010', 'b22003'):
    out = eng.run(specs.SPECS[sp], YEARS, GEOS)
    for r in out['rows']:
        if r['indicator_id'] not in IDS: continue
        st = 'served_value' if not r['suppressed'] else r.get('suppression_reason')
        own[(r['indicator_id'], r['geography_level'], r['race_group'], r['year'], r['geography_id'])] = (st, r['denominator'])
# 2. their universe: race-table total >= 100
tot = {}  # (table, level, race, year) -> {gid: universe}
def universe(tbl, lvl, race, yr):
    k = (tbl, lvl, race, yr)
    if k not in tot:
        t = tbl + LETTER.get(race, '')
        try: d = c.acs(yr, [f'{t}_001E'], lvl)
        except Exception as e: d = {}
        tot[k] = {g: c.num(v.get(f'{t}_001E')) for g, v in d.items()}
    return tot[k]
cls = collections.defaultdict(collections.Counter); samples = {}
for iid in sorted(IDS):
    tbl = [v for k, v in TABLE_OF.items() if iid.startswith(k)][0]
    for lvl in GEOS:
        for yr in YEARS:
            for race in (['all'] if tbl == 'B22003' else ['all'] + list(LETTER)):
                for gid, u in universe(tbl, lvl, race, yr).items():
                    if u is None or u < 100: continue  # not a cell in their denominator
                    key = (iid, lvl, race, yr, gid)
                    st, n = own.get(key, ('no_row_from_engine', None))
                    cls[(iid, lvl)][st] += 1
                    if st not in ('served_value',) and (iid, lvl, st) not in samples: samples[(iid, lvl, st)] = [gid, race, yr, u, n]
lines = ['# Cell-level proof: their OPEN place/tract cells vs the indicator\'s own universe (data-gap-health)\n',
         'Their cell = race-table total universe (<T><letter>_001E) >= 100 at (geo, race, year). We classify each by the indicator\'s OWN universe (age band / families with related children / female-householder families / SNAP or poor households) from the same Census API vintage.\n',
         '| indicator | level | their cells (race-total >= 100) | served with value | low_n (own universe < 100) | zero_population | api_no_estimate | real_gap (own universe >= 100, no value) | no_row_from_engine |', '|---|---|---|---|---|---|---|---|---|']
for (iid, lvl), cn in sorted(cls.items()):
    tot_n = sum(cn.values())
    lines.append(f"| {iid} | {lvl} | {tot_n} | {cn['served_value']} | {cn['low_n']} | {cn['zero_population']} | {cn['api_no_estimate']} | {cn.get('real_gap', 0)} | {cn['no_row_from_engine']} |")
lines += ['', '## One sample per class (geo id, race, year, race-table universe, own universe)', '']
for (iid, lvl, st), v in sorted(samples.items()): lines.append(f'- {iid} {lvl} {st}: {v}')
open(os.path.join(NOTES, 'data-gap-health-proof.md'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
json.dump({f'{a}|{b}': dict(v) for (a, b), v in cls.items()}, open(os.path.join(NOTES, 'data-gap-health-proof.json'), 'w'), indent=1)
print('\n'.join(lines[:30]))
