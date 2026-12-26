#!/usr/bin/env python
"""
ers_atlas.py -- USDA ERS Atlas of Rural and Small-Town America (county data files, release 2024), Nebraska's 93 counties.
Source (open download): https://www.ers.usda.gov/media/5776/download-the-data-in-csv.zip  (People.csv, Jobs.csv, Veterans.csv + VariableNameLookup.csv).
Writes ONLY public/data/geo_indicators_rural_ers_atlas_county_2010_2021.json.
What is loaded: (a) race/ethnicity population counts 2020 (exact Census 2020 counts as republished by ERS; basis: non-Hispanic White/Black/AIAN/Asian,
Hispanic of any race, and two or more races of ANY Hispanic origin which overlaps the Hispanic row), (b) veterans by race shares (ACS 2017-21, percent of veterans; NO margin of error published -> reliability unknown),
(c) race-specific 10-year population change rates 2010-2020 (the only race series the Atlas publishes for 2010: the 2010 counts themselves are not in the Atlas; they are in the pooled decennial series from the Census), (d) all-race rural-economy and demographic-change measures (industry shares of employment, migration, natural change).
The ERS Atlas publishes NO race-specific poverty, income, employment or health for counties: those are not available from this source.
"""
import csv, io, json, os, re, zipfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
SRC = os.environ.get('RURAL_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data') + '/raw/src'
OUT = os.path.join(ROOT, 'public', 'data', 'geo_indicators_rural_ers_atlas_county_2010_2021.json')
z = zipfile.ZipFile(f'{SRC}/atlas_csv.zip')
def table(n):
    t = z.read(n).decode('cp1252')
    return list(csv.DictReader(io.StringIO(t)))
