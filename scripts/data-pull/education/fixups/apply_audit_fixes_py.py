#!/usr/bin/env python
"""Python twin of apply_audit_fixes.mjs for the staged files whose float formatting (70147.0) JavaScript cannot reproduce.

    python -I scripts/data-pull/education/fixups/apply_audit_fixes_py.py            dry run
    python -I scripts/data-pull/education/fixups/apply_audit_fixes_py.py --apply

Same rules as the .mjs (fix 2 low_n, fix 3 measure, fix 4 ratio unit, fix 5 exposure numerator); it processes every untracked staged file
whose layout it can reproduce byte for byte and that still needs a change (idempotent), after taking fix-reports/heavy.lock.
Originals are copied to the backup folder first (outside the repo).
"""
import json, os, sys, time, shutil, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
DATA = os.path.join(REPO, 'public', 'data')
ENT = os.path.join(DATA, 'education_entities')
LOCK = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock'
BACKUP = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixup-backup'
REPORT = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixups-report-py.json'
APPLY = '--apply' in sys.argv
RATIO_IDS = {'nea_edu_ccd_student_teacher_ratio', 'nea_edu_ccd_lea_students_per_counselor'}
EXPO_IDS = {'nea_edu_crdc_teachers_certified_exposure_pct', 'nea_edu_crdc_teachers_inexperienced_exposure_pct'}
FAMS = ('assess', 'ccd', 'census', 'crdc_ext', 'highered', 'naep')
st = {'lowN': {}, 'expo': 0, 'expoBad': 0, 'ratio': 0, 'measure': 0, 'dupAfter': {}, 'unstyled': [], 'touched': [], 'rewritten': 0}


def is_num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def is_pct(u):
    return u in ('percent_0_100', 'percent')


def low_n(r, fam):
    if not is_pct(r.get('unit')) or not is_num(r.get('denominator')) or r['denominator'] >= 100:
        return False
    if r.get('suppressed') is True or not is_num(r.get('value')):
        return False
    r['raw_value_suppressed'] = r['value']
    r['value'] = None
    if 'range_low' in r or 'range_high' in r:
        r['raw_range_low'] = r.get('range_low'); r['raw_range_high'] = r.get('range_high')
        r['range_low'] = None; r['range_high'] = None
    for k in ('se', 'moe', 'moe_level'):
        if k in r:
            r[k] = None
    r['suppressed'] = True
    r['suppression_reason'] = 'low_n'
    qf = r.get('quality_flag')
    r['quality_flag'] = 'suppressed_low_n (denominator under 100)' + ('; was: ' + qf if qf else '')
    st['lowN'][fam] = st['lowN'].get(fam, 0) + 1
    return True


def expo(r):
    if r.get('indicator_id') not in EXPO_IDS or not is_num(r.get('numerator')) or not is_num(r.get('denominator')) or not r['denominator']:
        return False
    ref = r['value'] if is_num(r.get('value')) else (r['raw_value_suppressed'] if is_num(r.get('raw_value_suppressed')) else None)
    den = r['denominator']
    reproduces = lambda n: abs(100 * n / den - ref) <= 0.06
    old = (not reproduces(r['numerator'])) if ref is not None else r['numerator'] > den * 1.0001
    if not old:
        return False
    r['numerator'] = round(r['numerator'] / 100, 4)
    if ref is not None and not reproduces(r['numerator']):
        st['expoBad'] += 1
    st['expo'] += 1
    return True


def ratio(r):
    if r.get('indicator_id') in RATIO_IDS and r.get('unit') == 'rate':
        r['unit'] = 'ratio'; st['ratio'] += 1
        return True
    return False


def measure_of(r):
    iid = str(r.get('indicator_id'))
    if r.get('grade_edfacts') is not None:
        return 'grade=%s' % r['grade_edfacts']
    if r.get('grade') is not None and iid.startswith('nea_edu_nde_'):
        return 'grade=%s' % r['grade']
    if iid.startswith('nea_edu_naep_'):
        parts = []
        if r.get('student_group_code') is not None:
            parts.append('student_group=%s' % r['student_group_code'])
        if r.get('sample'):
            parts.append('sample=%s' % r['sample'])
        return ';'.join(parts) if parts else None
    return None


def candidates(rows):
    for ea in (False, True):
        enc = lambda x: json.dumps(x, separators=(',', ':'), ensure_ascii=ea)
        yield lambda r: enc(r)
        for eol in ('\n', '\r\n'):
            for tail in ('', eol):
                yield (lambda r, eol=eol, tail=tail, enc=enc: '[' + eol + (',' + eol).join(enc(x) for x in r) + eol + ']' + tail)


