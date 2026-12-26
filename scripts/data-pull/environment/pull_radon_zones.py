"""EPA Map of Radon Zones, county level, Nebraska (EPA 402/A-16/001 spreadsheet,
https://www.epa.gov/sites/default/files/2020-03/radon_zones-spreadsheet.xls, public domain; parsed with xlrd, never executed).
Zone 1 = predicted average indoor radon above 4 pCi/L, zone 2 = 2-4, zone 3 = below 2. The map is a 1993 screening estimate built from
geology, soil, aerial radioactivity and past test data; it does not say what any one home measures.
Output: geo_indicators_environment_radon_zones_county.json  (year 1993 = year of the EPA map)"""
import os
import sys

import xlrd

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, county_name, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, write_rows  # noqa: E402

XLS = os.path.join(SCRATCH, 'water', 'radonzones', 'radon_zones.xls')
SRC = 'EPA Map of Radon Zones'


def main():
    sh = xlrd.open_workbook(XLS).sheet_by_name('un-filtered-raw-data')
    cw = {x['name'].replace(' County, NE', '').lower(): x['geography_id'] for x in crosswalk() if x['geography_type'] == 'county'}
    rows, miss = [], []
    for i in range(1, sh.nrows):
        v = sh.row_values(i)
        if v[2] != 'Nebraska' or not isinstance(v[4], float):
            continue
        nm = v[0].split(',')[0].strip().lower()
        g = cw.get(nm)
        if not g:
            miss.append(v[0])
            continue
        rows.append(row('nea_env_radon_zone', 'EPA radon zone of the county (1 = highest predicted radon, 3 = lowest)', 'county', g, county_name(g), v[4], 1993, 'index',
                        source=SRC, vintage='EPA Map of Radon Zones (1993); EPA 402/A-16/001', estimate_type='modeled', quality_flag='modeled'))
    print(len(rows), 'counties; unmatched', miss)
    write_rows('geo_indicators_environment_radon_zones_county.json', rows, {'source': SRC, 'geo_levels': ['county'], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_radon_zones.py'})
    add_meta('nea_env_radon_zone', label='EPA radon zone of the county (1 = highest predicted radon, 3 = lowest)', unit='index', kind='score', decimals=0, direction='neutral', comparableAcrossRaces=False,
             measureType='index', subtopic='radon', source='U.S. EPA Map of Radon Zones', vintage='1993 map (EPA 402/A-16/001)',
             definition='EPA radon potential zone assigned to the whole county: zone 1 = predicted average screening level above 4 picocuries per liter, zone 2 = 2 to 4, zone 3 = below 2. A 1993 screening map from geology, soils and past tests; homes with high radon occur in every zone.',
             race_basis='not_applicable', race_basis_note='Area measure.', estimate_type='modeled (no margin of error)', files=['geo_indicators_environment_radon_zones_county.json'])


if __name__ == '__main__':
    main()
