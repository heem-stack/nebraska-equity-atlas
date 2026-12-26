"""Manifests + indicator metadata for the Census-sourced disability series (acs + pums), and a registry-collision check.

Writes scripts/data-pull/manifests/disability_acs.json, disability_acs_indicator_metadata.json (covers ids from acs_pull.py AND pums_pull.py).
Checks every id and every label against public/data/indicator_registry.json (case-insensitive; finding stat-datawriter-15: labels must be unique).
Usage: python build_manifest.py
"""
import collections, glob, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import dd_common as d  # noqa: E402
import acs_specs  # noqa: E402

ACS_SRC = 'U.S. Census Bureau, American Community Survey 5-Year Estimates, table(s) {t}'
PUMS_NOTE = ('Race split (state, Douglas, Lancaster and Sarpy counties) is computed from ACS 5-year PUMS microdata on the same race basis as the ACS race-iteration tables: '
             'White = non-Hispanic White alone; Black, Asian, American Indian/Alaska Native, Native Hawaiian/Pacific Islander, Other and Two or more races = race ALONE of any Hispanic origin; '
             'Hispanic = any race. Margins of error come from the 80 ACS replicate weights. Categories overlap (Hispanic people are also in a race-alone group): never sum them.')
NO_RACE_NOTE = 'All persons only: the ACS publishes no race breakdown for this table, so no race-specific values exist.'


def main():
    specs = acs_specs.build()
    files = {}
    for p in sorted(glob.glob(os.path.join(d.OUT, 'geo_indicators_disability_acs*.json')) + glob.glob(os.path.join(d.OUT, 'geo_indicators_disability_pums*.json'))):
        rows = json.load(open(p, encoding='utf-8'))
        name = os.path.basename(p)
        files[name] = {'rows': len(rows), 'indicator_ids': len({r['indicator_id'] for r in rows}),
                       'levels': sorted({r['geography_level'] for r in rows}), 'races': sorted({r['race_group'] for r in rows}),
                       'years': sorted({str(r['year']) for r in rows}), 'suppressed_rows': sum(1 for r in rows if r.get('suppressed')),
                       'published_rows': sum(1 for r in rows if not r.get('suppressed'))}
    pums_ids = set()
    for p in glob.glob(os.path.join(d.OUT, 'geo_indicators_disability_pums*.json')):
        pums_ids |= {r['indicator_id'] for r in json.load(open(p, encoding='utf-8'))}
    meta = {}
    for s in specs:
        has_race = s['id'] in pums_ids
        sex_note = ' Sex-specific versions are staged for the state and the 93 counties only.' if s.get('sex') else ''
        meta[s['id']] = {
            'label': s['label'], 'domain': s['domain'], 'subTopic': s['sub'],
            'unit': 'usd' if s['unit'] == 'usd' else 'percent_0_100', 'kind': s['kind'], 'decimals': s['decimals'], 'direction': s['direction'],
            'comparableAcrossRaces': bool(has_race), 'measureType': s['measureType'],
            'definition': s['definition'] + sex_note, 'source': ACS_SRC.format(t=s['table'] + ('; PUMS microdata for the race rows' if has_race else '')),
            'vintage': '2012-2024 (5-year estimates; tract 2013-2024; PUMS race rows 2012-2024)', 'pooled': False,
            'race_basis': 'acs_iteration' if has_race else 'not_applicable', 'race_basis_note': PUMS_NOTE if has_race else NO_RACE_NOTE,
            'universe': s['universe'],
        }
    for iid, m in meta.items():
        m['indicator_family'] = 'acs5_disability'
    # collision check
    reg = json.load(open(os.path.join(d.OUT, 'indicator_registry.json'), encoding='utf-8'))['indicators']
    reg_labels = {(v.get('label') or '').lower(): k for k, v in reg.items()}
    reg_labels.update({(v.get('labelRaw') or '').lower(): k for k, v in reg.items()})
    coll = []
    seen = collections.Counter(m['label'].lower() for m in meta.values())
    for iid, m in meta.items():
        # an id already in the registry is fine (stat-datawriter merges provider manifests); a label owned by ANOTHER id is a collision
        if m['label'].lower() in reg_labels and reg_labels[m['label'].lower()] != iid:
            coll.append((iid, 'label equals registry label of ' + reg_labels[m['label'].lower()]))
        if seen[m['label'].lower()] > 1:
            coll.append((iid, 'duplicate label inside this family'))
    print('ids', len(meta), 'collisions', len(coll), coll[:5])
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_acs_indicator_metadata.json'), meta, indent=1)
    man = {'domain': 'disability_acs', 'pulled_at': d.pulled_at(),
           'source': 'api.census.gov /data/<yr>/acs/acs5 (tables B18102-B18107, B18135, B18140, C18108, C18120, C18121, C18130, C18131) and /acs/acs5/pums (race split)',
           'script': ['scripts/data-pull/disability/acs_pull.py', 'scripts/data-pull/disability/pums_pull.py'], 'files': files,
           'note': ('Back-filled to the first vintage the Census API serves (2012 = 2008-2012; the API holds no B18 disability tables for 2009-2011). State and county 2012-2024; place and ZCTA 2012-2024; tract 2013-2024 '
                    '(vintages 2013-2019 on 2010 boundaries, 2020+ on 2020 boundaries; `tract_boundaries`). Suppressed cells at place, ZCTA and tract are staged as rows only for the 2019 and 2024 vintages '
                    '(`geo_indicators_disability_acs_suppressed_*`); for the other vintages their counts per reason are in scripts/data-pull/.cache/disability/out/acs_backfill_summary.json. '
                    'geo_indicators_disability_acs_b18101_race_2012..2014.json EXTEND the four existing ids acs5_b18101_disability*_pct (any disability by race, same labels) back to 2012: add them to those registry entries, do not create new ids. '
                    'B18135 is published from 2017: earlier vintages use different age bands and are not mixed in.')}
    d.c.dump_json(os.path.join(d.MANIFEST_DIR, 'disability_acs.json'), man, indent=1)
    d.c.dump_json(os.path.join(d.CACHE, 'out', 'collisions_acs.json'), coll, indent=1)
    print({k: v['rows'] for k, v in files.items()})


if __name__ == '__main__':
    main()
