"""Enumerate the CDC National Environmental Public Health Tracking Network catalog (content areas, indicators, measures,
geographic types) so every environment measure that is published for Nebraska can be found. Key-free public API.
Output: <scratch>/epht_catalog.json"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from common import epht_json as http_json, SCRATCH, dump_json

B = 'https://ephtracking.cdc.gov/apigateway/api/v1'
cat = []
WANT = {'11', '3', '18', '42', '6', '1', '25', '35', '20', '36', '31', '26', '39', '21', '41', '23', '2', '22', '45', '44', '37', '38', '32', '33', '34'}
for ca in http_json(f'{B}/contentareas/json'):
    if ca['id'] not in WANT:
        continue
    inds = http_json(f"{B}/indicators/{ca['id']}")
    for ind in inds:
        meas = http_json(f"{B}/measures/{ind['id']}")
        if not isinstance(meas, list):
            print('  !! measures error', ca['name'], ind['name'], str(meas)[:120]); continue
        for m in meas:
            gt = []  # geographic types are fetched per selected measure by the puller (the API is rate limited)
            cat.append({'contentArea': ca['name'], 'contentAreaId': ca['id'], 'indicator': ind['name'], 'indicatorId': ind['id'],
                        'measureId': m['id'], 'measure': m['name'], 'geo': [(g.get('geographicTypeId'), g.get('geographicType'), g.get('smoothingLevel')) for g in gt],
                        'raw': m})
        print(ca['name'], ind['name'], len(meas), flush=True)
dump_json(os.path.join(SCRATCH, 'epht_catalog.json'), cat, indent=1)
print(len(cat), 'measures')
