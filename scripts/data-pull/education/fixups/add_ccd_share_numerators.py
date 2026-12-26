#!/usr/bin/env python
"""Add the exact numerator to ccd_enrollment_share rows (reliability ask: carry numerator and denominator).

    python -I scripts/data-pull/education/fixups/add_ccd_share_numerators.py            dry run
    python -I scripts/data-pull/education/fixups/add_ccd_share_numerators.py --apply

numerator = the value of the sibling ccd_enrollment_students row with the same (geography_id, geography_level, race_group, year);
for place and ZCTA the students rows live in the _p2 file. Checks value == round(100 * numerator / denominator, 2) +/- 0.51 on every
non-suppressed row; a mismatch aborts the file. Suppressed (low_n) rows get the numerator too when the sibling exists (the count is exact).
Idempotent. Compact JSON layout is reproduced byte for byte or the file is left alone. Originals go to the backup folder first.
"""
import json, os, sys, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..', 'public', 'data'))
BACKUP = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixup-backup'
APPLY = '--apply' in sys.argv
PAIRS = [  # (share file, students file)
    ('geo_indicators_education_ccd_enrollment_statecounty.json', 'geo_indicators_education_ccd_enrollment_statecounty.json'),
    ('geo_indicators_education_ccd_enrollment_place_p1.json', 'geo_indicators_education_ccd_enrollment_place_p2.json'),
    ('geo_indicators_education_ccd_enrollment_zcta_p1.json', 'geo_indicators_education_ccd_enrollment_zcta_p2.json'),
]


def load(fn):
    text = open(os.path.join(DATA, fn), encoding='utf-8', newline='').read()
    return text, json.loads(text)


def layout(rows, text):
    for ea in (False, True):
        for sep in ((',', ':'), (', ', ': ')):
            s = json.dumps(rows, separators=sep, ensure_ascii=ea)
            for tail in ('', '\n', '\r\n'):
                if s + tail == text:
                    return lambda r, sep=sep, ea=ea, tail=tail: json.dumps(r, separators=sep, ensure_ascii=ea) + tail
    return None


def key(r):
    return (r['geography_id'], r.get('geography_level') or r.get('geo_type'), r.get('race_group'), r['year'])


res = {}
for share_fn, stud_fn in PAIRS:
    text, rows = load(share_fn)
    fn_dump = layout(rows, text)
    if not fn_dump:
        print('LAYOUT NOT REPRODUCIBLE, skipped', share_fn); continue
    stud_rows = rows if stud_fn == share_fn else load(stud_fn)[1]
    stud = {key(r): r['value'] for r in stud_rows if r['indicator_id'] == 'ccd_enrollment_students'}
    added = already = nosib = bad = 0
    for r in rows:
        if r['indicator_id'] != 'ccd_enrollment_share':
            continue
        if r.get('numerator') is not None:
            already += 1; continue
        n = stud.get(key(r))
        if n is None:
            nosib += 1; continue
        d = r.get('denominator')
        if r.get('value') is not None and d:
            if abs(100.0 * n / d - r['value']) > 0.51:
                bad += 1; continue
        r['numerator'] = n
        added += 1
    res[share_fn] = dict(added=added, already=already, no_sibling=nosib, mismatch=bad)
    print(share_fn, res[share_fn])
    if bad or nosib:
        print('  ABORT (mismatch or missing sibling): not written'); continue
    if APPLY and added:
        os.makedirs(BACKUP, exist_ok=True)
        dst = os.path.join(BACKUP, share_fn)
        if not os.path.exists(dst):
            shutil.copy2(os.path.join(DATA, share_fn), dst)
        out = fn_dump(rows)
        tmp = os.path.join(DATA, share_fn + '.tmp')
        open(tmp, 'w', encoding='utf-8', newline='').write(out)
        os.replace(tmp, os.path.join(DATA, share_fn))
        print('  written', len(out))
json.dump(res, open('C:/Users/meeha/gate-scratch/stat-verify/topic-education/ccd-share-numerators-report.json', 'w'), indent=1)
