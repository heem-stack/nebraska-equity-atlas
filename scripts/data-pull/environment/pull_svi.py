"""CDC/ATSDR Social Vulnerability Index (SVI), releases 2014, 2016, 2018, 2020, 2022: overall and four theme percentile rankings
for Nebraska counties and census tracts. Public CSV download from svi.cdc.gov (no key). SVI 2010 is read through its R_PL_* columns; SVI 2000 publishes no percentile ranks (raw counts only) and is not staged.
Race: SVI percentile ranks are area measures with no race detail (race_group all). The SVI itself ranks areas partly by minority share.
Output: geo_indicators_environment_cdc_svi_county.json, geo_indicators_environment_cdc_svi_tract.json"""
import csv
import io
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import county_name, http_bytes, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, tract_name, write_rows  # noqa: E402

YEARS = [2010, 2014, 2016, 2018, 2020, 2022]  # 2010 uses R_PL_* column names; 2000 has no percentile ranks (raw counts only)
THEMES = [
    ('RPL_THEMES', 'nea_env_svi_overall', 'Social Vulnerability Index (CDC/ATSDR): overall percentile rank',
     'Overall SVI percentile rank among Nebraska areas of the same type (0 = least vulnerable, 100 = most vulnerable), sum of the four theme rankings.'),
    ('RPL_THEME1', 'nea_env_svi_theme1_socioeconomic', 'Social Vulnerability Index theme 1: socioeconomic status (percentile rank)',
     'SVI theme 1 percentile rank (poverty, unemployment, housing cost burden, no high school diploma, no health insurance; income in 2014-2018).'),
    ('RPL_THEME2', 'nea_env_svi_theme2_household', 'Social Vulnerability Index theme 2: household characteristics (percentile rank)',
     'SVI theme 2 percentile rank (age 65+, age 17 and under, disability, single-parent households, limited English; 2014-2018 labelled household composition and disability).'),
    ('RPL_THEME3', 'nea_env_svi_theme3_minority', 'Social Vulnerability Index theme 3: racial and ethnic minority status (percentile rank)',
     'SVI theme 3 percentile rank of the share of residents who are racial or ethnic minorities (all persons except non-Hispanic White alone) and, before 2020, limited English. This ranks AREAS by minority share; it is not a risk faced by a racial group.'),
    ('RPL_THEME4', 'nea_env_svi_theme4_housing_transport', 'Social Vulnerability Index theme 4: housing type and transportation (percentile rank)',
     'SVI theme 4 percentile rank (multi-unit structures, mobile homes, crowding, no vehicle, group quarters).'),
]
SRC = 'CDC/ATSDR Social Vulnerability Index'


def load(year, level):
    u = (f'https://svi.cdc.gov/Documents/Data/{year}/csv/states/Nebraska.csv' if level == 'tract'
         else f'https://svi.cdc.gov/Documents/Data/{year}/csv/states_counties/Nebraska_county.csv')
    t = http_bytes(u).decode('utf-8-sig', errors='replace')
    return list(csv.DictReader(io.StringIO(t)))


def main():
    cw = {x['geography_id'] for x in crosswalk() if x['geography_type'] in ('tract', 'county')}
    dropped = {}
    for level in ('county', 'tract'):
        rows = []
        for y in YEARS:
            for rec in load(y, level):
                gid = rec['FIPS'].strip().zfill(5 if level == 'county' else 11)
                if gid not in cw:
                    dropped[(level, y)] = dropped.get((level, y), 0) + 1
                    continue
                gname = county_name(gid) if level == 'county' else tract_name(gid)
                for f, ind, label, defn in THEMES:
                    try:
                        v = float(rec[f.replace('RPL_', 'R_PL_') if y == 2010 else f])
                    except (KeyError, ValueError):
                        v = None
                    reason = None
                    if v is None or v < 0:  # -999 = no data (zero population, group quarters or suppressed ACS)
                        v, reason = None, 'svi_no_data'
                    else:
                        v = round(v * 100, 2)
                    rows.append(row(ind, label, level, gid, gname, v, y, 'percentile', suppression_reason=reason,
                                    population=float(rec['E_TOTPOP']) if rec.get('E_TOTPOP') not in (None, '', '-999') else None,
                                    source=f'{SRC} {y} (ACS {y - 4}-{y})' if y > 2018 else f'{SRC} {y}', estimate_type='modeled rank',
                                    quality_flag='percentile_rank', vintage=f'SVI {y}',
                                    tract_boundaries=('2020' if y >= 2020 else '2010') if level == 'tract' else None, svi_field=f))
        fn = f'geo_indicators_environment_cdc_svi_{level}.json'
        n = write_rows(fn, rows, {'source': SRC, 'geo_levels': [level], 'years': YEARS, 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_svi.py'})
        print(fn, n, 'rows', 'dropped (id not in crosswalk):', {k: v for k, v in dropped.items() if k[0] == level})
    for f, ind, label, defn in THEMES:
        add_meta(ind, label=label, subtopic='social_vulnerability_hazards', unit='percentile', kind='index', decimals=0, direction='lower_better',
                 comparableAcrossRaces=False, definition=defn, source='CDC/ATSDR Social Vulnerability Index (svi.cdc.gov), releases 2010-2022',
                 vintage='SVI 2010, 2014, 2016, 2018, 2020, 2022', measureType='index', race_basis='not_applicable',
                 race_basis_note='Area rank; no race detail. Theme 3 ranks areas by their minority share.',
                 estimate_type='percentile rank within Nebraska (state-specific SVI file) of ACS-based estimates',
                 note='Ranks come from the Nebraska state-specific SVI files: each county (or tract) is ranked among the 93 Nebraska counties (or Nebraska tracts), verified min 0 / max 100 / median 50 in every release. They are NOT national ranks and are not comparable between release years (variables and tract boundaries changed).')


if __name__ == '__main__':
    main()
