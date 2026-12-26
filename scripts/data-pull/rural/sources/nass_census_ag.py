#!/usr/bin/env python
"""
nass_census_ag.py -- USDA NASS Census of Agriculture 2022, 2017, 2012 and 2007, Nebraska counties + state: producers by race, operations with a
producer of that race, acres operated by them, principal producers by race (2017 only), and total farm operations/acres.
Source: NASS Quick Stats bulk file (open public download, no key):
  https://www.nass.usda.gov/sites/default/files/datasets/qs.census2022.txt.gz  and  qs.census2017.txt.gz
The bulk files are cached in C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data/raw/src; the Nebraska rows are filtered by this script.
Writes ONLY public/data/geo_indicators_rural_nass_census_ag_2007_2022.json.
YEARS: 2017 and 2022 publish PRODUCERS by race (alone or in combination, up to 4 producers per farm). 2007 and 2012 publish OPERATORS by race
(up to 3 operators per farm; race categories exclusive: single race alone plus MULTI-RACE; Hispanic separate and overlapping) for counties with a
row; 2012 and 2007 have no 'producers' rows and no principal-operator race rows at county level. The definitions changed in 2017, so operators (2007,
2012) and producers (2017, 2022) are separate indicator ids and are NOT a continuous series; farms and land in farms are comparable across all four.

RACE BASIS (NASS): producers report race in up to six categories; counts are 'producers reporting the race' (alone or in combination)
with Hispanic origin asked separately, so a producer may appear in a race row AND in the Hispanic row. The race rows OVERLAP and must
never be summed. 'white' here is NOT non-Hispanic.
SUPPRESSION: VALUE '(D)' = withheld to avoid disclosing individual operations -> value null, suppressed true. '(Z)' = under half the unit
-> value null with reason (not zero). A county with no row for a race was not published at all (see coverage ledger): never a zero.
CV: NASS publishes a coefficient of variation (percent) for each cell; '(L)' = CV below 0.05 percent, '(H)' = CV of 99.95 percent or more.
We carry cv_pct (numeric) or cv_flag and derive se = value * cv_pct / 100 where numeric (no MOE is published; none is invented).
"""
import csv, json, os, re, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
SRC = os.environ.get('RURAL_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data') + '/raw/src'
OUT = os.path.join(ROOT, 'public', 'data', 'geo_indicators_rural_nass_census_ag_2007_2022.json')
csv.field_size_limit(10**9)

RACES_OP = {'WHITE': 'white', 'BLACK OR AFRICAN AMERICAN': 'black', 'AMERICAN INDIAN OR ALASKA NATIVE': 'aian', 'ASIAN': 'asian',
            'NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER': 'nhpi', 'MULTI-RACE': 'multiracial', 'HISPANIC': 'hispanic'}
MEAS_OP = {'NUMBER OF OPERATORS': ('rural_nass_ag_operators', 'Farm operators{p} (Census of Agriculture, operators 2007-2012)', 'count'),
           'NUMBER OF OPERATIONS': ('rural_nass_ag_operations_with_operator', 'Farm operations with at least one operator{p} (Census of Agriculture, operators 2007-2012)', 'count'),
           'ACRES OPERATED': ('rural_nass_ag_acres_operated_by_operators', 'Acres operated by farms with an operator{p} (Census of Agriculture, operators 2007-2012)', 'count')}
rx_op = re.compile(r'^OPERATORS, (' + '|'.join(re.escape(k) for k in RACES_OP) + r'|\(ALL\)) - (NUMBER OF OPERATORS|NUMBER OF OPERATIONS|ACRES OPERATED)$')
RACES = {'WHITE': 'white', 'BLACK OR AFRICAN AMERICAN': 'black', 'AMERICAN INDIAN OR ALASKA NATIVE': 'aian', 'ASIAN': 'asian',
         'NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER': 'nhpi', 'HISPANIC': 'hispanic', '(ALL)': 'all'}
RLAB = {'multiracial': 'More than one race', 'white': 'White', 'black': 'Black or African American', 'aian': 'American Indian or Alaska Native', 'asian': 'Asian',
        'nhpi': 'Native Hawaiian or Other Pacific Islander', 'hispanic': 'Hispanic', 'all': 'All'}
MEAS = {  # statistic suffix -> (indicator_id, label template, unit)
    'NUMBER OF PRODUCERS': ('rural_nass_ag_producers', 'Farm producers{p} (Census of Agriculture)', 'count'),
    'NUMBER OF OPERATIONS': ('rural_nass_ag_operations_with_producer', 'Farm operations with at least one producer{p} (Census of Agriculture)', 'count'),
    'ACRES OPERATED': ('rural_nass_ag_acres_operated', 'Acres operated by farms with a producer{p} (Census of Agriculture)', 'count'),
}
PRINC = {'rural_nass_ag_producers': 'rural_nass_ag_principal_producers', 'rural_nass_ag_operations_with_producer': 'rural_nass_ag_principal_operations',
         'rural_nass_ag_acres_operated': 'rural_nass_ag_principal_acres'}
