"""Modeled ambient air quality for Nebraska counties and census tracts, 2001-2022, from the CDC National Environmental Public
Health Tracking Network datasets on data.cdc.gov (EPA downscaler model of daily PM2.5 and daily maximum 8-hour ozone).
Aggregation is done server side with SoQL (annual mean, days above the EPA standard) so the daily rows are never downloaded.
No key. County values use the population-weighted daily county prediction; tract values use the tract-centroid daily prediction.
Output: geo_indicators_environment_cdc_air_county.json, geo_indicators_environment_cdc_air_tract.json"""
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_json, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, tract_name, write_rows  # noqa: E402

S = 'https://data.cdc.gov/resource'
COUNTY = {'pm': '53mz-4zqd', 'o3': '3vxk-q2jk'}
TRACT = {'pm': {(2001, 2005): 'v5qq-ktfc', (2006, 2010): 'ujra-cbx5', (2011, 2015): 'qjxm-7fny', (2016, 2020): '96sd-hxdt', (2021, 2022): 'vpk8-vfhm'},
         'o3': {(2001, 2005): 'v76h-zdce', (2006, 2010): 'xm94-zmtx', (2011, 2015): '847z-pxin', (2016, 2020): 'hf2a-3ebq', (2021, 2022): 'b72x-p96c'}}
PM_STD = 35.0   # EPA 24-hour PM2.5 NAAQS (2006), micrograms per cubic meter
O3_STD = 70.0   # EPA 8-hour ozone NAAQS (2015), parts per billion
IDS = {
    ('pm', 'mean'): ('nea_env_pm25_annual_mean', 'Fine particle pollution (PM2.5): annual average concentration (micrograms per cubic meter, modeled)'),
    ('pm', 'days'): ('nea_env_pm25_days_over_35', 'Days with fine particle pollution (PM2.5) above 35 micrograms per cubic meter (modeled)'),
    ('o3', 'mean'): ('nea_env_ozone_annual_mean', 'Ozone: annual average of daily maximum 8-hour concentration (parts per billion, modeled)'),
    ('o3', 'days'): ('nea_env_ozone_days_over_70', 'Days with daily maximum 8-hour ozone above 70 parts per billion (modeled)'),
}
SRC = 'CDC National Environmental Public Health Tracking Network; EPA downscaler model (data.cdc.gov)'


def q(ds, params):
    return http_json(f"{S}/{ds}.json?{urllib.parse.urlencode(params)}")


def county_rows(cw):
    rows = []
    for pol, ds in COUNTY.items():
        col = 'pm25_pop_pred' if pol == 'pm' else 'o3_pop_pred'
        thr = PM_STD if pol == 'pm' else O3_STD
        res = q(ds, {'$select': f'year,countyfips,avg({col}) as m,count({col}) as n,sum(case({col}>{thr},1,true,0)) as d',
                     '$where': "statefips='31'", '$group': 'year,countyfips', '$order': 'year,countyfips', '$limit': '5000'})
        for r in res:
            gid = '31' + r['countyfips'].zfill(3)
            if gid not in cw:
                continue
            y, n = int(r['year']), int(r['n'])
            for kind, v, unit in (('mean', float(r['m']), 'rate'), ('days', int(r['d']), 'count')):
                ind, label = IDS[(pol, kind)]
                rows.append(row(ind, label, 'county', gid, county_name(gid), round(v, 4) if kind == 'mean' else v, y, unit, denominator=n,
                                n_days_with_data=n, source=SRC, estimate_type='modeled', quality_flag='modeled', vintage='EPA downscaler 2001-2022',
                                period=f'{y} (calendar year)', measure_basis='population-weighted county prediction', **({'per': 'micrograms per cubic meter' if pol == 'pm' else 'parts per billion'} if kind == 'mean' else {})))
    return rows


