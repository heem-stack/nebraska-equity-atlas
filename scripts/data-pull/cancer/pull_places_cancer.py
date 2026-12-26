"""CDC PLACES earlier releases (2020-2023) -> cancer-related model-based prevalence for Nebraska county / place / tract / ZCTA, data years 2018-2021.

WHY: the atlas already stages the 2025 release (data years 2022-2023: cancer, colorectal screening 45-75, mammography). Earlier releases add
  * CERVICAL cancer screening among women 21-65 (data years 2018 and 2020; dropped from the 2024/2025 releases),
  * mammography use 50-74 for data years 2018 and 2020 (same definition: extends places_mammouse_crude_pct, same id, earlier year chips),
  * cancer prevalence 'excluding skin cancer' (2018-2021) under a DIFFERENT definition than the 2025 'non-skin or melanoma' => own id,
  * fecal occult blood / sigmoidoscopy / colonoscopy 50-75 (2018, 2020) under a different definition than the 2025 45-75 => own id.
Each (measure, data year) is taken from the LATEST release that contains it. Crude prevalence only (one id = one definition); race = all (PLACES has
no race detail); modeled estimates (BRFSS multilevel regression + poststratification): status 'modeled' in the reliability standard.
Data years >= 2022 are NOT re-pulled (already staged from the 2025 release).
Source: data.cdc.gov Socrata, no key. Re-run: python -I scripts/data-pull/cancer/pull_places_cancer.py (cached).
"""
import collections, json, os, sys
HSI = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'health_social_infra')
sys.path.insert(0, HSI)
import urllib.parse
import _common as c
from acs_engine import ZCTA_UNIVERSE

REL = {  # release year -> level -> dataset id
    2020: {'county': 'dv4u-3x3q', 'place': 'q8xq-ygsk', 'tract': '4ai3-zynv', 'zcta': 'fbbf-hgkc'},
    2021: {'county': 'pqpp-u99h', 'place': 'q8ig-wwk9', 'tract': '373s-ayzu', 'zcta': 's85h-9xpy'},
    2022: {'county': 'duw2-7jbt', 'place': 'epbn-9bv3', 'tract': 'nw2y-v4gm', 'zcta': 'gd4x-jyhw'},
    2023: {'county': 'h3ej-a9ec', 'place': 'krqc-563j', 'tract': 'em5e-5hvn', 'zcta': '9umn-c3jf'},
}
VINTAGE = {'places_mammouse_crude_pct': '2014-2023', 'places_cancer_nonskin_crude_pct': '2014-2021', 'places_colon_screen_50_75_crude_pct': '2014-2020'}  # full-range label vintage (agreed with stat-datawriter: ids shared with the legacy PLACES manifest)
MEAS = {  # PLACES measureid -> (new/extended indicator id, label, direction, definition tail)
    'CERVICAL': ('places_cervical_crude_pct', 'Cervical cancer screening among adult women aged 21-65 years (%)', 'higher_better', 'Women 21-65 up to date with cervical cancer screening (Pap test within 3 years, or HPV test / co-test within 5 years per the BRFSS definition)'),
    'MAMMOUSE': ('places_mammouse_crude_pct', 'Mammography use among women aged 50-74 years (%)', 'higher_better', 'Women 50-74 who had a mammogram in the past 2 years'),
    'CANCER': ('places_cancer_nonskin_crude_pct', 'Cancer (excluding skin cancer) among adults (%)', 'lower_better', 'Adults ever told they had cancer other than skin cancer (this earlier definition excludes melanoma, unlike the 2025-release series)'),
    'COLON_SCREEN': ('places_colon_screen_50_75_crude_pct', 'Fecal occult blood test, sigmoidoscopy, or colonoscopy among adults aged 50-75 years (%)', 'higher_better', 'Adults 50-75 up to date on colorectal cancer screening (FOBT in past year, sigmoidoscopy in 5 years, or colonoscopy in 10 years); the 2025-release series uses ages 45-75'),
}
CNAME = {}
MAXYEAR = 2021 + 1  # exclusive: data years >= 2022 are staged from the 2025 release
# data years that identify the EARLIER definition inside the same measureid (the 2022+ rows have a different measure text)


def fetch(ds, level):
    where = "stateabbr='NE'" if level != 'zcta' else "(starts_with(locationname,'68') OR starts_with(locationname,'69'))"
    q = urllib.parse.urlencode({'$where': f"{where} AND data_value_type='Crude prevalence' AND measureid in ('CERVICAL','MAMMOUSE','CANCER','COLON_SCREEN')", '$limit': '50000', '$order': 'year,measureid'})
    return c.http_json(f'https://data.cdc.gov/resource/{ds}.json?{q}')


