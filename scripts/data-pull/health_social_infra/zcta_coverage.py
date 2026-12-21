"""ZCTA x race x indicator x vintage completeness for the health / social_services / infrastructure files.
Expected cells = every current Nebraska ZCTA (geo_zip_crosswalk.json status zcta_current) x every race group that has a published
STATE value for the indicator (any year) x every vintage in which the indicator has ZCTA rows. A cell is present when a row (value or
explicit suppressed row with suppression_reason) exists. Writes scripts/data-pull/reports/health_social_infra_zcta_coverage.json."""
import json, glob, collections, os, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
D = os.path.join(ROOT, 'public', 'data')
U = {z['zip'] for z in json.load(open(os.path.join(D, 'geo_zip_crosswalk.json'), encoding='utf-8-sig'))['zips'] if z['status'] == 'zcta_current'}
man = json.load(open(os.path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'health_social_infra.json')))
cells = collections.defaultdict(set); state = collections.defaultdict(set); reason = collections.Counter(); val = 0
for fn in man['files']:
    for r in json.load(open(os.path.join(D, fn))):
        if r['geography_level'] == 'state' and r['value'] is not None: state[r['indicator_id']].add(r['race_group'])
        if r['geography_level'] == 'zcta' and r['geography_id'] in U:
            cells[(r['indicator_id'], r['year'], r['race_group'])].add(r['geography_id'])
            if r['suppressed']: reason[r['suppression_reason']] += 1
            else: val += 1
# state rows for ids owned by other sessions live in their files: read them for the expected race set
for fn in ('geo_indicators_economics_acs5_snap_state_county_2015_2024.json', 'geo_indicators_workforce_acs5_commute_state_county_2019_2024.json'):
    for r in json.load(open(os.path.join(D, fn))):
        if r['geography_level'] == 'state' and r['value'] is not None: state[r['indicator_id']].add(r['race_group'])
ids = sorted({k[0] for k in cells}); exp = miss = 0; detail = []; per_id = {}
for i in ids:
    yrs = sorted({k[1] for k in cells if k[0] == i}); e = m = 0
    for y in yrs:
        for rg in sorted(state[i]):
            z = cells.get((i, y, rg), set()); e += len(U); mm = len(U - z); m += mm
            if mm: detail.append([i, y, rg, mm])
    per_id[i] = {'years': yrs, 'races': sorted(state[i]), 'expected': e, 'missing': m}; exp += e; miss += m
out = {'universe': len(U), 'indicators': len(ids), 'indicator_years': sum(len(v['years']) for v in per_id.values()), 'expected_cells': exp, 'missing_cells': miss,
       'suppressed_by_reason': dict(reason), 'published_values': val, 'per_indicator': per_id, 'missing_detail': detail}
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c
c.dump_json(os.path.join(ROOT, 'scripts', 'data-pull', 'reports', 'health_social_infra_zcta_coverage.json'), out, indent=1)
print({k: v for k, v in out.items() if k not in ('per_indicator', 'missing_detail')})