def tract_rows(cw):
    rows = []
    for pol in ('pm', 'o3'):
        col = 'ds_pm_pred' if pol == 'pm' else 'ds_o3_pred'
        thr = PM_STD if pol == 'pm' else O3_STD
        for (y0, y1), ds in TRACT[pol].items():
            res = q(ds, {'$select': f'year,ctfips,avg({col}) as m,count({col}) as n,sum(case({col}>{thr},1,true,0)) as d',
                         '$where': "statefips='31'", '$group': 'year,ctfips', '$order': 'year,ctfips', '$limit': '50000'})
            for r in res:
                gid = r['ctfips']
                if gid not in cw:
                    continue
                y, n = int(r['year']), int(r['n'])
                for kind, v, unit in (('mean', float(r['m']), 'rate'), ('days', int(r['d']), 'count')):
                    ind, label = IDS[(pol, kind)]
                    rows.append(row(ind, label, 'tract', gid, tract_name(gid), round(v, 4) if kind == 'mean' else v, y, unit, denominator=n,
                                    n_days_with_data=n, source=SRC, estimate_type='modeled', quality_flag='modeled', vintage='EPA downscaler 2001-2022',
                                    period=f'{y} (calendar year)', measure_basis='tract-centroid prediction', tract_boundaries='2020' if y >= 2020 else '2010',
                                    **({'per': 'micrograms per cubic meter' if pol == 'pm' else 'parts per billion'} if kind == 'mean' else {})))
    return rows


def main():
    cw = {x['geography_id'] for x in crosswalk() if x['geography_type'] in ('county', 'tract')}
    cr, tr = county_rows(cw), tract_rows(cw)
    parts = [('county', '', cr)]
    for a, b in ((2001, 2008), (2009, 2015), (2016, 2022)):  # one file <= 25 MB
        parts.append(('tract', f'_{a}_{b}', [r for r in tr if a <= r['year'] <= b]))
    for lv, sfx, rs in parts:
        fn = f'geo_indicators_environment_cdc_air_{lv}{sfx}.json'
        n = write_rows(fn, rs, {'source': SRC, 'geo_levels': [lv], 'years': sorted({r['year'] for r in rs}), 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_cdc_air.py'})
        print(fn, n)
    for (pol, kind), (ind, label) in IDS.items():
        pm = pol == 'pm'
        if kind == 'mean':
            add_meta(ind, label=label, subtopic='air_quality', unit='rate', per='micrograms per cubic meter' if pm else 'parts per billion', kind='amount', decimals=1,
                     direction='lower_better', comparableAcrossRaces=True, measureType='mean',
                     definition=('Annual mean of the daily modeled PM2.5 concentration. County: population-weighted county prediction; tract: prediction at the tract centroid. EPA downscaler model (monitor data fused with CMAQ), as distributed by the CDC Tracking Network.' if pm else
                                 'Annual mean of the daily modeled maximum 8-hour ozone concentration. County: population-weighted county prediction; tract: prediction at the tract centroid. EPA downscaler model, as distributed by the CDC Tracking Network.'),
                     source=SRC, vintage='2001-2022', race_basis='not_applicable',
                     race_basis_note='Area measure; race-weighted exposure is a separate derived series computed from ACS tract race counts.', estimate_type='modeled (no margin of error published)')
        else:
            add_meta(ind, label=label, subtopic='air_quality', unit='count', kind='count', decimals=0, direction='lower_better', comparableAcrossRaces=False, measureType='count',
                     definition=(f'Number of days in the calendar year on which the modeled daily {"PM2.5" if pm else "maximum 8-hour ozone"} concentration exceeded {"35 micrograms per cubic meter (the EPA 24-hour PM2.5 standard)" if pm else "70 parts per billion (the EPA 8-hour ozone standard)"}. A modeled day count is not a regulatory exceedance determination.'),
                     source=SRC, vintage='2001-2022', race_basis='not_applicable', race_basis_note='Area measure.', estimate_type='modeled (no margin of error published)')


if __name__ == '__main__':
    main()
