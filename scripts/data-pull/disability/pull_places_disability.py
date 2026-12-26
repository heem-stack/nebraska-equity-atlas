"""CDC PLACES disability measures: earlier data years (crude) and age-adjusted prevalence (new series), Nebraska county / place / tract / ZCTA.

Already staged by the health_places provider: crude prevalence, 2025 release, data year 2023 only (7 ids places_*_crude_pct).
This script adds, from the 2023, 2024 and 2025 releases (each release carries exactly ONE data year of the disability measures: 2021, 2022, 2023):
  * crude prevalence for data years 2021 and 2022 under the SAME ids (extends the year chips; 2023 is re-pulled only to be compared with the existing rows),
  * AGE-ADJUSTED prevalence for data years 2021, 2022, 2023 under new ids places_<measure>_ageadj_pct. Disability prevalence rises steeply with age, so
    crude rates mix age structure with disability; the age-adjusted series is the one to compare places.
Measures: DISABILITY (any), HEARING, VISION, COGNITION, MOBILITY, SELFCARE, INDEPLIVE. Race = all (PLACES publishes no race detail).
Model-based small-area estimates (BRFSS + Census, multilevel regression and poststratification): reliability status 'modeled'. Carries ci_low/ci_high
(95%) and moe (90%-level MOE converted from the 95% half-width, as the sibling PLACES files do).
Source: data.cdc.gov Socrata (no key), datasets listed in REL. Release notes: PLACES estimates from different releases use different model
versions; year-to-year differences are not a trend test.
Usage: python pull_places_disability.py
"""
import collections, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402
c = d.c
from acs_engine import ZCTA_UNIVERSE  # noqa: E402  (health_social_infra, on sys.path via dd_common)

REL = {  # release -> level -> dataset id (data year = release - 2)
    2023: {'county': 'h3ej-a9ec', 'place': 'krqc-563j', 'tract': 'em5e-5hvn', 'zcta': '9umn-c3jf'},
    2024: {'county': 'fu4u-a9bh', 'place': 'sd8v-uq83', 'tract': 'ai6z-tcin', 'zcta': '4r2x-hcfq'},
    2025: {'county': 'swc5-untb', 'place': 'eav7-hnsx', 'tract': 'cwsq-ngmh', 'zcta': 'qnzd-25i4'},
}
MEAS = {  # measureid -> (existing crude id, stem, definition)
    'DISABILITY': ('places_disability_crude_pct', 'Any disability among adults', 'any of the six disability types (hearing, vision, cognition, mobility, self-care, independent living)'),
    'HEARING': ('places_hearing_crude_pct', 'Hearing disability among adults', 'deafness or serious difficulty hearing'),
    'VISION': ('places_vision_crude_pct', 'Vision disability among adults', 'blindness or serious difficulty seeing even with glasses'),
    'COGNITION': ('places_cognition_crude_pct', 'Cognitive disability among adults', 'serious difficulty concentrating, remembering or making decisions'),
    'MOBILITY': ('places_mobility_crude_pct', 'Mobility disability among adults', 'serious difficulty walking or climbing stairs'),
    'SELFCARE': ('places_selfcare_crude_pct', 'Self-care disability among adults', 'difficulty dressing or bathing'),
    'INDEPLIVE': ('places_indeplive_crude_pct', 'Independent living disability among adults', 'difficulty doing errands alone such as visiting a doctor or shopping'),
}
SRC = 'CDC PLACES: Local Data for Better Health, 2023-2025 releases (data.cdc.gov)'
MIDS = ','.join(f"'{m}'" for m in MEAS)


def fetch(ds, level):
    where = "stateabbr='NE'" if level != 'zcta' else "(starts_with(locationname,'68') OR starts_with(locationname,'69'))"
    return d.soda_get(ds, {'$where': f"{where} AND measureid in ({MIDS})", '$limit': '50000', '$order': 'year,measureid,locationid'})