def find_style(text, rows):
    for fn in candidates(rows):
        if fn(rows) == text:
            return fn
    return None


def take_lock():
    t0 = time.time()
    while True:
        try:
            os.mkdir(LOCK)
            open(os.path.join(LOCK, 'owner.txt'), 'w').write('topic-education | apply_audit_fixes_py | pid %d | %s\n' % (os.getpid(), time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())))
            return
        except FileExistsError:
            if time.time() - t0 > 25 * 60:
                raise SystemExit('heavy.lock busy for 25 minutes')
            time.sleep(15)


def process(f, write):
    is_ent = f.startswith(ENT)
    with open(f, 'r', encoding='utf8', newline='') as fh:
        text = fh.read()
    rows = json.loads(text)
    orig_style = find_style(text, rows) if write else None
    fam = os.path.basename(f).replace('geo_indicators_education_', '').split('_')[0]
    changed = 0; keys = set(); dup = 0
    for r in rows:
        if not isinstance(r, dict) or not r.get('indicator_id'):
            continue
        if low_n(r, fam): changed += 1
        if expo(r): changed += 1
        if ratio(r): changed += 1
        if is_ent:
            m = measure_of(r)
            if m is not None and r.get('measure') != m:
                r['measure'] = m; changed += 1; st['measure'] += 1
            k = (r['indicator_id'], r.get('geography_id'), r.get('geography_level'), r.get('race_group'), r.get('year'), r.get('period'), r.get('measure', ''))
            if k in keys: dup += 1
            else: keys.add(k)
    if is_ent and dup:
        st['dupAfter'][os.path.basename(f)] = dup
    if not changed or not write:
        return changed
    # the style test must use the ORIGINAL rows
    orig_rows = json.loads(text)
    style = find_style(text, orig_rows)
    if style is None:
        st['unstyled'].append(os.path.basename(f)); return changed
    os.makedirs(BACKUP, exist_ok=True)
    bk = os.path.join(BACKUP, os.path.basename(f))
    if not os.path.exists(bk):
        shutil.copyfile(f, bk)
    tmp = f + '.tmp-fixup'
    with open(tmp, 'w', encoding='utf8', newline='') as fh:
        fh.write(style(rows))
    with open(tmp, 'r', encoding='utf8', newline='') as fh:
        back = json.load(fh)
    if len(back) != len(rows):
        os.remove(tmp); raise SystemExit('row count changed in ' + f)
    os.replace(tmp, f)
    st['rewritten'] += 1
    return changed


def main():
    tracked = set(subprocess.run(['git', 'ls-files', 'public/data'], cwd=REPO, capture_output=True, text=True).stdout.split('\n'))
    files = [os.path.join(DATA, f) for f in os.listdir(DATA) if f.startswith('geo_indicators_education_') and f[len('geo_indicators_education_'):].startswith(FAMS)]
    files += [os.path.join(ENT, f) for f in os.listdir(ENT) if f.endswith('.json') and f.startswith(FAMS)]
    own = [f for f in files if os.path.relpath(f, REPO).replace('\\', '/') not in tracked]
    take_lock(); t0 = time.time(); verdict = 'dry-run'
    try:
        touched = []
        for f in own:
            c = process(f, False)
            if c:
                touched.append(f); st['touched'].append({'file': os.path.basename(f), 'changed': c})
        inv = {'noDupAfter': not st['dupAfter'], 'expoExact': st['expoBad'] == 0}
        # every file that needs a change must have a reproducible layout
        bad = []
        for f in touched:
            with open(f, 'r', encoding='utf8', newline='') as fh:
                text = fh.read()
            if find_style(text, json.loads(text)) is None:
                bad.append(os.path.basename(f))
        inv['allStyled'] = not bad; st['unstyled'] = bad
        st['invariants'] = inv
        if APPLY and all(inv.values()):
            snap = json.loads(json.dumps(st))
            for f in touched:
                process(f, True)
            for k in ('lowN', 'expo', 'expoBad', 'ratio', 'measure', 'dupAfter'):
                st[k] = snap[k]
            verdict = 'applied'
        elif APPLY:
            verdict = 'REFUSED: an invariant failed, nothing written'
    finally:
        shutil.rmtree(LOCK, ignore_errors=True)
    out = dict(mode=verdict, seconds=round(time.time() - t0, 1), filesScanned=len(own), **st)
    open(REPORT, 'w').write(json.dumps(out, indent=1))
    print(json.dumps({k: out[k] for k in ('mode', 'seconds', 'filesScanned', 'lowN', 'expo', 'expoBad', 'ratio', 'measure', 'invariants', 'dupAfter', 'unstyled')} | {'touched': len(st['touched']), 'rewritten': st['rewritten']}))


main()
