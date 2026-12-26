"""Metadata side of the CRDC 'all' row and share-twin fixes (2026-12-24, stat-datawriter strict-gate owner items 1-3).

  python -I scripts/data-pull/education/fixups/apply_crdc_all_row_meta.py          dry run
  python -I scripts/data-pull/education/fixups/apply_crdc_all_row_meta.py --apply  write

In scripts/data-pull/manifests/education_crdc_indicator_metadata.json:
  1. retires nea_edu_crdc_teachers_certified_share_count and nea_edu_crdc_teachers_inexperienced_share_count (value twins of the *_fte_count ids; the *_share_pct ids carry the
     numerator and denominator);
  2. rewords the race_basis sentence about the "all" row: where a school reports only some race cells and the collection has no total column, "all" pools the reported cells, so it
     is never below a single race (crdc_catalog.py make_fn, race and expo kinds).
  3. appends one sentence to every reliability_note: schools listed by the CRDC under a placeholder id (99997-99999) or missing from the CCD directory are in the state and district rows only.
Idempotent. File layout (indent 1, CRLF, no trailing newline, ensure_ascii False) is asserted before and after; nothing is written when it is not reproduced.
"""
import json, os, sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
F = os.path.join(REPO, 'scripts', 'data-pull', 'manifests', 'education_crdc_indicator_metadata.json')
APPLY = '--apply' in sys.argv
RETIRE = ('nea_edu_crdc_teachers_certified_share_count', 'nea_edu_crdc_teachers_inexperienced_share_count')
OLD = 'the "all" row is the sum of the seven (or the CRDC total column).'
NEW = ('the "all" row is the sum of the seven (or the CRDC total column; where a school reports only some race cells and the collection has no total column, '
       'the sum of the cells it does report, so "all" is never below a single race).')

raw = open(F, 'rb').read()
d = json.loads(raw.decode('utf-8'))
lay = lambda o: json.dumps(o, indent=1, ensure_ascii=False).replace('\n', '\r\n').encode('utf-8')
assert lay(d) == raw, 'layout not reproducible'
removed = [k for k in RETIRE if k in d]
for k in removed:
    del d[k]
reworded = 0
for k, v in d.items():
    rb = v.get('race_basis')
    if rb and OLD in rb:
        v['race_basis'] = rb.replace(OLD, NEW); reworded += 1
NOTE = ' Schools that the CRDC lists under a placeholder id (school number 99997 to 99999) or that the CCD directory cannot place (0.1 percent or less of CRDC enrollment in most collections, 1.6 percent in 2013-14) are in the state and district rows but not in the county, place or ZIP rows, so county totals can sit slightly below the state total.'
noted = 0
for k, v in d.items():
    rn = v.get('reliability_note')
    if rn and NOTE not in rn:
        v['reliability_note'] = rn + NOTE; noted += 1
print(f'append placeholder-school sentence to {noted} reliability notes')
print(f'retire {len(removed)} ids, reword race_basis on {reworded} ids, ids left {len(d)}')
out = lay(d)
assert json.loads(out.decode('utf-8')) == d
if APPLY and (removed or reworded or noted):
    tmp = F + '.tmp'
    open(tmp, 'wb').write(out); os.replace(tmp, F); print('written')
elif not APPLY:
    print('dry run (pass --apply to write)')