def main():
    bridge = d.place_bridge()
    cw = {(x['geography_type'], x['geography_id']): x for x in json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))}
    cname = {x['name'].split(' County')[0]: x['geography_id'] for x in cw.values() if x['geography_type'] == 'county'}
    out_crude, out_aa, meta, pulled = [], [], {}, {}
    for level in ('county', 'place', 'tract', 'zcta'):
        for rel, m in sorted(REL.items()):
            data = fetch(m[level], level)
            pulled[f'{level}-{rel}'] = len(data)
            for r in data:
                y = int(r['year'])
                if r.get('data_value_unit') != '%':
                    continue
                kind = r.get('data_value_type')
                if kind == 'Crude prevalence':
                    if y == 2023 and rel == 2025:
                        pass  # kept: used by verify_places.py against the existing rows; written to a separate comparison file only
                    kind_key = 'crude'
                elif kind == 'Age-adjusted prevalence':
                    kind_key = 'aa'
                else:
                    continue
                mid = r['measureid']
                crude_id, stem, defin = MEAS[mid]
                iid = crude_id if kind_key == 'crude' else crude_id.replace('_crude_pct', '_ageadj_pct')
                label = (stem + ' (%)') if kind_key == 'crude' else f'{stem}, age-adjusted (%)'
                if level == 'zcta':
                    loc = r['locationname'] if len(str(r['locationname'])) == 5 else r['locationid']
                elif level == 'county' and not r.get('locationid'):
                    loc = cname.get(r['locationname'].replace(' County', ''))
                else:
                    loc = r['locationid']
                if level == 'place':
                    b = bridge.get(loc)
                    if not b: continue
                    gid, name = b['city_id'], b['name']
                elif level == 'zcta':
                    gid, name = loc, None
                    if gid not in ZCTA_UNIVERSE: continue
                elif level == 'county':
                    gid = loc; name = (cw.get(('county', gid)) or {}).get('name') or f"{r['locationname']} County, Nebraska"
                else:
                    gid = loc; name = (cw.get(('tract', gid)) or {}).get('name') or f'Census Tract {gid}'
                v = r.get('data_value'); lo, hi = r.get('low_confidence_limit'), r.get('high_confidence_limit')
                sup = v in (None, '')
                row = {'indicator_id': iid, 'indicator': label, 'domain': 'health', 'geography_id': gid}
                if level == 'place': row['place_fips'] = loc
                row['geography_level'] = level
                if name: row['geography_name'] = name
                row.update({'race_group': 'all', 'raceth_label': 'All', 'value': None if sup else round(float(v), 2), 'unit': 'percent', 'year': y})
                if not sup and lo not in (None, '') and hi not in (None, ''):
                    moe = round((float(hi) - float(lo)) / 2 * 1.645 / 1.96, 2)
                    row.update(moe=moe, ci_low=round(float(lo), 2), ci_high=round(float(hi), 2), moe_level=0.95)
                    if float(v) > 0 and (moe / 1.645) / float(v) > 0.4: row['low_reliability'] = True
                row['suppressed'] = bool(sup)
                if sup: row['suppression_reason'] = 'api_no_estimate'
                row['source'] = f'PLACES-{rel}-release'
                row['modeled'] = True
                (out_crude if kind_key == 'crude' else out_aa).append(row)
                if kind_key == 'aa' and iid not in meta:
                    meta[iid] = {'label': label, 'domain': 'health', 'subTopic': 'disability_prevalence', 'unit': 'percent_0_100', 'kind': 'share', 'decimals': 1,
                                 'direction': 'lower_better', 'comparableAcrossRaces': False, 'measureType': 'share',
                                 'definition': (f'Age-adjusted prevalence (2000 US standard population) of adults 18 and over with {defin}, CDC PLACES model-based small-area '
                                                'estimate (BRFSS + Census, multilevel regression and poststratification). All races combined: PLACES publishes no race-specific estimates. '
                                                'Use this series, not the crude one, to compare places with different age structures.'),
                                 'source': SRC, 'vintage': '2021-2023', 'pooled': False, 'race_basis': 'not_applicable',
                                 'race_basis_note': 'PLACES (BRFSS-based model) publishes no race detail; all adults.', 'modeled': True}
        print(level, {k: v for k, v in pulled.items() if k.startswith(level)}, flush=True)

    def dedupe(rows, drop2023_crude):
        seen, res = {}, []
        for r in rows:
            k = (r['indicator_id'], r['geography_id'], r['year'])
            if k in seen:
                continue
            seen[k] = 1
            res.append(r)
        return res
    crude_all = dedupe(out_crude, False)
    # the existing provider rows already carry data year 2023; keep a comparison copy, stage only 2021-2022 for the existing ids
    crude_new = [r for r in crude_all if r['year'] in (2021, 2022)]
    crude_2023 = [r for r in crude_all if r['year'] == 2023]
    aa = dedupe(out_aa, False)
    for r in crude_new: r.pop('modeled', None)
    for r in aa: pass
    files = {}
    for name, rows in (('geo_indicators_disability_places_crude_2021_2022.json', crude_new), ('geo_indicators_disability_places_ageadj_2021_2023.json', aa)):
        rows.sort(key=lambda r: (r['indicator_id'], r['geography_level'], r['geography_id'], r['year']))
        path, nb = d.write_staged(name, rows)
        files[name] = {'rows': len(rows), 'bytes': nb, 'years': sorted({r['year'] for r in rows}), 'levels': sorted({r['geography_level'] for r in rows}),
                       'indicator_ids': sorted({r['indicator_id'] for r in rows}), 'suppressed_rows': sum(1 for r in rows if r['suppressed'])}
        print(name, len(rows), nb)
    d.c.dump_json(os.path.join(d.CACHE, 'out', 'places_crude_2023_comparison.json'), crude_2023)
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_places_indicator_metadata.json'), meta, indent=1)
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_places.json'),
                  {'domain': 'disability_places', 'pulled_at': d.pulled_at(), 'releases': REL, 'files': files, 'script': 'scripts/data-pull/disability/pull_places_disability.py',
                   'note': ('The 2021 and 2022 crude rows EXTEND the existing ids places_*_crude_pct (same definition; stat-datawriter: add these files to those registry entries, '
                            'do not create new ids). The age-adjusted series are new ids. Race = all.'), 'rows_pulled': pulled}, indent=1)


if __name__ == '__main__':
    main()
