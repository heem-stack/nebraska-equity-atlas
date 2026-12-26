"""Census County Business Patterns: employer establishments (counties 2010-2023, ZIP codes 2018-2023) and county employment for health-care NAICS."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from framework import *

SRC = 'U.S. Census Bureau, County Business Patterns'
LABEL = {'621': 'Ambulatory health care services', '6211': 'Offices of physicians', '6212': 'Offices of dentists', '6213': 'Offices of other health practitioners',
         '6214': 'Outpatient care centers', '6215': 'Medical and diagnostic laboratories', '6216': 'Home health care services', '621910': 'Ambulance services',
         '622': 'Hospitals', '623': 'Nursing and residential care facilities', '6231': 'Nursing care facilities (skilled nursing)', '446110': 'Pharmacies and drug stores'}
STEM_C = 'geo_indicators_providers_ems_cbp_county_2010_2023'
STEM_Z = 'geo_indicators_providers_ems_cbp_zcta_2018_2023'


def build(G):
    d = json.load(open(os.path.join(c.STAGE, 'cbp.json'), encoding='utf-8'))
    for n, lab in LABEL.items():
        extra_note = ' CBP counts employer establishments only (businesses with paid employees); solo practitioners without employees are not included. NAICS code changes between 2012, 2017 and 2022 vintages are not concordance-adjusted (the codes used here are unchanged across vintages).'
        define(f'nea_prov_cbp_{n}_establishments', f'{lab}: employer establishments (County Business Patterns)', 'count', 'count', 0, 'neutral',
               f'Number of employer establishments in NAICS {n} ({lab.lower()}) in the area, as of the week including March 12. Supply of businesses, not of clinicians.' + extra_note, SRC, '2010-2023', 'facilities', measure_type='count')
        define(f'nea_prov_cbp_{n}_employees', f'{lab}: employees (County Business Patterns)', 'count', 'count', 0, 'neutral',
               f'Paid employees in NAICS {n} ({lab.lower()}) during the pay period including March 12; noise-infused and range-flagged by the Bureau, so reliability is unknown. Counties only (ZIP-level employment is withheld by the Bureau).' + extra_note, SRC, '2010-2023', 'facilities', measure_type='count',
               estimate_type='administrative count with disclosure-avoidance noise')
    n_c = 0
    for y, per in d['county'].items():
        for n, geo in per.items():
            for cty in G.ids['county']:
                if cty in geo:
                    est, emp, flag, pay = geo[cty]
                    emit(STEM_C, f'nea_prov_cbp_{n}_establishments', cty, 'county', G.name['county'][cty], est, year=int(y)); n_c += 1
                    emit(STEM_C, f'nea_prov_cbp_{n}_employees', cty, 'county', G.name['county'][cty], emp, year=int(y), quality_flag=f'emp_flag_{flag}' if flag else None); n_c += 1
                else:
                    # CBP lists only counties that have at least one establishment: absence = none (not suppression)
                    emit(STEM_C, f'nea_prov_cbp_{n}_establishments', cty, 'county', G.name['county'][cty], 0, year=int(y)); n_c += 1
    n_z = 0
    for y, per in d['zip'].items():
        for n, geo in per.items():
            for z in G.ids['zcta']:
                emit(STEM_Z, f'nea_prov_cbp_{n}_establishments', z, 'zcta', None, geo.get(z, [0])[0], year=int(y)); n_z += 1
    return {'county_rows': n_c, 'zcta_rows': n_z}
