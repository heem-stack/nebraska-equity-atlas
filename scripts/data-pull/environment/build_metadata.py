"""Merge the per-script metadata (stage.add_meta) with measured coverage of the staged files into
scripts/data-pull/manifests/environment.json and environment_indicator_metadata.json (the provider-manifest pattern stat-datawriter reads).
Also writes the row and size budget (rows and estimated gzip KB per level) to <scratch>/budget.json."""
import collections
import glob
import gzip
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import MANIFEST_DIR, OUT, SCRATCH, pulled_at  # noqa: E402
from stage import META_DIR  # noqa: E402

KEEP = ('label', 'domain', 'subtopic', 'unit', 'per', 'kind', 'decimals', 'direction', 'comparableAcrossRaces', 'measureType', 'definition', 'source', 'vintage', 'race_basis', 'race_basis_note', 'estimate_type', 'note')


def main():
    meta = {}
    for p in sorted(glob.glob(os.path.join(META_DIR, 'indicators_*.json'))):
        meta.update(json.load(open(p, encoding='utf-8')))
    files = sorted(os.path.basename(p) for p in glob.glob(os.path.join(OUT, 'geo_indicators_environment_*.json')))
    cov = collections.defaultdict(lambda: {'rows': 0, 'valued': 0, 'levels': set(), 'years': set(), 'races': set(), 'files': set()})
    fman = {}
    budget = collections.defaultdict(lambda: [0, 0])
    for f in files:
        rows = json.load(open(os.path.join(OUT, f), encoding='utf-8'))
        fe = {'rows': len(rows), 'valued_rows': sum(1 for r in rows if r.get('value') is not None), 'indicators': sorted({r['indicator_id'] for r in rows}),
              'geo_levels': sorted({r['geography_level'] for r in rows}), 'years': [min(r['year'] for r in rows), max(r['year'] for r in rows)],
              'race_groups': sorted({r['race_group'] for r in rows}), 'bytes': os.path.getsize(os.path.join(OUT, f))}
        fman[f] = fe
        for r in rows:
            c = cov[r['indicator_id']]
            c['rows'] += 1
            c['valued'] += r.get('value') is not None
            c['levels'].add(r['geography_level'])
            c['years'].add(r['year'])
            c['races'].add(r['race_group'])
            c['files'].add(f)
            budget[r['geography_level']][0] += 1
        # shard cost estimate: gzip a lean row (id, geo, race, year, value) like the shard rows
        lean = [[r['indicator_id'], r['geography_id'], r['race_group'], r['year'], r.get('value'), r.get('moe'), r.get('numerator'), r.get('denominator')] for r in rows]
        gz = len(gzip.compress(json.dumps(lean, separators=(',', ':')).encode(), 6))
        for lv in {r['geography_level'] for r in rows}:
            n = sum(1 for r in rows if r['geography_level'] == lv)
            budget[lv][1] += int(gz * n / len(rows))
    out_meta, missing = {}, []
    for ind, c in sorted(cov.items()):
        m = meta.get(ind)
        if not m:
            missing.append(ind)
            continue
        e = {k: m[k] for k in KEEP if k in m}
        if e.get('race_basis') == 'not_applicable':
            e['comparableAcrossRaces'] = False  # area-only measure: no race rows exist, so it never enters a race comparison, gap or REI
        e['files'] = sorted(c['files'])
        e['coverage'] = {'rows': c['rows'], 'valued_rows': c['valued'], 'years': [min(c['years']), max(c['years'])], 'geography_levels': sorted(c['levels']), 'race_groups': sorted(c['races'])}
        if m.get('derived') or ind.endswith('_by_race'):
            e['derived'] = True
        out_meta[ind] = e
    extra = sorted(set(meta) - set(cov))
    man = {'domain': 'environmental_health', 'pulled_at': pulled_at(), 'topic': 'Environment and environmental safety (air, hazards, disasters, EJ indices, facilities, water)', 'files': fman,
           'indicators': len(out_meta), 'script': 'scripts/data-pull/environment/build_metadata.py'}
    with open(os.path.join(MANIFEST_DIR, 'environment.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(man, f, indent=1)
    with open(os.path.join(MANIFEST_DIR, 'environment_indicator_metadata.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out_meta, f, indent=1)
    json.dump({k: {'rows': v[0], 'est_gzip_kb_if_all_in_one_shard': round(v[1] / 1024, 1)} for k, v in budget.items()}, open(os.path.join(SCRATCH, 'budget.json'), 'w'), indent=1)
    print('files', len(files), 'indicators with data', len(cov), 'with metadata', len(out_meta), 'MISSING metadata:', missing, 'metadata without data:', extra)
    print(json.dumps({k: v for k, v in budget.items()}))


if __name__ == '__main__':
    main()
