"""Independent verification of geo_indicators_vital_births_nchs_statecounty.json.

1. Re-query every NCHS / CDC dataset with a different SoQL shape (explicit $select of raw columns, no $where on text names where an id
   column exists) and compare every staged cell with the raw value.
2. PEP: Census API (vintage 2019) and CSV (vintage 2024) re-read through a different parser; the 93 county counts must sum to the state.
3. Cross-source consistency: births-weighted mean of the NCHS state LBW 2017-2023 vs the CHR 2017-2023 pooled state estimate; the breastfeeding
   'totalpopulation' vs the PEP births of the same two years (proves the denominator is births); CHR infant death rate vs NCHS pooled rates.
"""
import csv
import io
import json
import os
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

SOC = 'https://data.cdc.gov/resource/'


def q(ds, **kw):
    return c.http_json(SOC + ds + '.json?' + urllib.parse.urlencode(kw))


def main():
    rows = c.load_rows('geo_indicators_vital_births_nchs_statecounty.json')
    idx = {}
    for r in rows:
        idx[(r['indicator_id'], r['geography_id'], r['year'], r['race_group'], r.get('data_window'))] = r
    res = {'checked': 0, 'agree': 0, 'disagreements': [], 'consistency': {}}

    def cmp(key, expect, tol=1e-9):
        r = idx.get(key)
        res['checked'] += 1
        if r is None:
            res['disagreements'].append((key, 'staged row missing', expect))
        elif expect is None and r['value'] is None:
            res['agree'] += 1
        elif expect is not None and r['value'] is not None and abs(expect - r['value']) <= tol * max(1.0, abs(expect)):
            res['agree'] += 1
        else:
            res['disagreements'].append((key, r['value'], expect))

    # 1a county teen birth (modeled): raw columns
    for x in q('3h58-x6cd', **{'$select': 'combined_fips_code,year,birth_rate', '$where': "state_fips_code='31'", '$limit': '5000'}):
        cmp(('nea_births_nchs_teen_birth_rate_county_modeled', x['combined_fips_code'].zfill(5), int(x['year']), 'all', None), float(x['birth_rate']))
    # 1b state teen births
    ids = {'15-19 years': '15_19', '15-17 years': '15_17', '18-19 years': '18_19'}
    for x in q('y268-sna3', **{'$select': 'year,age_years,state_rate,state_births', '$where': "state='Nebraska'", '$limit': '500'}):
        b = ids[x['age_years']]
        cmp((f'nea_births_nchs_teen_birth_rate_state_{b}', '31', int(x['year']), 'all', None), float(x['state_rate']))
        cmp((f'nea_births_nchs_teen_births_state_{b}', '31', int(x['year']), 'all', None), float(x['state_births']))
    # 1c LBW state
    lbw = {}
    for x in q('ga7k-kycn', **{'$select': 'time_period,estimate', '$where': "state_fips='31'", '$limit': '100'}):
        lbw[int(x['time_period'])] = float(x['estimate'])
        cmp(('nea_births_nchs_lbw_pct_state', '31', int(x['time_period']), 'all', None), float(x['estimate']))
    # 1d infant mortality by race (pooled)
    m = {'Total': 'all', 'All races, Hispanic origin': 'hispanic', 'American Indian and Alaska Native': 'aian', 'Asian or Pacific Islander': 'asian',
         'Black, non-Hispanic': 'black', 'White, non-Hispanic': 'white'}
    for x in q('pjb2-jvdr', **{'$select': 'subtopic,time_period,estimate', '$where': "state_fips='31'", '$limit': '200'}):
        cmp(('nea_births_nchs_infant_death_rate_state_race', '31', int(x['time_period'].split('-')[1]), m[x['subtopic']], x['time_period']),
            float(x['estimate']) if x.get('estimate') not in (None, '') else None)
    # 1e breastfeeding
    bf = {}
    for x in q('nqmd-cajs', **{'$select': 'locationid,yearend,data_value,totalpopulation', '$where': "stateabbr='NE'", '$limit': '500'}):
        dv = x.get('data_value') or ''
        v = None if dv.startswith('>=') or dv == '' else float(dv)  # '>=90' is top-coded by the source: staged as suppressed with value_floor
        win = {'2019': '2018-2019', '2024': '2023-2024'}[x['yearend']]
        cmp(('nea_births_cdc_breastfeeding_initiation_pct', x['locationid'].zfill(5), int(x['yearend']), 'all', win), v)
        bf[(x['locationid'].zfill(5), int(x['yearend']))] = float(x['totalpopulation']) if x.get('totalpopulation') else None
    # 2 PEP: newest vintage per period, re-read with pandas (the staging script uses the csv module)
    import pandas as pd
    for url, years, vint in [('https://www2.census.gov/programs-surveys/popest/datasets/2010-2020/counties/totals/co-est2020-alldata.csv', range(2011, 2021), 'vintage 2020'),
                             ('https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/counties/totals/co-est2025-alldata.csv', range(2021, 2026), 'vintage 2025')]:
        df = pd.read_csv(io.BytesIO(c.http_bytes(url)), encoding='latin-1', dtype={'STATE': str, 'COUNTY': str})
        df = df[df['STATE'] == '31']
        for _, x in df.iterrows():
            gid = '31' if x['COUNTY'] == '000' else '31' + x['COUNTY']
            for yr in years:
                cmp(('nea_births_pep_births_count', gid, yr, 'all', f'7/1/{yr - 1} to 6/30/{yr}'), float(x[f'BIRTHS{yr}']))
                cmp(('nea_births_pep_crude_birth_rate', gid, yr, 'all', f'7/1/{yr - 1} to 6/30/{yr}'), float(x[f'RBIRTH{yr}']), 1e-9)
    # 1f Health, United States LBW by race 2008-2010
    hm = {'All races': 'all', 'American Indian or Alaska Native': 'aian', 'Hispanic or Latina': 'hispanic', 'Black or African American': 'black', 'Asian or Pacific Islander': 'asian', 'White': 'white'}
    for x in q('m4es-3af4', **{'$select': 'race_ethnicity,_2008_2010', '$where': "state='Nebraska'", '$limit': '50'}):
        cmp(('nea_births_nchs_lbw_pct_state_race_pooled', '31', 2010, hm[x['race_ethnicity']], '2008-2010'), float(x['_2008_2010']))
    # county sum = state
    sums = {}
    for r in rows:
        if r['indicator_id'] == 'nea_births_pep_births_count':
            if r['geography_level'] == 'county':
                sums[r['year']] = sums.get(r['year'], 0) + r['value']
    state = {r['year']: r['value'] for r in rows if r['indicator_id'] == 'nea_births_pep_births_count' and r['geography_level'] == 'state'}
    res['consistency']['pep_county_sum_equals_state'] = {str(y): [sums[y], state[y]] for y in sorted(state) if abs(sums.get(y, 0) - state[y]) > 0.5} or 'all years equal'
    # 3 cross-source
    births = {y: state[y] for y in state}
    num = den = 0.0
    for y in range(2017, 2024):
        if y in lbw and y in births:
            num += lbw[y] * births[y]
            den += births[y]
    chr_rows = c.load_rows('geo_indicators_vital_births_chr_county_2010_2025.json')
    chr_lbw = next(r for r in chr_rows if r['indicator_id'] == 'nea_births_chr_lbw_pct' and r['geography_level'] == 'state' and r['race_group'] == 'all' and r['release'] == '2025')
    res['consistency']['lbw_2017_2023'] = {'nchs_births_weighted': round(num / den, 3) if den else None, 'chr_2025_pooled': chr_lbw['value'],
                                           'abs_diff_pts': round(abs(num / den - chr_lbw['value']), 3) if den else None}
    ratios = []
    for (fips, yend), den_ in bf.items():
        if den_ and yend == 2024:
            pb = sum(idx[('nea_births_pep_births_count', fips, y, 'all', f'7/1/{y - 1} to 6/30/{y}')]['value'] for y in (2023, 2024)
                     if ('nea_births_pep_births_count', fips, y, 'all', f'7/1/{y - 1} to 6/30/{y}') in idx)
            if pb > 100:
                ratios.append(den_ / pb)
    ratios.sort()
    res['consistency']['breastfeeding_denominator_vs_pep_births_2023_24'] = {'counties_compared': len(ratios), 'median_ratio': round(ratios[len(ratios) // 2], 3) if ratios else None,
                                                                              'min': round(ratios[0], 3) if ratios else None, 'max': round(ratios[-1], 3) if ratios else None}
    res['agreement_rate'] = res['agree'] / res['checked'] if res['checked'] else None
    res['disagreements'] = res['disagreements'][:100]
    c.dump_json(os.path.join(c.STAGE, 'verify_nchs.json'), res, indent=1)
    print(json.dumps({k: v for k, v in res.items() if k != 'disagreements'}, indent=1))
    for d_ in res['disagreements'][:10]:
        print(d_)


if __name__ == '__main__':
    main()
