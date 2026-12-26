"""EPA AirData (AQS pre-generated files, no key): Nebraska county annual Air Quality Index summaries 1980-latest and monitor-based
annual PM2.5 mean / ozone fourth-highest 8-hour value 1999-latest, aggregated to counties that have monitors. Counties without a
monitor have no AirData row (not 0, not suppressed: the source has no value) - the modeled CDC series covers every county.
Output: geo_indicators_environment_epa_airdata_county.json"""
import csv
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_bytes, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, write_rows  # noqa: E402

BASE = 'https://aqs.epa.gov/aqsweb/airdata'
LAST = 2026
SRC = 'U.S. EPA Air Quality System (AirData pre-generated files)'


def county_ids():
    out = {}
    for x in crosswalk():
        if x['geography_type'] == 'county':
            out[x['name'].replace(' County, NE', '')] = x['geography_id']
    return out


def read_zip_csv(name):
    b = http_bytes(f'{BASE}/{name}.zip')
    z = zipfile.ZipFile(io.BytesIO(b))
    return list(csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode('utf-8-sig'))))


def f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main():
    cid = county_ids()
    rows = []
    # --- AQI summaries
    for y in range(1980, LAST + 1):
        try:
            recs = read_zip_csv(f'annual_aqi_by_county_{y}')
        except Exception as e:  # year not published
            print('AQI', y, 'skipped', str(e)[:60])
            continue
        for r in recs:
            if r['State'] != 'Nebraska':
                continue
            gid = cid[r['County']]
            nd = int(r['Days with AQI'])
            if nd <= 0:
                continue
            good = int(r['Good Days'])
            bad = sum(int(r[k]) for k in ('Unhealthy for Sensitive Groups Days', 'Unhealthy Days', 'Very Unhealthy Days', 'Hazardous Days'))
            common = dict(source=SRC, estimate_type='monitor-based', vintage=f'AirData annual_aqi_by_county_{y}', period=f'{y} (calendar year)',
                          denominator=nd, days_with_aqi=nd, quality_flag='partial_year' if nd < 0.75 * (366 if y % 4 == 0 else 365) else None)
            gname = county_name(gid)
            rows.append(row('nea_env_aqi_good_days_pct', 'Days with good air quality (AQI 50 or below), percent of days with an AQI', 'county', gid, gname,
                            round(100.0 * good / nd, 3), y, 'percent_0_100', numerator=good, **common))
            rows.append(row('nea_env_aqi_unhealthy_days', 'Days with air quality unhealthy for sensitive groups or worse (AQI above 100)', 'county', gid, gname, bad, y, 'count', numerator=bad, **common))
            rows.append(row('nea_env_aqi_median', 'Median daily Air Quality Index (AQI)', 'county', gid, gname, float(r['Median AQI']), y, 'index', **common))
            rows.append(row('nea_env_aqi_p90', '90th percentile daily Air Quality Index (AQI)', 'county', gid, gname, float(r['90th Percentile AQI']), y, 'index', **common))
            rows.append(row('nea_env_aqi_max', 'Highest daily Air Quality Index (AQI) of the year', 'county', gid, gname, float(r['Max AQI']), y, 'index', **common))
    # --- monitor concentrations
    for y in range(1999, LAST + 1):
        try:
            recs = read_zip_csv(f'annual_conc_by_monitor_{y}')
        except Exception as e:
            print('CONC', y, 'skipped', str(e)[:60])
            continue
        pm, o3 = {}, {}
        for r in recs:
            if r['State Name'] != 'Nebraska' or r['County Name'] not in cid:
                continue
            gid = cid[r['County Name']]
            if r['Parameter Name'] == 'PM2.5 - Local Conditions' and r['Metric Used'] == 'Quarterly Means of Daily Means' and r['Pollutant Standard'].startswith('PM25 Annual') and r['Completeness Indicator'] == 'Y':
                v = f(r['Arithmetic Mean'])
                if v is not None:
                    pm.setdefault(gid, {})[(r['Site Num'], r['POC'])] = v
            if r['Parameter Name'] == 'Ozone' and r['Pollutant Standard'] == 'Ozone 8-hour 2015' and r['Completeness Indicator'] == 'Y':
                v = f(r['4th Max Value'])
                if v is not None:
                    o3.setdefault(gid, {})[(r['Site Num'], r['POC'])] = v * 1000.0
        for gid, mons in pm.items():
            site = {}
            for (s, poc), v in mons.items():
                site[s] = v if s not in site else (site[s] + v) / 2.0  # mean across co-located POCs
            v = max(site.values())
            rows.append(row('nea_env_pm25_monitor_annual_mean', 'Fine particle pollution (PM2.5): highest monitor annual mean (micrograms per cubic meter, monitored)', 'county', gid, county_name(gid),
                            round(v, 3), y, 'rate', per='micrograms per cubic meter', n_monitors=len(site), source=SRC, estimate_type='monitor-based',
                            vintage=f'AirData annual_conc_by_monitor_{y}', period=f'{y} (calendar year)', quality_flag='complete_monitors_only'))
        for gid, mons in o3.items():
            site = {}
            for (s, poc), v in mons.items():
                site[s] = max(site.get(s, -1), v)
            v = max(site.values())
            rows.append(row('nea_env_ozone_monitor_4th_max', 'Ozone: highest monitor fourth-highest daily maximum 8-hour value (parts per billion, monitored)', 'county', gid, county_name(gid),
                            round(v, 1), y, 'rate', per='parts per billion', n_monitors=len(site), source=SRC, estimate_type='monitor-based',
                            vintage=f'AirData annual_conc_by_monitor_{y}', period=f'{y} (calendar year)', quality_flag='complete_monitors_only'))
    fn = 'geo_indicators_environment_epa_airdata_county.json'
    n = write_rows(fn, rows, {'source': SRC, 'geo_levels': ['county'], 'years': [1980, LAST], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_epa_airdata.py'})
    print(fn, n)
    desc = {
        'nea_env_aqi_good_days_pct': ('Days with good air quality (AQI 50 or below), percent of days with an AQI', 'percent_0_100', 'share', 'higher_better', 1, 'share', True,
                                      'Share of the days with an Air Quality Index value that were in the Good category (AQI 0-50). Only counties with at least one EPA air monitor appear; partial years are flagged.'),
        'nea_env_aqi_unhealthy_days': ('Days with air quality unhealthy for sensitive groups or worse (AQI above 100)', 'count', 'count', 'lower_better', 0, 'count', False,
                                       'Number of days in the year with an AQI above 100 (unhealthy for sensitive groups, unhealthy, very unhealthy or hazardous) at the county level, from monitor data.'),
        'nea_env_aqi_median': ('Median daily Air Quality Index (AQI)', 'index', 'index', 'lower_better', 0, 'index', False, 'Median of the daily county AQI values in the year (higher is worse).'),
        'nea_env_aqi_p90': ('90th percentile daily Air Quality Index (AQI)', 'index', 'index', 'lower_better', 0, 'index', False, '90th percentile of the daily county AQI values in the year.'),
        'nea_env_aqi_max': ('Highest daily Air Quality Index (AQI) of the year', 'index', 'index', 'lower_better', 0, 'index', False, 'Highest daily county AQI value in the year.'),
    }
    for ind, (label, unit, kind, direction, dec, mt, comp, defn) in desc.items():
        add_meta(ind, label=label, subtopic='air_quality', unit=unit, kind=kind, decimals=dec, direction=direction, comparableAcrossRaces=comp, measureType=mt if mt != 'share' else 'share',
                 definition=defn, source=SRC, vintage='1980-2025', race_basis='not_applicable', race_basis_note='Area measure from monitors; counties without monitors have no value.', estimate_type='monitor-based')
    add_meta('nea_env_pm25_monitor_annual_mean', label='Fine particle pollution (PM2.5): highest monitor annual mean (micrograms per cubic meter, monitored)', subtopic='air_quality', unit='rate',
             per='micrograms per cubic meter', kind='amount', decimals=1, direction='lower_better', comparableAcrossRaces=True, measureType='mean',
             definition='Highest annual arithmetic mean of 24-hour PM2.5 (local conditions) across complete-year EPA monitors in the county. The 2024 annual standard is 9.0 micrograms per cubic meter.',
             source=SRC, vintage='1999-2025', race_basis='not_applicable', race_basis_note='Area measure from monitors; counties without monitors have no value.', estimate_type='monitor-based')
    add_meta('nea_env_ozone_monitor_4th_max', label='Ozone: highest monitor fourth-highest daily maximum 8-hour value (parts per billion, monitored)', subtopic='air_quality', unit='rate', per='parts per billion',
             kind='amount', decimals=0, direction='lower_better', comparableAcrossRaces=True, measureType='mean',
             definition='Fourth-highest daily maximum 8-hour ozone concentration of the year at the highest complete-year EPA monitor in the county (the value used for the 8-hour standard of 70 parts per billion, which is judged on a 3-year average).',
             source=SRC, vintage='1999-2025', race_basis='not_applicable', race_basis_note='Area measure from monitors; counties without monitors have no value.', estimate_type='monitor-based')


if __name__ == '__main__':
    main()
