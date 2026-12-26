#!/usr/bin/env python
"""Adds raw-source known cells for the 2010 extension to __tests__/fixtures/rural-sources-known-cells.json (keys nass_operators, fcc), read straight
from the cached raw NASS TSV extract and the cached FCC Socrata responses (not from the staged files)."""
import csv, json, os
csv.field_size_limit(10**9)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
CACHE = os.environ.get('RURAL_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data') + '/raw'
FX = os.path.join(ROOT, '__tests__', 'fixtures', 'rural-sources-known-cells.json')
fx = json.load(open(FX, encoding='utf-8'))
want = ['OPERATORS, BLACK OR AFRICAN AMERICAN - NUMBER OF OPERATORS', 'OPERATORS, BLACK OR AFRICAN AMERICAN - ACRES OPERATED', 'OPERATORS, AMERICAN INDIAN OR ALASKA NATIVE - NUMBER OF OPERATORS',
        'OPERATORS, MULTI-RACE - NUMBER OF OPERATORS', 'OPERATORS, WHITE - NUMBER OF OPERATORS', 'OPERATORS, HISPANIC - NUMBER OF OPERATORS', 'FARM OPERATIONS - NUMBER OF OPERATIONS', 'FARM OPERATIONS - ACRES OPERATED']
out = []
for y in (2007, 2012):
    n = {}
    with open(f'{CACHE}/src/nass_ne_{y}.tsv', encoding='utf-8', newline='') as f:
        for r in csv.DictReader(f, delimiter='\t'):
            if r['DOMAIN_DESC'] != 'TOTAL' or r['AGG_LEVEL_DESC'] not in ('COUNTY', 'STATE') or r['SHORT_DESC'] not in want: continue
            gid = '31' + r['COUNTY_CODE'] if r['AGG_LEVEL_DESC'] == 'COUNTY' else '31'
            k = r['SHORT_DESC']
            if n.get(k, 0) >= (3 if 'BLACK' in k else 2): continue
            n[k] = n.get(k, 0) + 1
            out.append(dict(year=y, geography_id=gid, short_desc=k, raw_value=r['VALUE'].strip(), raw_cv=r['CV_%'].strip()))
fx['nass_operators'] = out
fcc = []
for ds, label in (('ymd4-xaiz', 'December 2020'), ('xv2f-wqqz', 'December 2016')):
    rows = json.load(open(f'{CACHE}/fcc_area_{ds}.json', encoding='utf-8'))
    for fips in ('31055', '31117', '31105'):
        sel = [r for r in rows if r['id'] == fips and r['tech'] == 'acfow' and r['speed'] == '25']
        fcc.append(dict(period=label, dataset=ds, geography_id=fips, parts=[{k: r[k] for k in ('urban_rural', 'tribal_non', 'has_0', 'has_1', 'has_2', 'has_3more')} for r in sel]))
fx['fcc'] = fcc
json.dump(fx, open(FX, 'w', encoding='utf-8', newline='\n'), indent=1)
print('nass_operators', len(out), 'fcc', len(fcc))
