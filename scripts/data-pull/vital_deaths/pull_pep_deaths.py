"""Census Population Estimates Program (PEP): deaths and crude death rate, Nebraska state + 93 counties, July-June estimate years 2011-2019 and 2021-2024.

Source: U.S. Census Bureau PEP county components of change (public files; the same values are served by the Census API 'pep/components', used by verify_pep_deaths.py as the independent path):
  co-est2019-alldata.csv  (vintage 2019: DEATHS2011-2019, RDEATH2011-2019)
  co-est2024-alldata.csv  (vintage 2024: DEATHS2021-2024, RDEATH2021-2024)
Estimate-year definition: DEATHSyyyy = deaths from July 1 of yyyy-1 to June 30 of yyyy.  DEATHS2010 and DEATHS2020 cover only April 1 (census day) to June 30 and are NOT loaded
(partial periods would read as full years).  RDEATH = deaths per 1,000 average resident population in the period (Census definition).  All races combined (PEP deaths are not published by race).
Deaths here are Census ESTIMATES built from NCHS death counts, by place of residence; they differ slightly from NCHS final counts.
Writes geo_indicators_health_vital_deaths_pep_state_county_2011_2024.json.
"""
import csv, io, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _vd as v

SRC = 'U.S. Census Bureau Population Estimates Program, components of change (estimates built from NCHS death records)'
FILE = 'geo_indicators_health_vital_deaths_pep_state_county_2011_2024.json'
URLS = [('https://www2.census.gov/programs-surveys/popest/datasets/2010-2019/counties/totals/co-est2019-alldata.csv', range(2011, 2020)),
        ('https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/counties/totals/co-est2024-alldata.csv', range(2021, 2025))]


def main():
    cn = v.counties()
    rows = []
    for url, years in URLS:
        text = v.http_bytes(url).decode('latin-1')
        for x in csv.DictReader(io.StringIO(text)):
            if x['STNAME'] != 'Nebraska':
                continue
            if x['COUNTY'] == '000':
                level, gid, gname = 'state', '31', 'Nebraska'
            else:
                gid = '31' + x['COUNTY']
                if gid not in cn:
                    continue
                level, gname = 'county', cn[gid]
            for y in years:
                d, r = v.num(x.get(f'DEATHS{y}')), v.num(x.get(f'RDEATH{y}'))
                rows.append(v.make_row('nea_vital_pep_deaths', 'Deaths (Census population estimates)', gid, level, gname, 'all', y, int(d) if d is not None else None, 'count', 'Census-PEP',
                                       period=f'7/1/{y-1}-6/30/{y}', reason='not_published'))
                rows.append(v.make_row('nea_vital_pep_death_rate', 'Crude death rate per 1,000 residents (Census population estimates)', gid, level, gname, 'all', y, r, 'rate', 'Census-PEP',
                                       numerator=int(d) if d is not None else None, period=f'7/1/{y-1}-6/30/{y}', reason='not_published', measure='rate_per_1000'))
    n = v.write_rows(FILE, rows)
    meta = {
        'nea_vital_pep_deaths': {'label': 'Deaths (Census population estimates)', 'domain': 'health', 'unit': 'count', 'kind': 'count', 'decimals': 0, 'direction': 'neutral', 'comparableAcrossRaces': False,
                                 'definition': 'Estimated number of deaths of residents in the 12 months from July 1 of the previous year to June 30 of the year shown, from the Census Bureau Population Estimates Program components of change (built from NCHS death records). All races combined.',
                                 'source': SRC, 'vintage': '2011-2024', 'subtopic': 'deaths_total', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined; PEP deaths are not published by race.'},
        'nea_vital_pep_death_rate': {'label': 'Crude death rate per 1,000 residents (Census population estimates)', 'domain': 'health', 'unit': 'rate', 'per': 'per 1,000 residents', 'kind': 'rate', 'decimals': 1, 'direction': 'neutral', 'comparableAcrossRaces': False,
                                     'definition': 'Estimated deaths per 1,000 average residents in the July-to-June year shown (Census RDEATH). Crude rate: not age-adjusted, so it mostly reflects the age structure of the area. All races combined.',
                                     'source': SRC, 'vintage': '2011-2024', 'subtopic': 'deaths_total', 'race_basis': 'not_applicable', 'race_basis_note': 'All races combined.'}}
    v.merge_metadata('health_vital_deaths_pep', meta)
    v.write_manifest('health_vital_deaths_pep', {FILE: {'rows': n, 'suppressed_rows': sum(1 for r in rows if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows})}},
                     [{'kind': 'pep', 'id': u.rsplit('/', 1)[1], 'period': '%d-%d' % (min(y), max(y))} for u, y in URLS],
                     {'partial_years_not_loaded': 'DEATHS2010 and DEATHS2020 (Apr-Jun only)'})
    print(FILE, n)


if __name__ == '__main__':
    main()
