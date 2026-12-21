"""CDC Heart Disease / Stroke Mortality (35+) by State/Territory and County, by SEX and RACE/ETHNICITY (data.cdc.gov, NVSS; Interactive Atlas of Heart Disease and Stroke).
Datasets (NE only): heart 48mw-5apu (2014-2016), jiwm-ppbh (2018-2020), 55yu-xksw (2019-2021), mri7-5jtw (2022-2024); stroke kgsi-35re, y5ii-knwc (2022-2024; the 2018-21 stroke vintages are not published as separate datasets).

ROOT CAUSE of data-quality fix F28 (1,116 NCHS rows dropped): the legacy extract folded the SEX stratification into the race label ('Black - Female'), which the app maps
to the race only, so sex-split rows collided with the race total. The source carries Sex (stratification1) and Race/Ethnicity (stratification2) as separate dimensions.
Corrected join here: Overall-sex rows keep the registered ids (health.heart_disease_mortality / health.stroke_mortality); Male and Female are SEPARATE ids
(<id>_male / <id>_female), so the key never collides and no app change is needed.  Also adds the five race groups the legacy extract never carried
(Hispanic, AIAN, Asian, NHPI, multiracial) and the earlier 3-year periods.  Rows already in geo_indicators_health_nchs_mortality.json are not repeated.
Combined 'Asian and Pacific Islander' (2014-16, 2018-20 vintages) is not a canonical group -> not published (recorded in the manifest).
Writes geo_indicators_health_nchs_cvd_county_state_2014_2024.json + manifests health_nchs_cvd.json / health_nchs_cvd_indicator_metadata.json."""
import collections, json, os, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c

DS = [('heart', '48mw-5apu', '2014-2016'), ('heart', 'jiwm-ppbh', '2018-2020'), ('heart', '55yu-xksw', '2019-2021'), ('heart', 'mri7-5jtw', '2022-2024'),
      ('stroke', 'kgsi-35re', '2014-2016'), ('stroke', 'y5ii-knwc', '2022-2024')]
BASE = {'heart': ('health.heart_disease_mortality', 'Heart Disease Mortality (NCHS)'), 'stroke': ('health.stroke_mortality', 'Stroke Mortality (NCHS)')}
RACE = {'Overall': ('all', 'All Races'), 'White': ('white', 'White'), 'Black': ('black', 'Black'), 'Hispanic': ('hispanic', 'Latino'),
        'American Indian or Alaska Native': ('aian', 'Native American'), 'American Indian and Alaskan Native': ('aian', 'Native American'), 'Asian': ('asian', 'Asian American'),
        'Native Hawaiian or Other Pacific Islander': ('nhpi', 'Pacific Islander'), 'More than one race': ('multiracial', 'Mixed/other')}
SEX = {'Overall': '', 'Male': '_male', 'Female': '_female'}


def pull(ds):
    out, off = [], 0
    while True:
        q = urllib.parse.urlencode({'$where': "locationabbr='NE'", '$limit': '50000', '$offset': str(off)})
        d = c.http_json(f'https://data.cdc.gov/resource/{ds}.json?{q}'); out += d; off += 50000
        if len(d) < 50000: return out


def main():
    cw = {x['geography_id']: x for x in json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'county'}
    legacy = {(r['indicator_id'], r['geo_code_long'], r['raceth'], r['year']) for r in json.load(open(os.path.join(c.OUT, 'geo_indicators_health_nchs_mortality.json')))}
    rows, seen, not_pub, dropped_existing = [], set(), collections.Counter(), 0
    for kind, ds, period in DS:
        for x in pull(ds):
            sx = x['stratification1']; rc = x['stratification2']
            if rc not in RACE:
                not_pub[(ds, rc)] += 1; continue
            rg, rl = RACE[rc]
            iid = BASE[kind][0] + SEX[sx]
            gl = 'state' if x['geographiclevel'] == 'State' else 'county'
            gid = '31' if gl == 'state' else x['locationid']
            if (iid, gid, rg, period) in legacy: dropped_existing += 1; continue
            k = (iid, gl, gid, period, rg)
            if k in seen: raise SystemExit(f'duplicate {k}')
            seen.add(k)
            v = x.get('data_value')
            lab = BASE[kind][1] + ({'': '', '_male': ', male', '_female': ', female'}[SEX[sx]])
            row = {'indicator_id': iid, 'indicator': lab, 'domain': 'health', 'geography_id': gid, 'geography_level': gl,
                   'geography_name': 'Nebraska' if gl == 'state' else (cw.get(gid) or {}).get('name') or x['locationdesc'],
                   'race_group': rg, 'raceth_label': rl, 'measure': 'rate_per_100k', 'value': None if v in (None, '') else round(float(v), 1), 'unit': 'rate_per_100k', 'year': period}
            if v in (None, ''):
                row['suppressed'] = True; row['suppression_reason'] = 'low_n' if 'nsufficient' in (x.get('data_value_footnote') or '') else 'api_no_estimate'
                if x.get('data_value_footnote'): row['footnote'] = x['data_value_footnote']
            else: row['suppressed'] = False
            row['source'] = f'NVSS-{period}'
            rows.append(row)
    rows.sort(key=lambda r: (r['indicator_id'], r['year'], r['geography_id'], r['race_group']))
    fn = 'geo_indicators_health_nchs_cvd_county_state_2014_2024.json'
    os.environ['ALLOW_OVERWRITE_OWN'] = '1'; c.write_json(fn, rows)
    md = {}
    for kind, (bid, bl) in BASE.items():
        for sfx, sl in (('_male', 'male'), ('_female', 'female')):
            md[bid + sfx] = {'label': f'{bl}, {sl}', 'domain': 'health', 'unit': 'rate_per_100k', 'kind': 'rate', 'decimals': 1, 'direction': 'lower_better', 'comparableAcrossRaces': True,
                             'definition': f"Age-standardized {'heart disease' if kind == 'heart' else 'stroke'} death rate per 100,000 adults 35+ ({sl}), 3-year average, county rates spatially smoothed (CDC/NCHS NVSS, Interactive Atlas of Heart Disease and Stroke). Race groups non-Hispanic except Hispanic.",
                             'source': 'CDC NCHS National Vital Statistics System via data.cdc.gov (Heart Disease / Stroke Mortality Data Among US Adults 35+ by State/Territory and County)', 'vintage': '2014-2024'}
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'health_nchs_cvd_indicator_metadata.json'), md, indent=1)
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'health_nchs_cvd.json'), {'domain': 'health_nchs_cvd', 'pulled_at': c.pulled_at(), 'datasets': [{'kind': k, 'id': d, 'period': p} for k, d, p in DS], 'file': {fn: {'rows': len(rows), 'suppressed_rows': sum(1 for r in rows if r['suppressed']), 'ids': sorted({r['indicator_id'] for r in rows})}},
               'rows_already_in_legacy_file_skipped': dropped_existing, 'not_published_noncanonical_race': {f'{a}|{b}': n for (a, b), n in not_pub.items()},
               'root_cause_F28': __doc__.split('\n\n')[1]}, indent=1)
    print(fn, len(rows), 'skipped existing', dropped_existing, 'noncanonical', sum(not_pub.values()))


if __name__ == '__main__':
    main()