look = {r['varShort']: r['varLong'] for r in table('VariableNameLookup.csv')}
xw = json.load(open(os.path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), encoding='utf-8'))
cname = {e['geography_id']: e['name'].replace(', NE', '') for e in xw if e['geography_type'] == 'county'}
# (file, varShort, indicator_id, race_group, raceth_label, unit, year, period, label)
SPEC = [
  ('People.csv', 'WhiteNonHispanicNum2020', 'rural_ers_population_2020', 'white', 'White', 'count', 2020, '2020 Census', 'Population, non-Hispanic White alone (2020 Census count, via USDA ERS Atlas)'),
  ('People.csv', 'BlackNonHispanicNum2020', 'rural_ers_population_2020', 'black', 'Black or African American', 'count', 2020, '2020 Census', 'Population, non-Hispanic Black alone (2020 Census count, via USDA ERS Atlas)'),
  ('People.csv', 'NativeAmericanNonHispanicNum2020', 'rural_ers_population_2020', 'aian', 'American Indian or Alaska Native', 'count', 2020, '2020 Census', 'Population, non-Hispanic American Indian or Alaska Native alone (2020 Census count, via USDA ERS Atlas)'),
  ('People.csv', 'AsianNonHispanicNum2020', 'rural_ers_population_2020', 'asian', 'Asian', 'count', 2020, '2020 Census', 'Population, non-Hispanic Asian alone (2020 Census count, via USDA ERS Atlas)'),
  ('People.csv', 'HispanicNum2020', 'rural_ers_population_2020', 'hispanic', 'Hispanic', 'count', 2020, '2020 Census', 'Population, Hispanic of any race (2020 Census count, via USDA ERS Atlas)'),
  ('People.csv', 'MultipleRaceNum2020', 'rural_ers_population_2020', 'multiracial', 'More than one race', 'count', 2020, '2020 Census', 'Population of two or more races, any Hispanic origin (2020 Census count, via USDA ERS Atlas; overlaps the Hispanic row)'),
  ('People.csv', 'TotalPop2020', 'rural_ers_population_2020', 'all', 'All', 'count', 2020, '2020 Census', 'Total population (2020 Census count, via USDA ERS Atlas)'),
  ('Veterans.csv', 'BlackVetsPct', 'rural_ers_veterans_race_share', 'black', 'Black or African American', 'percent', 2021, 'ACS 2017-2021', 'Percent of veterans who are Black or African American alone (ACS 2017-21 via USDA ERS Atlas; no margin of error published)'),
  ('Veterans.csv', 'WhiteNonHispVetsPct', 'rural_ers_veterans_race_share', 'white', 'White', 'percent', 2021, 'ACS 2017-2021', 'Percent of veterans who are non-Hispanic White alone (ACS 2017-21 via USDA ERS Atlas; no margin of error published)'),
  ('Veterans.csv', 'HispanicVetsPct', 'rural_ers_veterans_race_share', 'hispanic', 'Hispanic', 'percent', 2021, 'ACS 2017-2021', 'Percent of veterans who are Hispanic or Latino (ACS 2017-21 via USDA ERS Atlas; no margin of error published)'),
  ('Veterans.csv', 'OtherRaceVetsPct', 'rural_ers_veterans_race_share', 'other', 'Other', 'percent', 2021, 'ACS 2017-2021', 'Percent of veterans who are of another race or two or more races (ACS 2017-21 via USDA ERS Atlas; no margin of error published)'),
  ('Veterans.csv', 'Vets18ONum', 'rural_ers_veterans_count', 'all', 'All', 'count', 2021, 'ACS 2017-2021', 'Civilian veterans 18 and over (ACS 2017-21 via USDA ERS Atlas; no margin of error published)'),
  ('Jobs.csv', 'PctEmpAgriculture', 'rural_ers_emp_share_agriculture', 'all', 'All', 'percent', 2021, 'ACS 2017-2021', 'Percent of employed civilians in agriculture, forestry, fishing and hunting (ACS 2017-21 via USDA ERS Atlas)'),
  ('Jobs.csv', 'PctEmpMining', 'rural_ers_emp_share_mining', 'all', 'All', 'percent', 2021, 'ACS 2017-2021', 'Percent of employed civilians in mining, quarrying and oil and gas extraction (ACS 2017-21 via USDA ERS Atlas)'),
  ('Jobs.csv', 'PctEmpManufacturing', 'rural_ers_emp_share_manufacturing', 'all', 'All', 'percent', 2021, 'ACS 2017-2021', 'Percent of employed civilians in manufacturing (ACS 2017-21 via USDA ERS Atlas)'),
  ('Jobs.csv', 'PctEmpGovt', 'rural_ers_emp_share_public_admin', 'all', 'All', 'percent', 2021, 'ACS 2017-2021', 'Percent of employed civilians in public administration (ACS 2017-21 via USDA ERS Atlas)'),
  ('People.csv', 'PopChangeRate1020', 'rural_ers_population_change_2010_2020', 'all', 'All', 'percent', 2020, '2010-2020', 'Population change rate 2010 to 2020 (percent, via USDA ERS Atlas)'),
  ('People.csv', 'NetMigrationRate1019', 'rural_ers_net_migration_rate_2010_2019', 'all', 'All', 'rate', 2019, '2010-2019', 'Net migration rate 2010-19 (per 1,000 residents, via USDA ERS Atlas)'),
  ('People.csv', 'NaturalChangeRate1019', 'rural_ers_natural_change_rate_2010_2019', 'all', 'All', 'rate', 2019, '2010-2019', 'Natural population change rate 2010-19 (births minus deaths per 1,000 residents, via USDA ERS Atlas)'),
  ('People.csv', 'NonHispWhitePopChangeRate1020', 'rural_ers_population_change_2010_2020', 'white', 'White', 'percent', 2020, '2010-2020', 'Population change rate 2010 to 2020, non-Hispanic White alone (percent, via USDA ERS Atlas)'),
  ('People.csv', 'NonHispBlackPopChangeRate1020', 'rural_ers_population_change_2010_2020', 'black', 'Black or African American', 'percent', 2020, '2010-2020', 'Population change rate 2010 to 2020, non-Hispanic Black alone (percent, via USDA ERS Atlas)'),
  ('People.csv', 'NonHispNatAmerPopChangeRate1020', 'rural_ers_population_change_2010_2020', 'aian', 'American Indian or Alaska Native', 'percent', 2020, '2010-2020', 'Population change rate 2010 to 2020, non-Hispanic American Indian or Alaska Native alone (percent, via USDA ERS Atlas)'),
  ('People.csv', 'NonHispAsianPopChangeRate1020', 'rural_ers_population_change_2010_2020', 'asian', 'Asian', 'percent', 2020, '2010-2020', 'Population change rate 2010 to 2020, non-Hispanic Asian alone (percent, via USDA ERS Atlas)'),
  ('People.csv', 'HispanicPopChangeRate1020', 'rural_ers_population_change_2010_2020', 'hispanic', 'Hispanic', 'percent', 2020, '2010-2020', 'Population change rate 2010 to 2020, Hispanic of any race (percent, via USDA ERS Atlas)'),
  ('People.csv', 'MultipleRacePopChangeRate1020', 'rural_ers_population_change_2010_2020', 'multiracial', 'More than one race', 'percent', 2020, '2010-2020', 'Population change rate 2010 to 2020, two or more races, any Hispanic origin (percent, via USDA ERS Atlas)'),
]
cache = {}
rows = []
for f, var, iid, race, rl, unit, yr, per, lab in SPEC:
    if f not in cache:
        cache[f] = {}
        for r in table(f):
            if r['FIPS'].startswith('31'): cache[f][(r['FIPS'], r['Attribute'])] = r['Value']
    n = 0
    for fips in sorted(cname):
        v = cache[f].get((fips, var))
        if v is None: continue
        try: val = float(v.replace(',', ''))
        except ValueError: val = None
        row = dict(indicator_id=iid, indicator=lab, domain='demographics' if iid.startswith(('rural_ers_pop', 'rural_ers_net', 'rural_ers_nat')) else 'economics' if 'emp_share' in iid else 'social_justice',
                   race_group=race, raceth_label=rl, value=val, year=yr, period=per, unit=unit, suppressed=val is None, source='USDA ERS Atlas of Rural and Small-Town America (2024 release)',
                   geography_level='county', geography_id=fips, geography_name=cname[fips], ers_variable=var, ers_description=look.get(var))
        if val is None: row['suppression_reason'] = f'ERS value "{v}" is not numeric'
        rows.append(row); n += 1
    print(f'{var:36s} {n} counties')
with open(OUT, 'w', encoding='utf-8', newline='\n') as fh: json.dump(rows, fh, ensure_ascii=False, separators=(',', ':'))
print('rows', len(rows))
