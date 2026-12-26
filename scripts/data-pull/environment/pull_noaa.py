"""NOAA NCEI (public files, no key): (1) nClimDiv county climate 1895-latest (annual mean temperature, precipitation, heating and cooling
degree days; summer maximum temperature); (2) Storm Events Database 1950-latest, county-type records only (tornado, hail, thunderstorm wind,
flood and flash flood counts; direct deaths and injuries; property and crop damage). NWS-zone events (winter storm, heat, drought, cold)
carry no county and are not assigned (see ledger). Area measures (race_group all).
Output: geo_indicators_environment_noaa_climate_county.json, geo_indicators_environment_noaa_storm_county.json"""
import collections
import csv
import gzip
import io
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_bytes, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, write_rows  # noqa: E402

CLIM = 'https://www.ncei.noaa.gov/pub/data/cirs/climdiv/'
SE = 'https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/'
ELEM = {'tmpccy': ('02', 'tavg'), 'pcpncy': ('01', 'pcp'), 'tmaxcy': ('27', 'tmax'), 'tmincy': ('28', 'tmin'), 'cddccy': ('26', 'cdd'), 'hddccy': ('25', 'hdd')}
SRC_C = 'NOAA NCEI nClimDiv county dataset'
SRC_S = 'NOAA NCEI Storm Events Database'


def listing(url, pat):
    t = http_bytes(url).decode('utf-8', 'replace')
    return sorted(set(re.findall(pat, t)))


def climate(counties):
    names = listing(CLIM, r'href="(climdiv-[a-z]{6}-v1\.0\.0-\d{8})"')
    rows = []
    for stem, (code, key) in ELEM.items():
        fn = [n for n in names if n.startswith(f'climdiv-{stem}-')][0]
        t = http_bytes(CLIM + fn).decode('utf-8', 'replace')
        for ln in t.splitlines():
            if not ln.startswith('25'):
                continue
            gid, y = '31' + ln[2:5], int(ln[7:11])
            if gid not in counties or ln[5:7] != code:
                continue
            vals = [float(x) for x in ln[11:].split()]
            if len(vals) != 12:
                continue
            miss = -99.9 if key != 'pcp' else -9.99
            if key in ('tmax',):
                sel = vals[5:8]  # Jun-Aug
            else:
                sel = vals
            if any(v <= miss + 0.001 or v < -90 for v in sel):
                continue  # incomplete period (current year): no annual value
            if key == 'tavg':
                v, ind, lab, unit, per = sum(vals) / 12, 'nea_env_climate_temp_annual', 'Annual average temperature (degrees Fahrenheit, county)', 'rate', 'degrees Fahrenheit'
            elif key == 'pcp':
                v, ind, lab, unit, per = sum(vals), 'nea_env_climate_precip_annual', 'Annual precipitation (inches, county)', 'rate', 'inches'
            elif key == 'tmax':
                v, ind, lab, unit, per = sum(sel) / 3, 'nea_env_climate_summer_tmax', 'Summer (June to August) average daily maximum temperature (degrees Fahrenheit, county)', 'rate', 'degrees Fahrenheit'
            elif key == 'cdd':
                v, ind, lab, unit, per = sum(vals), 'nea_env_climate_cooling_degree_days', 'Cooling degree days per year (county)', 'rate', 'degree days'
            elif key == 'hdd':
                v, ind, lab, unit, per = sum(vals), 'nea_env_climate_heating_degree_days', 'Heating degree days per year (county)', 'rate', 'degree days'
            else:
                continue
            rows.append(row(ind, lab, 'county', gid, county_name(gid), round(v, 3), y, unit, per=per, source=SRC_C, estimate_type='interpolated station network estimate', vintage=fn.split('-')[-1],
                            period=f'{y} (calendar year)'))
    return rows


def money(s):
    s = (s or '').strip()
    if not s:
        return 0.0
    m = re.match(r'^([\d.]+)([KMB]?)$', s)
    if not m:
        return 0.0
    return float(m.group(1)) * {'': 1, 'K': 1e3, 'M': 1e6, 'B': 1e9}[m.group(2)]


