"""U.S. Drought Monitor (National Drought Mitigation Center, University of Nebraska-Lincoln) weekly county drought statistics
(public data services, no key), 2000-latest, aggregated to calendar years per Nebraska county. statisticsType=1 = cumulative percent of
county area in at least that category (D1 = moderate or worse). Partial years carry the number of weeks.
Output: geo_indicators_environment_usdm_county.json"""
import csv
import datetime
import io
import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_bytes, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, write_rows  # noqa: E402

SRC = 'U.S. Drought Monitor (NDMC, University of Nebraska-Lincoln, USDA, NOAA)'
U = 'https://usdmdataservices.unl.edu/api/CountyStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=NE&startdate={a}&enddate={b}&statisticsType=1'


def main():
    counties = {x['geography_id'] for x in crosswalk() if x['geography_type'] == 'county'}
    today = datetime.date.today()
    wk = defaultdict(list)  # (fips, year) -> [(d1, d3)]
    for y in range(2000, today.year + 1):
        a, b = f'1/1/{y}', (f'12/31/{y}' if y < today.year else f'{today.month}/{today.day}/{y}')
        t = http_bytes(U.format(a=a, b=b)).decode('utf-8-sig')
        for r in csv.DictReader(io.StringIO(t)):
            md = r['MapDate']
            if int(md[:4]) != y or r['FIPS'] not in counties:
                continue
            wk[(r['FIPS'], y)].append((float(r['D1']), float(r['D3']), md))
    rows = []
    for (fips, y), v in sorted(wk.items()):
        n = len(v)
        partial = 'partial_year' if n < 50 else None
        base = dict(source=SRC, estimate_type='weekly map statistics', vintage='USDM weekly maps', period=f'{y} (calendar year, {n} weekly maps)', denominator=n, weeks_in_year=n, quality_flag=partial)
        rows.append(row('nea_env_drought_d1_area_mean', 'Average share of county area in drought (moderate or worse) during the year', 'county', fips, county_name(fips),
                        round(sum(x[0] for x in v) / n, 3), y, 'percent_0_100', **base))
        rows.append(row('nea_env_drought_d3_area_mean', 'Average share of county area in extreme or exceptional drought during the year', 'county', fips, county_name(fips),
                        round(sum(x[1] for x in v) / n, 3), y, 'percent_0_100', **base))
        k = sum(1 for x in v if x[0] > 50.0)
        rows.append(row('nea_env_drought_weeks_over_half', 'Weeks in the year with more than half of the county in drought (moderate or worse)', 'county', fips, county_name(fips),
                        k, y, 'count', numerator=k, **base))
    fn = 'geo_indicators_environment_usdm_county.json'
    n = write_rows(fn, rows, {'source': SRC, 'geo_levels': ['county'], 'years': [2000, today.year], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_usdm.py'})
    print(fn, n)
    M = {
        'nea_env_drought_d1_area_mean': ('Average share of county area in drought (moderate or worse) during the year', 'percent_0_100', 'share', 'lower_better', 1, 'mean', True,
                                         'Mean of the weekly percent of county area in drought category D1 (moderate) or worse, over the weekly U.S. Drought Monitor maps of the calendar year.'),
        'nea_env_drought_d3_area_mean': ('Average share of county area in extreme or exceptional drought during the year', 'percent_0_100', 'share', 'lower_better', 1, 'mean', True,
                                         'Mean of the weekly percent of county area in drought category D3 (extreme) or D4 (exceptional) over the weekly maps of the calendar year.'),
        'nea_env_drought_weeks_over_half': ('Weeks in the year with more than half of the county in drought (moderate or worse)', 'count', 'count', 'lower_better', 0, 'count', False,
                                            'Number of weekly maps in the calendar year on which more than 50 percent of the county area was in D1 or worse.'),
    }
    for ind, (label, unit, kind, d, dec, mt, comp, defn) in M.items():
        add_meta(ind, label=label, subtopic='drought', unit=unit, kind=kind, decimals=dec, direction=d, comparableAcrossRaces=comp, measureType=mt, definition=defn,
                 source=SRC, vintage='2000-latest', race_basis='not_applicable', race_basis_note='Area measure; no race detail.', estimate_type='expert-assessed weekly maps')


if __name__ == '__main__':
    main()
