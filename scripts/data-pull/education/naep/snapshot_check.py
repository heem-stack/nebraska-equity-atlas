"""Compare NCES State Snapshot PDFs (Nebraska, public schools; integers) with the staged NAEP values.
Usage: python -I snapshot_check.py   (reads PDFs from the evidence folder; needs poppler pdftotext)
Rule: the Snapshot rounds to integers, so agreement = |round(staged) - snapshot| <= 0 (exact after rounding) ; '#' = rounds to zero (staged value < 0.5 or null with rounds-to-zero reason); blank = reporting standards not met (staged null)."""
import json, os, re, subprocess, sys
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
PUB = os.path.join(REPO, 'public', 'data')
SNAP = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/snap'
OUT = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/naep/snapshot_result.json'
files = [f for f in os.listdir(PUB) if f.startswith('geo_indicators_education_naep_')] + ['education_entities/' + f for f in os.listdir(os.path.join(PUB, 'education_entities')) if f.startswith('naep_state_subgroups')]
idx = {}
for f in files:
    for r in json.load(open(os.path.join(PUB, f), encoding='utf8')):
        if r['geography_id'] != '31': continue
        idx[(r['indicator_id'], r['year'], r['race_group'], r.get('student_group'))] = r
RACE_LAB = {'American Indian/Alaska Native': ('aian', ''), 'Asian': ('asian', '_race10'), 'Black': ('black', ''), 'Hispanic': ('hispanic', ''), 'Native Hawaiian/Pacific Islander': ('nhpi', '_race10'),
            'Two or More Races': ('multiracial', ''), 'White': ('white', '')}
GRP = {'Male': ('gender', 'Male'), 'Female': ('gender', 'Female'), 'Eligible': ('national_school_lunch_eligibility', 'Eligible'), 'Not eligible': ('national_school_lunch_eligibility', 'Not eligible'),
       'Economically disadvantaged': ('economically_disadvantaged', 'Economically disadvantaged'), 'Not economically disadvantaged': ('economically_disadvantaged', 'Not economically disadvantaged')}
FIELDS = ['share_students', 'score', 'pct_at_or_above_basic', 'pct_at_or_above_proficient', 'pct_advanced']
res = []
for fn in sorted(os.listdir(SNAP)):
    if not fn.endswith('.pdf'): continue
    txt = subprocess.run(['pdftotext', '-raw', os.path.join(SNAP, fn), '-'], capture_output=True, text=True, encoding='utf8', errors='replace').stdout
    if 'SNAPSHOT' not in txt[:200]: continue
    subj = 'math' if 'MATHEMATICS' in txt[:200] else 'reading'
    grade = 4 if 'GRADE 4' in txt[:300] else 8
    year = int(re.search(r'(\d{4}) (MATHEMATICS|READING)', txt[:200]).group(1))
    sec = txt[txt.index('RESULTS FOR STUDENT GROUPS'):]
    sec = sec[:sec.index('# Rounds to zero')] if '# Rounds to zero' in sec else sec
    for line in sec.split('\n'):
        m = re.match(r'^(American Indian/Alaska Native|Asian|Black|Hispanic|Native Hawaiian/Pacific Islander|Two or More Races|White|Male|Female|Eligible|Not eligible|Economically disadvantaged|Not economically disadvantaged) ([#\d ]+)$', line.strip())
        if not m: continue
        label = m.group(1); toks = m.group(2).split()
        for fld, tok in zip(FIELDS, toks):
            if label in RACE_LAB: rg, suf = RACE_LAB[label]; key = (f'nea_edu_naep_{subj}_g{grade}_{fld}{suf}', year, rg, None)
            else:
                var, gl = GRP[label]; key = (f'nea_edu_naep_{subj}_g{grade}_{fld}_by_{var}', year, 'all', gl)
            row = idx.get(key)
            if row is None and fld == 'pct_advanced' and label in RACE_LAB and RACE_LAB[label][1]: row = idx.get((f'nea_edu_naep_{subj}_g{grade}_{fld}', year, RACE_LAB[label][0], None))
            snapv = 0 if tok == '#' else int(tok)
            if row is None: res.append({'snap': fn, 'label': label, 'field': fld, 'snapshot': tok, 'status': 'not_staged'}); continue
            v = row['value']
            if tok == '#': ok = (v is None and 'rounds to zero' in (row.get('suppression_reason') or '')) or (v is not None and v < 0.5)
            else: ok = v is not None and (int(v + 0.5) == snapv)
            res.append({'snap': fn, 'label': label, 'field': fld, 'snapshot': tok, 'staged': v, 'status': 'agree' if ok else 'DISAGREE'})
        for fld in FIELDS[len(toks):]:
            if label in RACE_LAB: rg, suf = RACE_LAB[label]; key = (f'nea_edu_naep_{subj}_g{grade}_{fld}{suf}', year, rg, None)
            else: var, gl = GRP[label]; key = (f'nea_edu_naep_{subj}_g{grade}_{fld}_by_{var}', year, 'all', gl)
            row = idx.get(key)
            if row is not None: res.append({'snap': fn, 'label': label, 'field': fld, 'snapshot': 'blank (standards not met)', 'staged': row['value'], 'status': 'agree' if row['value'] is None else 'DISAGREE'})
    # overall bullets
    mo = re.search(r'average score of (?:fourth|eighth)-grade students in Nebraska was (\d+)', txt)
    mp = re.search(r'at or above the NAEP\s+Proficient level was (\d+) percent', txt.replace('\n', ' '))
    mb = re.search(r'at or above the NAEP\s+Basic\s+level was (\d+) percent', txt.replace('\n', ' '))
    for fld, mm in (('score', mo), ('pct_at_or_above_proficient', mp), ('pct_at_or_above_basic', mb)):
        if not mm: continue
        row = idx.get((f'nea_edu_naep_{subj}_g{grade}_{fld}', year, 'all', None))
        if row is None: res.append({'snap': fn, 'label': 'All students', 'field': fld, 'snapshot': mm.group(1), 'status': 'not_staged'}); continue
        res.append({'snap': fn, 'label': 'All students', 'field': fld, 'snapshot': mm.group(1), 'staged': row['value'], 'status': 'agree' if row['value'] is not None and int(row['value'] + 0.5) == int(mm.group(1)) else 'DISAGREE'})
tot = {}
for r in res: tot[r['status']] = tot.get(r['status'], 0) + 1
json.dump({'summary': tot, 'results': res}, open(OUT, 'w'), indent=1)
print(tot)
for r in res:
    if r['status'] in ('DISAGREE',): print(r)
