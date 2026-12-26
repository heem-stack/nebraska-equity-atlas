"""Build scripts/data-pull/manifests/health_insurance_medicaid.json and health_insurance_medicaid_indicator_metadata.json from the staged files.

Reads public/data/geo_indicators_health_insurance_*.json written by the pull scripts of this folder, the per-script META dumps in the scratch STAGE folder and the ACS spec table.
Does not touch indicator_registry.json (owned by stat-datawriter, who merges these files). Existing site ids that the backfill files extend (acs5_c27001_*, sahie_uninsured_under65_pct,
sahie_uninsured_under19_pct) keep their registry entry: no metadata is written for them.
"""
import collections
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_acs_hi as acs  # noqa: E402

UNIT = {'percent': 'percent_0_100'}
EXISTING = {'acs5_c27001_uninsured_pct', 'acs5_c27001_uninsured_19_64_pct', 'acs5_c27001_uninsured_under19_pct', 'sahie_uninsured_under65_pct', 'sahie_uninsured_under19_pct'}
ACS_SRC = ('U.S. Census Bureau, American Community Survey 5-Year Estimates, tables C27004, C27005, C27006, C27007, C27008, C27009, B27010, C27016, C27018, B27020, B27011, B27015')


def main():
    meta = {}
    for fn in ('cms_medicaid_meta', 'cms_medicare_meta', 'cms_scorecard_meta', 'sdud_meta', 'sahie_meta', 'cqh_meta', 'acs_ext_acs1_meta', 'acs_ext_legacy5_meta'):
        p = os.path.join(c.STAGE, fn + '.json')
        if os.path.exists(p):
            meta.update(json.load(open(p, encoding='utf-8')))
    for s in acs.build_specs():
        meta[s['id']] = dict(label=s['label'], domain='health_insurance', unit=s['unit'], kind=s['kind'], decimals=s['decimals'], direction=s['direction'], comparableAcrossRaces=bool(s['comparable']),
                             definition=s['definition'] + f' Universe: {s["universe"]}. Margin of error is carried on every value (90% level).', source=f'{ACS_SRC} (table {s["table"]})', vintage='2012-2024 (age-specific series start where the table uses an age-19 cut, 2017)',
                             subtopic=s['sub'], race_basis='not_applicable', race_basis_note='All races combined: the Census publishes no race iteration for this table (groups/<table>A..I returns 404).', per=s['per'])
    for k in list(meta):
        if k in EXISTING:
            del meta[k]
    for k, m in meta.items():
        m['unit'] = UNIT.get(m['unit'], m['unit'])
        m.setdefault('comparableAcrossRaces', False)
        m.setdefault('domain', 'health_insurance')
    # row-level audit: every staged id has metadata, labels unique
    files = {}
    ids = collections.defaultdict(lambda: dict(rows=0, levels=set(), races=set(), years=set(), files=set(), suppressed=0))
    for f in sorted(glob.glob(os.path.join(c.OUT, 'geo_indicators_health_insurance_*.json'))):
        rows = json.load(open(f, encoding='utf-8'))
        name = os.path.basename(f)
        files[name] = {'rows': len(rows), 'source': sorted({r['source'].split('-')[0] if r['source'].startswith('ACS') else r['source'][:60] for r in rows})[:3]}
        for r in rows:
            d = ids[r['indicator_id']]
            d['rows'] += 1
            d['levels'].add(r['geography_level'])
            d['races'].add(r['race_group'])
            d['years'].add(r['year'])
            d['files'].add(name)
            d['suppressed'] += 1 if r['suppressed'] else 0
    missing = sorted(i for i in ids if i not in meta and i not in EXISTING)
    unused = sorted(i for i in meta if i not in ids)
    labels = collections.Counter(m['label'].lower() for m in meta.values())
    dup = sorted(l for l, n in labels.items() if n > 1)
    print('files', len(files), 'ids staged', len(ids), 'metadata', len(meta), 'missing metadata', missing[:5], len(missing), 'unused metadata', len(unused), 'duplicate labels', dup[:5])
    meta = {k: v for k, v in meta.items() if k in ids}
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'health_insurance_medicaid_indicator_metadata.json'), meta, indent=1, ensure_ascii=False)
    man = {'domain': 'health_insurance', 'pulled_at': c.pulled_at(), 'topic': 'Medicaid, CHIP, Medicare and health insurance coverage', 'files': files,
           'indicators': {k: {'rows': v['rows'], 'suppressed_rows': v['suppressed'], 'geo_levels': sorted(v['levels']), 'race_groups': sorted(v['races']), 'years': [min(v['years']), max(v['years'])], 'files': sorted(v['files'])} for k, v in sorted(ids.items())},
           'scripts': sorted(os.path.basename(p) for p in glob.glob(os.path.join(os.path.dirname(__file__), '*.py'))),
           'note': 'Staged by topic-medicaid; integration by stat-datawriter. T-MSIS research files are restricted and are NOT used: only CMS aggregate tabulations published on data.medicaid.gov and data.cms.gov.'}
    c.dump_json(os.path.join(c.MANIFEST_DIR, 'health_insurance_medicaid.json'), man, indent=1, ensure_ascii=False)
    return missing, dup


if __name__ == '__main__':
    main()