rx = re.compile(r'^PRODUCERS, (PRINCIPAL, )?(' + '|'.join(re.escape(k) for k in RACES) + r') - (NUMBER OF PRODUCERS|NUMBER OF OPERATIONS|ACRES OPERATED)$')
xw = json.load(open(os.path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), encoding='utf-8'))
cname = {e['geography_id']: e['name'].replace(', NE', '') for e in xw if e['geography_type'] == 'county'}

def parse(v):
    v = v.strip()
    if v == '(D)': return None, 'D'
    if v == '(Z)': return None, 'Z'
    if v in ('(NA)', '(X)', '(S)', ''): return None, v.strip('()') or 'blank'
    try: return float(v.replace(',', '')), None
    except ValueError: return None, 'unparsed:' + v

rows, seen = [], set()
for y in (2007, 2012, 2017, 2022):
    with open(f'{SRC}/nass_ne_{y}.tsv', encoding='utf-8', newline='') as f:
        rd = csv.DictReader(f, delimiter='\t')
        for r in rd:
            if r['DOMAIN_DESC'] != 'TOTAL' or r['AGG_LEVEL_DESC'] not in ('COUNTY', 'STATE') or r['YEAR'] != str(y): continue
            sd = r['SHORT_DESC']
            m = rx.match(sd) if y >= 2017 else None
            mo = rx_op.match(sd) if y < 2017 else None
            if m:
                principal, rname, stat = bool(m.group(1)), m.group(2), m.group(3)
                iid, lab, unit = MEAS[stat]
                race = RACES[rname]
                if principal: iid = PRINC[iid]; lab = lab.replace('Farm producers', 'Principal farm producers').replace('with at least one producer', 'with a principal producer').replace('farms with a producer', 'farms with a principal producer')
                plab = '' if race == 'all' else f' of this group'
            elif mo:
                rname, stat = mo.group(1), mo.group(2)
                iid, lab, unit = MEAS_OP[stat]
                race = 'all' if rname == '(ALL)' else RACES_OP[rname]
                plab = '' if race == 'all' else ' of this group'
            elif sd == 'FARM OPERATIONS - NUMBER OF OPERATIONS': iid, lab, unit, race = 'rural_nass_ag_farm_operations', 'Farms (operations) (Census of Agriculture)', 'count', 'all'; plab = ''
            elif sd == 'FARM OPERATIONS - ACRES OPERATED': iid, lab, unit, race = 'rural_nass_ag_farm_acres', 'Land in farms, acres (Census of Agriculture)', 'count', 'all'; plab = ''
            else: continue
            lab = lab.replace('{p}', plab)
            lvl = 'county' if r['AGG_LEVEL_DESC'] == 'COUNTY' else 'state'
            gid = '31' + r['COUNTY_CODE'] if lvl == 'county' else '31'
            key = (iid, race, y, gid)
            if key in seen: raise SystemExit(f'duplicate key {key}')
            seen.add(key)
            val, flag = parse(r['VALUE'])
            cv_raw = r['CV_%'].strip()
            cv = None; cvf = None
            try: cv = float(cv_raw)
            except ValueError: cvf = cv_raw.strip('()') or None
            row = dict(indicator_id=iid, indicator=lab, domain='economics', race_group=race, raceth_label=RLAB[race], value=val, year=y, unit=unit,
                       suppressed=val is None, source=f'USDA NASS Census of Agriculture {y}', geography_level=lvl, geography_id=gid,
                       geography_name=cname.get(gid, 'Nebraska') if lvl == 'county' else 'Nebraska')
            if val is None: row['suppression_reason'] = {'D': 'NASS (D): withheld to avoid disclosing data for individual operations', 'Z': 'NASS (Z): less than half of the unit shown (not a confirmed zero)'}.get(flag, f'NASS flag {flag}')
            if cv is not None:
                row['cv_pct'] = cv
                if val is not None: row['se'] = round(val * cv / 100, 4)
            elif cvf: row['cv_flag'] = cvf
            row['nass_value_raw'] = r['VALUE'].strip()
            row['nass_short_desc'] = sd
            rows.append(row)
rows.sort(key=lambda r: (r['indicator_id'], r['race_group'], r['year'], r['geography_level'], r['geography_id']))
with open(OUT, 'w', encoding='utf-8', newline='\n') as f: json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
from collections import Counter
print('rows', len(rows), 'suppressed', sum(r['suppressed'] for r in rows))
print(Counter((r['indicator_id'], r['year']) for r in rows))
