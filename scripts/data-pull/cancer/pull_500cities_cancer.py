"""CDC 500 Cities (2016-2019 releases) -> Omaha and Lincoln city-level cancer prevalence and screening, data years 2014-2017 (back-fill toward the 2010 floor).

500 Cities modelled only cities of 50,000+: Nebraska has Omaha and Lincoln. Each (measure, data year) comes from the LATEST release that holds it:
CANCER 2014 (2016 release), 2015 (2017), 2016 (2018), 2017 (2019); PAPTEST / MAMMOUSE / COLON_SCREEN 2014 (2017 release) and 2016 (2019 release).
Crude prevalence only. Census-tract 500 Cities estimates (2010 tract boundaries, ~215 tracts) are NOT staged: 2010 tract geography cannot be mapped to the atlas's
2020 tracts without a boundary crosswalk (a reused tract id may cover different land): recorded in the ledger as 'boundary change'.
Definitions: PAPTEST 'Papanicolaou smear use among adult women 21-65' (own id; the 2018-2020 PLACES CERVICAL measure is a different, broader definition);
MAMMOUSE 50-74 extends places_mammouse_crude_pct; CANCER excl. skin and COLON_SCREEN 50-75 extend the ids staged by pull_places_cancer.py.
Models differ between releases (not a strict time series). Source suppression: 500 Cities publishes a limits-equal-value pair for some cities (low == high == value):
no usable interval, so ci/moe are not carried for those rows (flagged `ci_not_published`).
"""
import collections, json, os, sys
HSI = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'health_social_infra')
sys.path.insert(0, HSI)
import urllib.parse
import _common as c

REL = {2016: '9z78-nsfp', 2017: 'vurf-k5wr', 2018: 'rja3-32tc', 2019: '6vp6-wxuq'}
MEAS = {'CANCER': ('places_cancer_nonskin_crude_pct', 'Cancer (excluding skin cancer) among adults (%)', 'lower_better'),
        'MAMMOUSE': ('places_mammouse_crude_pct', 'Mammography use among women aged 50-74 years (%)', 'higher_better'),
        'COLON_SCREEN': ('places_colon_screen_50_75_crude_pct', 'Fecal occult blood test, sigmoidoscopy, or colonoscopy among adults aged 50-75 years (%)', 'higher_better'),
        'PAPTEST': ('places_paptest_crude_pct', 'Papanicolaou smear use among adult women aged 21-65 years (%)', 'higher_better')}


def main():
    bridge = {x['place_fips']: x for x in json.load(open(os.path.join(c.OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))}
    best = {}
    for rel, ds in sorted(REL.items()):
        q = urllib.parse.urlencode({'$where': "stateabbr='NE' AND geographiclevel='City' AND data_value_type='Crude prevalence' AND measureid in ('CANCER','MAMMOUSE','COLON_SCREEN','PAPTEST')", '$limit': '5000'})
        for d in c.http_json(f'https://data.cdc.gov/resource/{ds}.json?{q}'):
            best[(d['measureid'], int(d['year']), d['cityfips'])] = (rel, d)
    rows, md = [], {}
    for (mid, y, fips), (rel, d) in sorted(best.items()):
        iid, lab, dirn = MEAS[mid]
        b = bridge.get(fips)
        if not b: raise SystemExit(f'city {fips} not in place bridge')
        v, lo, hi = d.get('data_value'), d.get('low_confidence_limit'), d.get('high_confidence_limit')
        sup = v in (None, '')
        row = {'indicator_id': iid, 'indicator': lab, 'domain': 'health', 'geography_id': b['city_id'], 'place_fips': fips, 'geography_level': 'place', 'geography_name': b['name'],
               'race_group': 'all', 'raceth_label': 'All', 'value': None if sup else round(float(v), 2), 'unit': 'percent', 'year': y}
        if not sup:
            if lo not in (None, '') and hi not in (None, '') and float(lo) != float(hi):
                moe = round((float(hi) - float(lo)) / 2 * 1.645 / 1.96, 2)
                row.update({'moe': moe, 'ci_low': float(lo), 'ci_high': float(hi), 'moe_level': 0.95})
            else:
                row['ci_not_published'] = True
            if d.get('populationcount'): row['denominator'] = int(float(d['populationcount']))
        row['suppressed'] = bool(sup)
        if sup: row['suppression_reason'] = 'api_no_estimate'
        row['source'] = f'500Cities-{rel}-release'
        rows.append(row)
        md[iid] = {'label': lab, 'domain': 'health', 'subTopic': 'cancer', 'unit': 'percent (0-100)', 'kind': 'share', 'decimals': 1, 'direction': dirn, 'comparableAcrossRaces': False,
                   'definition': lab[:-4] + '. Crude prevalence, CDC 500 Cities model-based city estimate (BRFSS + Census; Omaha and Lincoln only). All races combined. Different releases use different models and are not a strict time series.',
                   'source': 'CDC 500 Cities 2016-2019 releases (data.cdc.gov)', 'vintage': '2014-2017', 'race_basis': 'not_applicable', 'measureType': 'share'}
    rows.sort(key=lambda r: (r['indicator_id'], r['geography_id'], r['year']))
    fn = 'geo_indicators_cancer_500cities_place_2014_2017.json'
    os.environ['ALLOW_OVERWRITE_OWN'] = '1'
    c.write_json(fn, rows)
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'cancer_500cities_indicator_metadata.json'), md, indent=1)
    json.dump({'domain': 'cancer_500cities', 'pulled_at': c.pulled_at(), 'releases': REL, 'file': {fn: {'rows': len(rows), 'per_indicator_year': {f'{i}|{y}': n for (i, y), n in sorted(collections.Counter((r['indicator_id'], r['year']) for r in rows).items())}}}},
              open(os.path.join(c.MANIFEST_DIR, 'cancer_500cities.json'), 'w'), indent=1)
    print(fn, len(rows))


if __name__ == '__main__':
    main()
