"""CDC/ATSDR Environmental Justice Index (EJI), 2022 and 2024 releases (public CSV zips on eji.cdc.gov; EPA withdrew EJScreen and the White House
CEJST in 2025, the EJI is the federal tract-level successor still published). Census-tract national percentile ranks of the Environmental
Burden, Social Vulnerability and Health Vulnerability modules (+ Climate Burden in 2024), the five environmental-burden domains, and the
underlying indicator values. Files are CSV inside a zip: parsed only (never executed). Race: none (area percentile ranks / values).
Output: geo_indicators_environment_cdc_eji_tract_{2022,2024_ranks,2024_values}.json"""
import csv
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from common import http_bytes, pulled_at  # noqa: E402
from stage import add_meta, crosswalk, row, tract_name, write_rows  # noqa: E402

SRC = 'CDC/ATSDR Environmental Justice Index (EJI)'
# (column, id, label, definition) national percentile ranks (0-1 in the file, stored x100)
MODULES = [
    ('RPL_EJI', 'nea_env_eji_overall', 'Environmental Justice Index (CDC/ATSDR): overall percentile rank', 'Sum of the environmental burden, social vulnerability and health vulnerability module ranks, as a national percentile rank among U.S. census tracts (100 = most cumulative burden).'),
    ('RPL_EBM', 'nea_env_eji_env_burden', 'Environmental Justice Index: environmental burden module (percentile rank)', 'National percentile rank of the sum of the five environmental-burden domain ranks (air pollution, hazardous and toxic sites, built environment, transportation infrastructure, water pollution).'),
    ('RPL_SVM', 'nea_env_eji_social_vulnerability', 'Environmental Justice Index: social vulnerability module (percentile rank)', 'National percentile rank of the social vulnerability module (minority status, socioeconomic status, household characteristics, housing type).'),
    ('RPL_HVM', 'nea_env_eji_health_vulnerability', 'Environmental Justice Index: health vulnerability module (percentile rank)', 'National percentile rank of the health vulnerability module (prevalence of high blood pressure, asthma, cancer, diabetes and poor mental health, from CDC PLACES).'),
    ('RPL_CBM', 'nea_env_eji_climate_burden', 'Environmental Justice Index: climate burden module (percentile rank)', 'National percentile rank of the climate burden module (extreme heat days, wildfire smoke and burned area, flooding, drought, wind, tornado frequency). 2024 release only.'),
    ('RPL_EJI_CBM', 'nea_env_eji_overall_with_climate', 'Environmental Justice Index with climate burden: overall percentile rank', 'National percentile rank of the sum of the environmental burden, health vulnerability, social vulnerability and climate burden module ranks. 2024 release only.'),
    ('RPL_EBM_DOM1', 'nea_env_eji_dom_air_pollution', 'Environmental Justice Index: air pollution domain (percentile rank)', 'National percentile rank of the air pollution domain (ozone, PM2.5, diesel particulate matter, air toxics cancer risk).'),
    ('RPL_EBM_DOM2', 'nea_env_eji_dom_toxic_sites', 'Environmental Justice Index: hazardous and toxic sites domain (percentile rank)', 'National percentile rank of the proximity to hazardous and toxic sites domain (Superfund, TRI, hazardous waste, risk management plan, coal and lead mine sites).'),
    ('RPL_EBM_DOM3', 'nea_env_eji_dom_built_environment', 'Environmental Justice Index: built environment domain (percentile rank)', 'National percentile rank of the built environment domain (parks and greenspace, housing built before 1980, walkability).'),
    ('RPL_EBM_DOM4', 'nea_env_eji_dom_transportation', 'Environmental Justice Index: transportation infrastructure domain (percentile rank)', 'National percentile rank of the transportation infrastructure domain (proximity to railways, high-volume roads and airports).'),
    ('RPL_EBM_DOM5', 'nea_env_eji_dom_water_pollution', 'Environmental Justice Index: water pollution domain (percentile rank)', 'National percentile rank of the water pollution domain (share of the tract in impaired watersheds).'),
]
# indicator-level (2024): rank column, value column, id stem, label stem, value unit, per/decimals, definition of value
IND = [
    ('EPL_OZONE', 'E_OZONE', 'ozone_days', 'Ozone: days above the standard per year, 3-year average', 'rate', 'days per year', 2, 'Annual mean number of days above the ozone standard, averaged over 3 years (EJI 2024).'),
    ('EPL_PM', 'E_PM', 'pm25_days', 'Fine particle pollution (PM2.5): days above the standard per year, 3-year average', 'rate', 'days per year', 2, 'Annual mean number of days above the PM2.5 standard, averaged over 3 years (EJI 2024).'),
    ('EPL_DSLPM', 'E_DSLPM', 'diesel_pm', 'Diesel particulate matter concentration (micrograms per cubic meter)', 'rate', 'micrograms per cubic meter', 2, 'Ambient diesel particulate matter concentration (EPA AirToxScreen).'),
    ('EPL_TOTCR', 'E_TOTCR', 'air_toxics_cancer', 'Lifetime cancer risk from air toxics (cases per million people, tract)', 'rate', 'per million people', 0, 'Probability of developing cancer from air toxics over a lifetime of continuous exposure (EPA AirToxScreen, tract level; EPA reports it rounded).'),
    ('EPL_NPL', 'E_NPL', 'near_superfund', 'Share of tract within 1 mile of a Superfund (NPL) site', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of an EPA National Priorities List site.'),
    ('EPL_TRI', 'E_TRI', 'near_tri', 'Share of tract within 1 mile of a Toxic Release Inventory facility', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of an EPA Toxics Release Inventory facility.'),
    ('EPL_TSD', 'E_TSD', 'near_hazwaste', 'Share of tract within 1 mile of a hazardous waste treatment, storage or disposal facility', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of an EPA treatment, storage and disposal facility.'),
    ('EPL_RMP', 'E_RMP', 'near_rmp', 'Share of tract within 1 mile of a Risk Management Plan facility', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of an EPA Risk Management Plan chemical facility.'),
    ('EPL_PARK', 'E_PARK', 'near_park', 'Share of tract within 1 mile of a park or greenspace', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of a park or greenspace (higher is better).'),
    ('EPL_HOUAGE', 'E_HOUAGE', 'housing_pre1980', 'Housing built before 1980 (potential lead paint), percent of units, tract', 'percent_0_100', None, 1, 'Percent of housing built before 1980, a proxy for potential lead exposure (ACS).'),
    ('EPL_WLKIND', 'E_WLKIND', 'walkability', 'National Walkability Index (tract average, 1 to 20)', 'index', None, 1, 'EPA National Walkability Index averaged to the tract (higher is more walkable).'),
    ('EPL_RAIL', 'E_RAIL', 'near_rail', 'Share of tract within 1 mile of a railway', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of a railway.'),
    ('EPL_ROAD', 'E_ROAD', 'near_highway', 'Share of tract within 1 mile of a high-volume road or highway', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of a high-volume roadway or highway.'),
    ('EPL_AIRPRT', 'E_AIRPRT', 'near_airport', 'Share of tract within 1 mile of an airport', 'percent_0_100', None, 1, 'Percent of the census tract area within a 1-mile buffer of an airport.'),
    ('EPL_IMPWTR', 'E_IMPWTR', 'impaired_watershed', 'Share of tract in an impaired watershed', 'percent_0_100', None, 1, 'Percent of the census tract that intersects an impaired or impacted HUC-12 watershed (stored as a fraction in the 2024 file; converted to percent).'),
]
CBM = [('E_NEHD', 'extreme_heat_days', 'Extreme heat days per year (tract, above the tract 95th percentile of maximum temperature)', 'rate', 'days per year', 1, 'Number of extreme heat days (maximum temperature above the 95th percentile of historical maxima for the tract).'),
       ('E_SMOKE', 'smoke_days', 'Smoky days from wildfire smoke per year (tract)', 'rate', 'days per year', 1, 'Average annualized frequency of smoky days from wildfire smoke.'),
       ('E_BURN', 'burned_area', 'Burned area from wildfires per year (tract, share of area)', 'rate', 'share of tract area per year', 2, 'Average annualized burned area from wildfires, as published (fraction of tract).'),
       ('E_RFLD', 'riverine_flood_freq', 'Riverine flooding events per year (tract)', 'rate', 'events per year', 2, 'Average annualized frequency of riverine flooding events.'),
       ('E_SWND', 'strong_wind_freq', 'Strong wind events per year (tract)', 'rate', 'events per year', 2, 'Average annualized frequency of strong wind events.'),
       ('E_TRND', 'tornado_freq', 'Tornado events per year (tract)', 'rate', 'events per year', 2, 'Average annualized frequency of tornado events.'),
       ('E_DRGT', 'drought_freq', 'Drought events per year (tract)', 'rate', 'events per year', 1, 'Average annualized frequency of drought events.')]


def load(y):
    b = http_bytes(f'https://eji.cdc.gov/Documents/Data/{y}/{y}_CSV/EJI_{y}_Nebraska_CSV.zip')
    z = zipfile.ZipFile(io.BytesIO(b))
    nm = [n for n in z.namelist() if n.lower().endswith('.csv') and 'DICT' not in n.upper()][0]
    return [r for r in csv.DictReader(io.StringIO(z.read(nm).decode('latin-1'))) if r.get('GEOID')]


def fv(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f < 0 or f == -999 else f


def main():
    tracts = {x['geography_id'] for x in crosswalk() if x['geography_type'] == 'tract'}
    R = {2022: [], '2024r': [], '2024v': []}
    drop = 0
    for y in (2022, 2024):
        rows = load(y)
        for r in rows:
            gid = r['GEOID']
            if gid not in tracts:
                drop += 1
                continue
            gname = tract_name(gid)
            base = dict(source=f'{SRC} {y}', estimate_type='national percentile rank', quality_flag='percentile_rank', vintage=f'EJI {y}', tract_boundaries='2020' if y == 2024 else '2010',
                        population=fv(r.get('E_TOTPOP')))
            for col, ind, label, defn in MODULES:
                if col not in r:
                    continue
                v = fv(r[col])
                key = 2022 if y == 2022 else '2024r'
                if y == 2022 and not (col.startswith('RPL_EJI') or col in ('RPL_EBM', 'RPL_SVM', 'RPL_HVM') or '_DOM' in col):
                    continue
                if y == 2022 and col in ('RPL_CBM', 'RPL_EJI_CBM'):
                    continue
                R[key].append(row(ind, label, 'tract', gid, gname, None if v is None else round(v * 100, 2), y, 'percentile', suppression_reason=None if v is not None else 'eji_no_data', **base))
            if y == 2024:
                for rc, vc, stem, label, unit, per, dec, defn in IND:
                    v = fv(r.get(rc))
                    R['2024r'].append(row(f'nea_env_eji_rank_{stem}', f'{label}: national percentile rank', 'tract', gid, gname, None if v is None else round(v * 100, 2), y, 'percentile',
                                          suppression_reason=None if v is not None else 'eji_no_data', **base))
                    x = fv(r.get(vc))
                    if vc == 'E_IMPWTR' and x is not None:
                        x = x * 100.0
                    R['2024v'].append(row(f'nea_env_eji_value_{stem}', label, 'tract', gid, gname, None if x is None else round(x, 4), y, unit, per=per,
                                          suppression_reason=None if x is not None else 'eji_no_data', **{**base, 'estimate_type': 'modeled/spatial estimate', 'quality_flag': None}))
                for vc, stem, label, unit, per, dec, defn in CBM:
                    x = fv(r.get(vc))
                    R['2024v'].append(row(f'nea_env_eji_value_{stem}', label, 'tract', gid, gname, None if x is None else round(x, 4), y, unit, per=per,
                                          suppression_reason=None if x is not None else 'eji_no_data', **{**base, 'estimate_type': 'modeled/spatial estimate', 'quality_flag': None}))
    print('dropped (not in crosswalk):', drop)
    for key, fn in ((2022, 'geo_indicators_environment_cdc_eji_tract_2022.json'), ('2024r', 'geo_indicators_environment_cdc_eji_tract_2024_ranks.json'), ('2024v', 'geo_indicators_environment_cdc_eji_tract_2024_values.json')):
        n = write_rows(fn, R[key], {'source': SRC, 'geo_levels': ['tract'], 'pulled_at': pulled_at(), 'script': 'scripts/data-pull/environment/pull_eji.py'})
        print(fn, n)
    note = ('Ranks are national percentiles among all U.S. census tracts, so most Nebraska tracts sit below the national median on environmental burden. Methodology and several indicator definitions changed between the 2022 and 2024 releases (2022 tracts are 2010 boundaries, 2024 are 2020 boundaries): do not read the two years as a trend.')
    for col, ind, label, defn in MODULES:
        add_meta(ind, label=label, subtopic='environmental_justice', unit='percentile', kind='index', decimals=0, direction='lower_better', comparableAcrossRaces=False, measureType='index', definition=defn,
                 source='CDC/ATSDR Environmental Justice Index (eji.cdc.gov), 2022 and 2024 releases', vintage='EJI 2022, 2024', race_basis='not_applicable', race_basis_note='Area rank; the social vulnerability module ranks tracts partly by minority share, so it is not a risk borne by a racial group.',
                 estimate_type='national percentile rank', note=note)
    for rc, vc, stem, label, unit, per, dec, defn in IND:
        add_meta(f'nea_env_eji_rank_{stem}', label=f'{label}: national percentile rank', subtopic='environmental_justice', unit='percentile', kind='index', decimals=0, direction='higher_better' if stem in ('near_park', 'walkability') else 'lower_better',
                 comparableAcrossRaces=False, measureType='index', definition=f'National percentile rank (among U.S. tracts) of: {defn}', source='CDC/ATSDR Environmental Justice Index (eji.cdc.gov), 2024 release', vintage='EJI 2024',
                 race_basis='not_applicable', race_basis_note='Area rank.', estimate_type='national percentile rank', note=note)
        kw = dict(per=per) if per else {}
        add_meta(f'nea_env_eji_value_{stem}', label=label, subtopic='environmental_justice', unit=unit, kind='amount', decimals=dec, direction='higher_better' if stem in ('near_park', 'walkability') else 'lower_better',
                 comparableAcrossRaces=(unit in ('percent_0_100', 'rate')), measureType='share' if unit == 'percent_0_100' else ('mean' if unit == 'rate' else 'index'), definition=defn, source='CDC/ATSDR Environmental Justice Index (eji.cdc.gov), 2024 release',
                 vintage='EJI 2024', race_basis='not_applicable', race_basis_note='Area value.', estimate_type='modeled/spatial estimate', **kw)
    for vc, stem, label, unit, per, dec, defn in CBM:
        add_meta(f'nea_env_eji_value_{stem}', label=label, subtopic='climate_hazards', unit=unit, per=per, kind='amount', decimals=dec, direction='lower_better', comparableAcrossRaces=True, measureType='mean', definition=defn,
                 source='CDC/ATSDR Environmental Justice Index (eji.cdc.gov), 2024 release (climate burden module)', vintage='EJI 2024', race_basis='not_applicable', race_basis_note='Area value.', estimate_type='modeled')


if __name__ == '__main__':
    main()
