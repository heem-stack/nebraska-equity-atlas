"""Read-only scan: for every nea_edu_* id (and the staged education ids without that prefix) count the non-suppressed rows that carry moe, se, numerator + denominator, a denominator only, or nothing.
Usage: python -I scan_precision_columns.py <out.json>       (one file in memory at a time; run under heavy.lock)
"""
import glob, json, os, sys, collections

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
DATA = os.path.join(REPO, 'public', 'data')
files = sorted(glob.glob(os.path.join(DATA, 'geo_indicators_education_*.json')) + glob.glob(os.path.join(DATA, 'education_entities', '*.json')))
S = collections.defaultdict(lambda: collections.Counter())
for f in files:
    base = os.path.basename(f)
    try:
        rows = json.load(open(f, encoding='utf-8-sig'))
    except Exception as e:
        print('skip', base, e); continue
    if not isinstance(rows, list):
        continue
    for r in rows:
        if not isinstance(r, dict):
            continue
        i = r.get('indicator_id')
        if not i or not str(i).startswith('nea_edu_'):
            continue
        c = S[i]
        c['rows'] += 1
        if r.get('suppressed') or r.get('value') is None:
            c['suppressed_or_null'] += 1; continue
        c['valued'] += 1
        c['unit:' + str(r.get('unit'))] += 1
        if r.get('moe') is not None: c['moe'] += 1
        if r.get('se') is not None: c['se'] += 1
        n, d = r.get('numerator'), r.get('denominator')
        if n is not None and d is not None: c['num_den'] += 1
        elif d is not None: c['den_only'] += 1
        elif n is not None: c['num_only'] += 1
        if r.get('moe') is None and r.get('se') is None and n is None and d is None: c['nothing'] += 1
        if r.get('range_low') is not None or r.get('raw_range_low') is not None: c['range'] += 1
    print(base, len(rows), flush=True)
json.dump({k: dict(v) for k, v in S.items()}, open(sys.argv[1], 'w'), indent=1)
print('ids', len(S))