def storms(counties):
    files = listing(SE, r'href="(StormEvents_details-ftp_v1\.0_d\d{4}_c\d{8}\.csv\.gz)"')
    best = {}
    for f in files:
        y = int(re.search(r'_d(\d{4})_c', f).group(1))
        if y not in best or f > best[y]:
            best[y] = f
    agg = collections.defaultdict(lambda: collections.defaultdict(float))
    seen = set()
    zone_events = 0
    for y, f in sorted(best.items()):
        t = gzip.decompress(http_bytes(SE + f)).decode('latin-1')
        for r in csv.DictReader(io.StringIO(t)):
            if r['STATE_FIPS'] != '31':
                continue
            if r['CZ_TYPE'] != 'C':
                zone_events += 1
                continue
            gid = '31' + r['CZ_FIPS'].zfill(3)
            if gid not in counties or r['EVENT_ID'] in seen:
                continue
            seen.add(r['EVENT_ID'])
            et = r['EVENT_TYPE']
            a = agg[(gid, int(r['YEAR']))]
            if et == 'Tornado':
                a['tornado'] += 1
            if et == 'Hail':
                a['hail'] += 1
            if et in ('Thunderstorm Wind', 'Tstm Wind'):
                a['wind'] += 1
            if et in ('Flash Flood', 'Flood'):
                a['flood'] += 1
            a['casualties'] += int(r['DEATHS_DIRECT'] or 0) + int(r['INJURIES_DIRECT'] or 0)
            a['damage'] += money(r['DAMAGE_PROPERTY']) + money(r['DAMAGE_CROPS'])
    last = max(best)
    print('storm files', len(best), 'zone-type NE events not assigned to a county:', zone_events)
    spec = {'tornado': ('nea_env_storm_tornadoes', 'Tornadoes reported in the county during the year', 'count', 1950), 'hail': ('nea_env_storm_hail', 'Hail events reported in the county during the year', 'count', 1955),
            'wind': ('nea_env_storm_wind', 'Thunderstorm wind events reported in the county during the year', 'count', 1955), 'flood': ('nea_env_storm_floods', 'Flood and flash flood events reported in the county during the year', 'count', 1996),
            'casualties': ('nea_env_storm_casualties', 'Deaths and injuries directly caused by county-reported storm events during the year', 'count', 1996),
            'damage': ('nea_env_storm_damage', 'Property and crop damage from county-reported storm events during the year (dollars)', 'usd', 1996)}
    rows = []
    for gid in sorted(counties):
        for k, (ind, lab, unit, y0) in spec.items():
            for y in range(y0, last + 1):
                v = agg.get((gid, y), {}).get(k, 0.0)
                rows.append(row(ind, lab, 'county', gid, county_name(gid), round(v, 2) if unit == 'usd' else int(v), y, unit, source=SRC_S, estimate_type='reported events',
                                vintage='Storm Events compiled ' + re.search(r'_c(\d{8})', best[y]).group(1), period=f'{y} (calendar year)', quality_flag='partial_year' if y == last else None))
    return rows, spec


def main():
    counties = {x['geography_id'] for x in crosswalk() if x['geography_type'] == 'county'}
    cr = climate(counties)
    sr, spec = storms(counties)
    # write_rows keeps 1990-latest in the shard-bound file and sends 1895-1989 (climate) / 1950-1989 (storms) to the unregistered
    # environment_<name>_history_download.json companion (stat-datawriter batch2 YEAR rule)
    parts = [('geo_indicators_environment_noaa_climate_county.json', cr, SRC_C),
             ('geo_indicators_environment_noaa_storm_county.json', sr, SRC_S)]
    for fn, rs, src in parts:
        n = write_rows(fn, rs, {'source': src, 'geo_levels': ['county'], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_noaa.py'})
        print(fn, n)
    CM = {
        'nea_env_climate_temp_annual': ('Annual average temperature (degrees Fahrenheit, county)', 'degrees Fahrenheit', 1, 'neutral', 'Mean of the twelve monthly average temperatures of the calendar year (nClimDiv county dataset, 1895 onward).'),
        'nea_env_climate_precip_annual': ('Annual precipitation (inches, county)', 'inches', 1, 'neutral', 'Sum of the twelve monthly precipitation totals of the calendar year (nClimDiv).'),
        'nea_env_climate_summer_tmax': ('Summer (June to August) average daily maximum temperature (degrees Fahrenheit, county)', 'degrees Fahrenheit', 1, 'lower_better', 'Mean of the June, July and August monthly average daily maximum temperatures (nClimDiv).'),
        'nea_env_climate_cooling_degree_days': ('Cooling degree days per year (county)', 'degree days', 0, 'neutral', 'Sum of monthly cooling degree days (base 65 F) in the calendar year (nClimDiv).'),
        'nea_env_climate_heating_degree_days': ('Heating degree days per year (county)', 'degree days', 0, 'neutral', 'Sum of monthly heating degree days (base 65 F) in the calendar year (nClimDiv).'),
    }
    for ind, (lab, per, dec, d, defn) in CM.items():
        add_meta(ind, label=lab, subtopic='climate', unit='rate', per=per, kind='amount', decimals=dec, direction=d, comparableAcrossRaces=True, measureType='mean', definition=defn, source=SRC_C, vintage='1990-latest (1895-1989 in the history download)',
                 race_basis='not_applicable', race_basis_note='Area measure.', estimate_type='interpolated station-network estimate (no margin of error)')
    defs = {'tornado': 'Number of tornado records in the Storm Events Database whose county is the county, by year of occurrence (from 1950).', 'hail': 'Number of hail event records for the county (from 1955), any size.',
            'wind': 'Number of thunderstorm wind event records for the county (from 1955).', 'flood': 'Number of flood and flash flood event records for the county (from 1996, when all event types began to be recorded).',
            'casualties': 'Direct deaths plus direct injuries from county-reported events of all types (from 1996). Zone-reported events (winter storm, heat, extreme cold) are not assigned to counties.',
            'damage': 'Property plus crop damage in dollars from county-reported events of all types (from 1996), as estimated by the National Weather Service at the time (not inflation adjusted).'}
    for k, (ind, lab, unit, y0) in spec.items():
        add_meta(ind, label=lab, subtopic='storms', unit=unit, kind='count' if unit == 'count' else 'amount', decimals=0, direction='lower_better', comparableAcrossRaces=False, measureType='count' if unit == 'count' else 'total',
                 definition=defs[k] + ' Event reporting practices changed over time, so early years are undercounts.', source=SRC_S, vintage=f'1990-latest (from {y0} in the history download)', race_basis='not_applicable', race_basis_note='Area measure.', estimate_type='reported events')


if __name__ == '__main__':
    main()
