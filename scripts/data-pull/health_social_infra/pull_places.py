"""CDC PLACES (Local Data for Better Health, 2025 release) -> county / place / tract / ZCTA model-based prevalence for Nebraska.

Source: data.cdc.gov Socrata (no key needed): county swc5-untb, place eav7-hnsx, census tract cwsq-ngmh, ZCTA qnzd-25i4.
PLACES publishes NO race-stratified estimates, so every row is race_group 'all' (source-level: race not tabulated).
Crude prevalence is published (age-adjusted is a second series we do not mix: one id = one definition).
Writes NEW files public/data/geo_indicators_health_places_<level>_<years>.json, the provider metadata
scripts/data-pull/manifests/health_places_indicator_metadata.json (read by build-registry) and the provenance manifest
scripts/data-pull/manifests/health_places.json.  Re-runs are served from the git-ignored cache (no network).
"""
import collections, json, os, re, sys, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as c
from acs_engine import ZCTA_UNIVERSE

DATASETS = {'county': 'swc5-untb', 'place': 'eav7-hnsx', 'tract': 'cwsq-ngmh', 'zcta': 'qnzd-25i4'}
LB, HB, N = 'lower_better', 'higher_better', 'neutral'
DIRECTION = {  # measureid -> direction (prevalence of a condition/risk = lower_better; screening/preventive use = higher_better)
    'CHOLSCREEN': HB, 'CHECKUP': HB, 'MAMMOUSE': HB, 'COLON_SCREEN': HB, 'DENTAL': HB, 'BPMED': N, 'FOODSTAMP': N}


def fetch(level):
    ds = DATASETS[level]
    where = "stateabbr='NE'" if level != 'zcta' else "starts_with(locationname,'68') OR starts_with(locationname,'69')"
    q = urllib.parse.urlencode({'$where': f"({where}) AND data_value_type='Crude prevalence'", '$limit': '50000', '$order': 'locationid,measureid'})
    return c.http_json(f'https://data.cdc.gov/resource/{ds}.json?{q}')


def main():
    bridge = {x['place_fips']: x for x in json.load(open(os.path.join(c.OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))}
    cw = {(x['geography_type'], x['geography_id']): x for x in json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))}
    meta, files, manifest_src = {}, {}, []
    for level in DATASETS:
        data = fetch(level)
        rows, seen = [], set()
        for d in data:
            mid = d['measureid']; iid = f'places_{mid.lower()}_crude_pct'
            if d.get('data_value_unit') != '%': continue
            lab = f"{d['measure']} (%)"
            meta.setdefault(iid, {'label': lab, 'measureid': mid, 'category': d.get('category'), 'short': d.get('short_question_text')})
            loc = d['locationid'] if level != 'zcta' else d['locationname']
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
                gid = loc; name = (cw.get(('tract', gid)) or {}).get('name') or f"Census Tract {gid}"
            v = d.get('data_value')
            lo, hi = d.get('low_confidence_limit'), d.get('high_confidence_limit')
            sup = v in (None, '')
            row = {'indicator_id': iid, 'indicator': lab, 'domain': 'health', 'geography_id': gid}
            if level == 'place': row['place_fips'] = loc
            row['geography_level'] = level
            if name: row['geography_name'] = name
            row.update({'race_group': 'all', 'raceth_label': 'All', 'value': None if sup else round(float(v), 2), 'unit': 'percent', 'year': int(d['year'])})
            if not sup and lo not in (None, '') and hi not in (None, ''):
                moe = round((float(hi) - float(lo)) / 2 * 1.645 / 1.96, 2)  # PLACES publishes 95% CIs; convert half-width to the 90% MOE the other files use
                row['moe'] = moe
                if float(v) > 0 and (moe / 1.645) / float(v) > 0.4: row['low_reliability'] = True
            row['suppressed'] = bool(sup)
            if sup: row['suppression_reason'] = 'api_no_estimate'
            row['source'] = f"PLACES-{d['year']}"
            k = (iid, gid, row['year'])
            if k in seen: continue
            seen.add(k); rows.append(row)
        if level == 'zcta':  # every current ZIP gets an explicit row per measure; PLACES omits ZCTAs it does not model
            have = {(r['indicator_id'], r['geography_id']) for r in rows}
            yr = {r['indicator_id']: r['year'] for r in rows}
            for iid in sorted(meta):
                for z in sorted(ZCTA_UNIVERSE):
                    if (iid, z) not in have and iid in yr:
                        rows.append({'indicator_id': iid, 'indicator': meta[iid]['label'], 'domain': 'health', 'geography_id': z, 'geography_level': 'zcta',
                                     'race_group': 'all', 'raceth_label': 'All', 'value': None, 'unit': 'percent', 'year': yr[iid],
                                     'suppressed': True, 'suppression_reason': 'api_no_estimate'})
        rows.sort(key=lambda r: (r['indicator_id'], r['geography_id'], r['year']))
        yrs = sorted({r['year'] for r in rows})
        fn = f"geo_indicators_health_places_{level}_{yrs[0]}_{yrs[-1]}.json" if yrs[0] != yrs[-1] else f"geo_indicators_health_places_{level}_{yrs[0]}.json"
        files[fn] = {'rows': len(rows), 'level': level, 'dataset': DATASETS[level], 'years': yrs, 'suppressed_rows': sum(1 for r in rows if r['suppressed']),
                     'indicator_ids': sorted({r['indicator_id'] for r in rows})}
        os.environ['ALLOW_OVERWRITE_OWN'] = '1'
        c.write_json(fn, rows)
        manifest_src.append({'level': level, 'dataset_id': DATASETS[level], 'endpoint': f'https://data.cdc.gov/resource/{DATASETS[level]}.json', 'filter': 'NE + Crude prevalence', 'rows_pulled': len(data)})
        print(level, len(data), '->', fn, len(rows))
    md = {}
    for iid, m in sorted(meta.items()):
        md[iid] = {'label': m['label'], 'domain': 'health', 'unit': 'percent (0-100)', 'kind': 'share', 'decimals': 1,
                   'direction': DIRECTION.get(m['measureid'], LB), 'comparableAcrossRaces': False,
                   'definition': f"{m['label'][:-4]}, crude prevalence among adults, CDC PLACES 2025 release (BRFSS-based model-based small-area estimate). All races combined: PLACES publishes no race-specific estimates.",
                   'source': 'CDC PLACES: Local Data for Better Health, 2025 release (data.cdc.gov)', 'vintage': '2022-2023'}
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'health_places_indicator_metadata.json'), md, indent=1)
    json.dump({'domain': 'health_places', 'pulled_at': c.pulled_at(), 'sources': manifest_src, 'files': files,
               'rules': {'race': 'all only (source-level: PLACES is not race-stratified)', 'moe': '90% MOE converted from the published 95% CI half-width',
                         'suppression': 'value null + suppressed true + api_no_estimate where PLACES publishes no estimate; ZCTA rows explicit for every current ZIP',
                         'measure': 'crude prevalence only (age-adjusted is a different definition and is not mixed)'}},
              open(os.path.join(c.MANIFEST_DIR, 'health_places.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
