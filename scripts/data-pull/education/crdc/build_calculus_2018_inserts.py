"""CRDC 2017-18 calculus (wave3c decision E2, 2026-12-29): the three calculus ids (nea_edu_crdc_calculus_enrolled_count, _pct, nea_edu_crdc_access_calculus_pct) had NO 2018 row.
Cause: the 2017-18 member 'Calculus.csv' starts its header with a blank before the first quoted name (' "LEA_STATE",...'), extract_ne.py could not find the LEA_STATE column,
printed FAIL and skipped the file, so build_crdc.py never saw it. extract_ne.py now reads CSV with skipinitialspace=True.

Steps (all heavy, under heavy.lock):
  1. python -I scripts/data-pull/education/crdc/extract_ne.py 2018                  -> source-cache/crdc/2018/ne/Calculus.json (the only member that was missing)
  2. python -I scripts/data-pull/education/crdc/build_crdc.py --years 2018 --out <dir>   (a FULL 2018 build into a scratch folder; public/data is not touched)
  3. python -I scripts/data-pull/education/crdc/build_calculus_2018_inserts.py <dir>     (this script)
The full 2018 build reproduces every served row of the four 2018 geography files unchanged in value (checked cell by cell: place and ZIP identical, state/county and tier-2 county
identical except that the generator writes numerator / denominator as 9466.0 where the served file has 9466) and adds exactly the calculus rows. They are written to
scripts/data-quality/fix-keys/crdc-2018-calculus-inserts.json for the fix engine (append_rows: rows the source publishes but the file never carried; reversible), split like
split-suppressed.mjs does: rows with no value (low_n percent cells) go to the *_suppressed.json companion, the others to the main file.
If build_crdc.py is later run in full and published for 2018, the calculus rows come natively: remove rules F641-F644 from fixes.json first (check-duplicates would flag the duplicates).
"""
import sys, json, collections
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]
D = ROOT / 'public' / 'data'
OUT = Path(sys.argv[1])
FILES = ['geo_indicators_education_crdc_ext_t1_statecounty_2018.json', 'geo_indicators_education_crdc_ext_t1_place_2018.json', 'geo_indicators_education_crdc_ext_t1_zcta_2018.json']
IDS = {'nea_edu_crdc_calculus_enrolled_count', 'nea_edu_crdc_calculus_enrolled_pct', 'nea_edu_crdc_access_calculus_pct'}
load = lambda p: json.loads(Path(p).read_text(encoding='utf-8-sig'))
key = lambda r: (r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], r['year'])
rows = []; per = collections.Counter(); per_id = collections.Counter()
for f in FILES:
    served = set()
    for fn in (f, f.replace('.json', '_suppressed.json')):
        p = D / fn
        if p.exists():
            served |= {key(r) for r in load(p)}
    for r in load(OUT / f):
        if r['indicator_id'] not in IDS:
            continue
        assert key(r) not in served, ('already served', key(r))
        target = f.replace('.json', '_suppressed.json') if (r.get('value') is None and (r.get('suppressed') is True or r.get('suppression_reason'))) else f
        rows.append({'file': target, 'row': r}); per[target] += 1; per_id[r['indicator_id']] += 1
doc = ('wave3c decision E2 (2026-12-29): 2017-18 calculus cells (3 ids) from build_crdc.py --years 2018 after the extract_ne.py reader fix; see scripts/data-pull/education/crdc/build_calculus_2018_inserts.py. '
       'Row = {file, row}; the fix engine action append_rows adds the rows of its own file.')
(ROOT / 'scripts' / 'data-quality' / 'fix-keys' / 'crdc-2018-calculus-inserts.json').write_text(json.dumps({'_doc': doc, 'perFile': dict(per), 'perId': dict(per_id), 'rows': rows}, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf8')
print(json.dumps({'rows': len(rows), 'perFile': dict(per), 'perId': dict(per_id)}, indent=1))
