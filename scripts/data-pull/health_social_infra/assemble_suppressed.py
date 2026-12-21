"""Explicit suppressed place/tract rows for cells the SOURCE publishes at the race-table level (<T><letter>_001E >= 100) where the indicator's OWN universe
(age band / families with children / female-householder families / SNAP or poor households) is < 100 or zero.  Closes data-integrity's 'open cells' without a
single value being invented: value = null, suppressed = true, suppression_reason = low_n | zero_population, denominator = the own universe.
Input: .cache/health_social_infra/proof/*.json (cached-API engine output with KEEP_SUPP=1; kept OUT of out/ so assemble.py never ingests it).
Output (NEW files only): public/data/geo_indicators_<domain>_acs5_<level>_suppressed_2015_2024.json.   --dry = counts only."""
import collections, glob, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import _common as c, assemble as A
LETTER = {'white': 'H', 'black': 'B', 'aian': 'C', 'asian': 'D', 'nhpi': 'E', 'other': 'F', 'multiracial': 'G', 'hispanic': 'I'}
TABLE = lambda iid: 'B18101' if '_b18101_' in iid else 'B17010' if '_b17010_' in iid else 'B22003'
IDS = {'acs5_b18101_disability_18_64_pct', 'acs5_b18101_disability_65plus_pct', 'acs5_b18101_disability_under18_pct',
       'acs5_b17010_family_child_poverty_pct', 'acs5_b17010_single_mother_family_poverty_pct',
       'acs5_b22003_snap_households_below_poverty_pct', 'acs5_b22003_poor_households_receiving_snap_pct'}
bridge = A.place_bridge(); tot = {}
def universe(tbl, lvl, race, yr):
    k = (tbl, lvl, race, yr)
    if k not in tot:
        t = tbl + LETTER.get(race, '')
        d = c.acs(yr, [f'{t}_001E'], lvl)
        tot[k] = {g: c.num(v.get(f'{t}_001E')) for g, v in d.items()}
    return tot[k]
files = collections.defaultdict(list); cnt = collections.Counter(); seen = set()
for f in sorted(glob.glob(os.path.join(c.CACHE, 'proof', '*.json'))):
    for r in json.load(open(f, encoding='utf-8'))['rows']:
        if not r['suppressed'] or r['indicator_id'] not in IDS: continue
        k = (r['indicator_id'], r['geography_level'], r['race_group'], r['year'], r['geography_id'])
        if k in seen: continue
        u = universe(TABLE(r['indicator_id']), r['geography_level'], r['race_group'], r['year']).get(r['geography_id'])
        if u is None or u < 100: continue
        seen.add(k)
        row = A.shape(r, r['geography_level'], bridge)
        if row is None: cnt['dropped_not_in_bridge'] += 1; continue
        files[(r['domain'], r['geography_level'])].append(row); cnt[(r['domain'], r['geography_level'], r['suppression_reason'])] += 1
for k in sorted(cnt, key=str): print(k, cnt[k])
if '--dry' in sys.argv: sys.exit(0)
for (dom, lvl), rows in sorted(files.items()):
    rows.sort(key=lambda r: (r['indicator_id'], r['year'], r['race_group'], r['geography_id']))
    name = f'geo_indicators_{dom}_acs5_{lvl}_suppressed_2015_2024.json'
    p, st = c.write_json_status(name, rows)
    print(name, len(rows), os.path.getsize(p), st)