def main():
    bridge = {x['place_fips']: x for x in json.load(open(os.path.join(c.OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))}
    cw = {(x['geography_type'], x['geography_id']): x for x in json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))}
    CNAME.update({x['name'].split(' County')[0]: x['geography_id'] for x in cw.values() if x['geography_type'] == 'county'})
    files, manifest, md = {}, [], {}
    for level in ('county', 'place', 'tract', 'zcta'):
        best = {}  # (measureid, data year, geoid) -> (release, record)
        pulled = {}
        for rel in sorted(REL):
            data = fetch(REL[rel][level], level)
            pulled[rel] = len(data)
            for d in data:
                y = int(d['year'])
                if y >= MAXYEAR or d.get('data_value_unit') != '%':
                    continue
                if level == 'zcta':
                    loc = d['locationname'] if len(str(d['locationname'])) == 5 else d['locationid']
                elif level == 'county' and not d.get('locationid'):
                    loc = CNAME.get(d['locationname'].replace(' County', ''))  # 2020 release: county name only
                    if not loc: raise SystemExit('unmapped county ' + d['locationname'])
                else:
                    loc = d['locationid']
                best[(d['measureid'], y, loc)] = (rel, d)  # later release overwrites earlier
        rows, seen = [], set()
        for (mid, y, loc), (rel, d) in sorted(best.items()):
            iid, lab, dirn, defin = MEAS[mid]
            md[iid] = {'label': lab, 'domain': 'health', 'subTopic': 'cancer', 'unit': 'percent (0-100)', 'kind': 'share', 'decimals': 1, 'direction': dirn, 'comparableAcrossRaces': False,
                       'definition': defin + '. Crude prevalence, CDC PLACES model-based small-area estimate (BRFSS + Census, multilevel regression and poststratification). All races combined: PLACES publishes no race-specific estimates. Estimates from different PLACES releases use different models and are not a strict time series.',
                       'source': 'CDC PLACES: Local Data for Better Health, 2020-2023 releases (data.cdc.gov)', 'vintage': VINTAGE.get(iid, '2018-2021'), 'race_basis': 'not_applicable', 'measureType': 'share'}
            if level == 'place':
                b = bridge.get(loc)
                if not b: continue
                gid, name = b['city_id'], b['name']
            elif level == 'zcta':
                gid, name = loc, None
                if gid not in ZCTA_UNIVERSE: continue
            elif level == 'county':
                gid = loc; name = (cw.get(('county', gid)) or {}).get('name') or f"{d['locationname']} County, Nebraska"
            else:
                gid = loc; name = (cw.get(('tract', gid)) or {}).get('name') or f'Census Tract {gid}'
            v = d.get('data_value'); lo, hi = d.get('low_confidence_limit'), d.get('high_confidence_limit')
            sup = v in (None, '')
            row = {'indicator_id': iid, 'indicator': lab, 'domain': 'health', 'geography_id': gid}
            if level == 'place': row['place_fips'] = loc
            row['geography_level'] = level
            if name: row['geography_name'] = name
            row.update({'race_group': 'all', 'raceth_label': 'All', 'value': None if sup else round(float(v), 2), 'unit': 'percent', 'year': y})
            if not sup and lo not in (None, '') and hi not in (None, ''):
                moe = round((float(hi) - float(lo)) / 2 * 1.645 / 1.96, 2)
                row['moe'] = moe
                row['ci_low'], row['ci_high'], row['moe_level'] = round(float(lo), 2), round(float(hi), 2), 0.95
                if float(v) > 0 and (moe / 1.645) / float(v) > 0.4: row['low_reliability'] = True
            row['suppressed'] = bool(sup)
            if sup: row['suppression_reason'] = 'api_no_estimate'
            row['source'] = f'PLACES-{rel}-release'
            k = (iid, gid, y)
            if k in seen: continue
            seen.add(k); rows.append(row)
        rows.sort(key=lambda r: (r['indicator_id'], r['geography_id'], r['year']))
        fn = f'geo_indicators_cancer_places_{level}_2018_2021.json'
        os.environ['ALLOW_OVERWRITE_OWN'] = '1'
        c.write_json(fn, rows)
        files[fn] = {'rows': len(rows), 'level': level, 'years': sorted({r['year'] for r in rows}), 'suppressed_rows': sum(1 for r in rows if r['suppressed']),
                     'indicator_ids': sorted({r['indicator_id'] for r in rows}), 'rows_pulled_by_release': pulled,
                     'per_indicator_year': {f"{i}|{y}": n for (i, y), n in sorted(collections.Counter((r['indicator_id'], r['year']) for r in rows).items())}}
        print(level, pulled, '->', fn, len(rows))
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'cancer_places_indicator_metadata.json'), md, indent=1)
    json.dump({'domain': 'cancer_places', 'pulled_at': c.pulled_at(), 'releases': REL, 'files': files,
               'rules': {'race': 'all only', 'years': 'data years 2018-2021 (>=2022 already staged from the 2025 release)', 'measure': 'crude prevalence only', 'moe': '90% MOE converted from the 95% CI half-width, ci_low/ci_high carried'}},
              open(os.path.join(c.MANIFEST_DIR, 'cancer_places.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
