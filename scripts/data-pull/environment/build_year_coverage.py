"""Year coverage per series (user directive 2026-12-24: newest vintage, back to 2010 where published): for every indicator x geography level x race group
the first and last year, the years missing between them, and the reason for the start, the end and any gaps. Writes
fix-reports\\environment-year-coverage.csv. Streams each staged file once."""
import collections
import csv
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT  # noqa: E402

FR = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
# (prefix, newest published, why it starts there, why gaps)
R = [
    ('nea_env_nri_', 'v1.20 (Dec 2025) is the newest NRI', 'NRI was first published in 2020 with different scoring per version; v1.20 only is staged (earlier versions are not a comparable series); 2010 does not exist in the source', 'single release'),
    ('nea_env_svi_', 'SVI 2022 is the newest SVI (2024 not published: 404)', 'SVI 2010 is the first release with percentile ranks (2000 has raw counts only); the source publishes 2010, 2014, 2016, 2018, 2020, 2022', 'CDC/ATSDR published no SVI for 2011-2013, 2015, 2017, 2019, 2021'),
    ('nea_env_eji_', 'EJI 2024 is the newest EJI (2026 not published: 404)', 'EJI launched 2022 (2022 and 2024 releases); no earlier EJI exists', 'biennial; 2022 stages headline modules only because indicator definitions changed in 2024'),
    ('nea_env_pm25_annual_mean', 'CDC/EPA downscaler ends 2022 (no 2023 dataset)', 'model series starts 2001 (before 2010)', 'none'),
    ('nea_env_pm25_days', 'CDC/EPA downscaler ends 2022', 'starts 2001', 'none'),
    ('nea_env_ozone_annual', 'CDC/EPA downscaler ends 2022', 'starts 2001', 'none'),
    ('nea_env_ozone_days', 'CDC/EPA downscaler ends 2022', 'starts 2001', 'none'),
    ('nea_env_pm25_monitor', 'AirData 2026 (partial year) is the newest file', 'federal reference PM2.5 monitoring began 1999', 'county has no complete-year monitor in some years'),
    ('nea_env_ozone_monitor', 'AirData 2026 (partial year)', 'AirData ozone 2015-standard rows start 1999 in this extract', 'county has no complete-year monitor in some years'),
    ('nea_env_aqi_', 'AirData 2026 (partial year) is the newest file', 'AirData annual AQI starts 1980', 'counties appear only in years they had a monitor producing an AQI'),
    ('nea_env_airtox_', 'AirToxScreen 2020 (county) is the newest; tract results exist for 2011, 2014, 2017, 2018, 2019', 'EPA NATA/AirToxScreen began with 1996/1999/2002/2005 assessments; 2011 is the first assessment with a downloadable tract file at/after 2010', 'EPA published assessments for 2011, 2014, 2017, 2018, 2019, 2020 only (2012, 2013, 2015, 2016 were not assessed); 2020 has county workbooks and block regions, no tract workbook'),
    ('nea_env_fema_declarations', 'OpenFEMA through 2026-12', 'declarations since 1953 (category series from 1990 to bound rows)', 'none'),
    ('nea_env_fema_ia', 'OpenFEMA through 2026-12', 'registrations are recorded from 1978', 'years with no disaster have no row'),
    ('nea_env_nfip_claims', 'OpenFEMA 2026-11-16 snapshot', 'claims recorded from 1978', 'years with no claim in the area have no row'),
    ('nea_env_nfip_paid', 'OpenFEMA 2026-11-16 snapshot', 'claims recorded from 1978', 'years with no claim in the area have no row'),
    ('nea_env_nfip_penetration', 'FEMA penetration table as of 2026-11-18', 'FEMA publishes only the current table', 'current snapshot only'),
    ('nea_env_drought_', 'USDM weekly maps through the latest week of 2026', 'U.S. Drought Monitor began 2000', 'none'),
    ('nea_env_storm_', 'Storm Events through 2026', 'tornado 1950, hail and wind 1955, all other types 1996 (database design)', 'none (zeros are real zeros)'),
    ('nea_env_climate_', 'nClimDiv through the latest complete year', 'county series from 1895', 'current year omitted until all 12 months exist'),
    ('nea_env_energy_', 'LEAD 2022 is the newest LEAD update', 'LEAD 2018 (ACS 2016) is the oldest update still published at tract/place level on OEDI (2016, 2015 updates not staged)', 'two vintages'),
    ('nea_env_tri_', 'TRI reporting year 2025', 'TRI starts 1987', 'none'),
    ('nea_env_water_ucmr5', 'UCMR 5 through July 2026 data summary (2023-2025 cycle)', 'UCMR 5 began 2023', 'pooled cycle'),
    ('nea_env_water_ucmr3', 'UCMR 3 (2013-2015)', 'cycle pooled to its last year', 'pooled cycle'),
    ('nea_env_water_ucmr4', 'UCMR 4 (2018-2020)', 'cycle pooled to its last year', 'pooled cycle'),
    ('nea_env_water_', 'SDWIS 2026Q3 bulk file', 'SDWIS violations are in the bulk file from 2000 (earlier years incomplete)', 'see topic-environment-water.md'),
    ('nea_env_lead_', 'CDC Tracking blood lead 2022', 'Nebraska lead surveillance in the Tracking Network starts 2017', 'see topic-environment-water.md'),
    ('nea_env_radon_', 'CDC Tracking radon 2023', 'Nebraska radon tests from 2005', 'see topic-environment-water.md'),
    ('nea_env_', 'see topic report', '', ''),
]
DEFAULT = 'see topic report'


def reason(ind):
    for p, newest, start, gaps in R:
        if ind.startswith(p):
            return newest, start, gaps
    return DEFAULT, '', ''


def main():
    agg = collections.defaultdict(lambda: {'years': set(), 'label': ''})
    # atlas files (registered, shard-bound, 1990-latest) plus the unregistered long-history download companions (before 1990)
    for p in sorted(glob.glob(os.path.join(OUT, 'geo_indicators_environment_*.json'))) + sorted(glob.glob(os.path.join(OUT, 'environment_*_history_download*.json'))):
        for r in json.load(open(p, encoding='utf-8')):
            a = agg[(r['indicator_id'], r['geography_level'], r['race_group'])]
            a['years'].add(r['year'])
            a['label'] = r['indicator']
    rows = []
    for (ind, lv, race), a in sorted(agg.items()):
        ys = sorted(a['years'])
        atlas0 = min(y for y in ys if y >= 1990) if any(y >= 1990 for y in ys) else ''
        full = set(range(ys[0], ys[-1] + 1))
        miss = sorted(full - set(ys))
        newest, start, gaps = reason(ind)
        flag = 'reaches 2010' if ys[0] <= 2010 else ('single/limited release' if len(ys) <= 2 else 'starts after 2010 (source)')
        rows.append([ind, a['label'], lv, race, ys[0], ys[-1], atlas0, len(ys), (str(miss[:30]) + ('...' if len(miss) > 30 else '')) if miss else '', flag, newest, start, gaps])
    with open(os.path.join(FR, 'environment-year-coverage.csv'), 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['indicator_id', 'label', 'geography_level', 'race_group', 'first_year', 'last_year', 'first_year_in_atlas_shards', 'n_years', 'years_missing_between', 'reach_2010', 'newest_source_checked', 'why_start', 'why_gaps'])
        w.writerows(rows)
    c = collections.Counter(r[9] for r in rows)
    print(len(rows), dict(c))


if __name__ == '__main__':
    main()
