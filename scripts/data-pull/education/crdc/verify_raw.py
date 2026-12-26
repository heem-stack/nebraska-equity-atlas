"""Second independent path (for measures the Urban API does not publish by race: IDEA, English learner, 504, transfers, preschool discipline, IDEA discipline, zero tolerance):
re-read the RAW national CSV inside the ED zip with pandas (different parser, no Nebraska pre-extraction, no crdc_core), re-aggregate numerators by state / district / county and compare to the
staged rows.  Numerators are compared exactly (zero-fill of skip-pattern schools adds 0).  Denominators are compared for universe 'all' measures outside 2023-24.
Usage: python -I verify_raw.py [out.json]"""
import sys, os, json, zipfile, io, collections, hashlib, glob
import pandas as pd
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]; DATA = ROOT / 'public' / 'data'; CA = ROOT / 'scripts' / 'data-pull' / '.cache'
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/verify_raw_report.json')
Z = {2018: (CA / 'justice/crdc/2017-18-crdc-data.zip', '2017-18-crdc-data-corrected-publication 2/2017-18 Public-Use Files/Data/SCH/CRDC/CSV/', 2017),
     2021: (CA / 'justice/crdc/2020-21-crdc-data.zip', 'CRDC/School/', 2020), 2022: (CA / 'justice/crdc/2021-22-crdc-data.zip', 'SCH/', 2021), 2024: (CA / 'crdc_hde/2023-24-crdc-data.zip', 'SCH/', 2023)}
RS = {'HI': 'hispanic', 'AM': 'aian', 'AS': 'asian', 'HP': 'nhpi', 'BL': 'black', 'WH': 'white', 'TR': 'multiracial'}
EL = {2018: 'LEPENR', 2021: 'LEPENR', 2022: 'ELENR', 2024: 'ELENR'}
ELP = {2018: 'LEPPROGENR', 2021: 'LEPPROGENR', 2022: 'ELPROGENR', 2024: 'ELPROGENR'}
PSOOS = {2018: ['SCH_PSDISC_SINGOOS', 'SCH_PSDISC_MULTOOS'], 2021: ['SCH_PSDISC_OOMOOS'], 2022: ['SCH_PSDISC_SINGOOS', 'SCH_PSDISC_MULTOOS'], 2024: ['SCH_PSDISC_SINGOOS', 'SCH_PSDISC_MULTOOS']}
SPEC = [  # mid, file, numerator prefixes(year), denominator prefix(year)
    ('idea_enrolled', 'Enrollment.csv', lambda y: ['SCH_IDEAENR'], lambda y: 'SCH_ENR'),
    ('sec504_enrolled', 'Enrollment.csv', lambda y: ['SCH_504ENR'], lambda y: 'SCH_ENR'),
    ('el_enrolled', 'Enrollment.csv', lambda y: [f'SCH_{EL[y]}'], lambda y: 'SCH_ENR'),
    ('el_program_enrolled', 'Enrollment.csv', lambda y: [f'SCH_{ELP[y]}'], lambda y: 'SCH_ENR'),
    ('transfer_alternative_school', 'Transfers.csv', lambda y: ['SCH_DISCWODIS_TFRALT', 'SCH_DISCWDIS_TFRALT_IDEA'], lambda y: 'SCH_ENR'),
    ('preschool_suspended_out_of_school', 'Suspensions.csv', lambda y: PSOOS[y], lambda y: 'SCH_PSENR'),
    ('oos_idea', 'Suspensions.csv', lambda y: ['SCH_DISCWDIS_SINGOOS_IDEA', 'SCH_DISCWDIS_MULTOOS_IDEA'], lambda y: 'SCH_IDEAENR'),
    ('iss_idea', 'Suspensions.csv', lambda y: ['SCH_DISCWDIS_ISS_IDEA'], lambda y: 'SCH_IDEAENR'),
    ('expulsion_zero_tolerance', 'Expulsions.csv', lambda y: ['SCH_DISCWODIS_EXPZT', 'SCH_DISCWDIS_EXPZT_IDEA'], lambda y: 'SCH_ENR'),
    ('expulsion_idea', 'Expulsions.csv', lambda y: ['SCH_DISCWDIS_EXPWE_IDEA', 'SCH_DISCWDIS_EXPWOE_IDEA'], lambda y: 'SCH_IDEAENR'),
    ('oos_days_missed', 'Suspensions.csv', lambda y: ['SCH_DAYSMISSED'], lambda y: 'SCH_ENR'),
    ('restraint_physical', 'Restraint and Seclusion.csv', lambda y: ['SCH_RS_NONIDEA_PHYS', 'SCH_RS_IDEA_PHYS'], lambda y: 'SCH_ENR'),
    ('restraint_mechanical', 'Restraint and Seclusion.csv', lambda y: ['SCH_RS_NONIDEA_MECH', 'SCH_RS_IDEA_MECH'], lambda y: 'SCH_ENR'),
    ('seclusion', 'Restraint and Seclusion.csv', lambda y: ['SCH_RS_NONIDEA_SECL', 'SCH_RS_IDEA_SECL'], lambda y: 'SCH_ENR'),
    ('hb_sex_reported', 'Harassment and Bullying.csv', lambda y: ['SCH_HBREPORTED_SEX'], lambda y: 'SCH_ENR'),
    ('hb_disability_reported', 'Harassment and Bullying.csv', lambda y: ['SCH_HBREPORTED_DIS'], lambda y: 'SCH_ENR'),
    ('hb_sex_disciplined', 'Harassment and Bullying.csv', lambda y: ['SCH_HBDISCIPLINED_SEX'], lambda y: 'SCH_ENR'),
    ('hb_race_disciplined', 'Harassment and Bullying.csv', lambda y: ['SCH_HBDISCIPLINED_RAC'], lambda y: 'SCH_ENR'),
    ('ap_any', 'Advanced Placement.csv', lambda y: ['SCH_APENR'], lambda y: 'SCH_ENR'),
    ('dual_enrolled', 'Dual Enrollment.csv', lambda y: ['SCH_DUALENR'], lambda y: 'SCH_ENR'),
    ('satact_tested', 'SAT and ACT.csv', lambda y: ['SCH_SATACT'], lambda y: 'SCH_ENR'),
    ('physics_enrolled', 'Physics.csv', lambda y: ['SCH_SCIENR_PHYS'], lambda y: 'SCH_ENR'),
    ('calculus_enrolled', 'Calculus.csv', lambda y: ['SCH_MATHENR_CALC'], lambda y: 'SCH_ENR'),
    ('algebra1_g9_12', 'Algebra I.csv', lambda y: ['SCH_ALGENR_GS0910', 'SCH_ALGENR_GS1112'], lambda y: 'SCH_ENR'),
    ('computer_science_enrolled', 'Computer Science.csv', lambda y: ['SCH_COMPENR_CSCI'], lambda y: 'SCH_ENR'),
]
RS_ZERO = {'SCH_RS_NONIDEA_PHYS': ('SCH_RSINSTANCES_PHYS_WODIS', 'SCH_PHYS_IND'), 'SCH_RS_IDEA_PHYS': ('SCH_RSINSTANCES_PHYS_IDEA', 'SCH_PHYS_IND'),
           'SCH_RS_NONIDEA_MECH': ('SCH_RSINSTANCES_MECH_WODIS', 'SCH_MECH_IND'), 'SCH_RS_IDEA_MECH': ('SCH_RSINSTANCES_MECH_IDEA', 'SCH_MECH_IND'),
           'SCH_RS_NONIDEA_SECL': ('SCH_RSINSTANCES_SECL_WODIS', 'SCH_SECL_IND'), 'SCH_RS_IDEA_SECL': ('SCH_RSINSTANCES_SECL_IDEA', 'SCH_SECL_IND')}
HS_NUM_ONLY = {'ap_any', 'dual_enrolled', 'satact_tested', 'physics_enrolled', 'calculus_enrolled', 'algebra1_g9_12', 'computer_science_enrolled'}   # high-school universe: zero-filled schools change the denominator, numerators are exact
ALT = {'Restraint and Seclusion.csv': ['Restraint and Seclusion.csv', 'Restraints and Seclusion.csv'], 'Harassment and Bullying.csv': ['Harassment and Bullying.csv', 'Harassment or Bullying.csv']}


def ccd(year):
    for suf in ('&per_page=10000', '&per_page=1500'):
        url = f'https://educationdata.urban.org/api/v1/schools/ccd/directory/{year}/?fips=31{suf}'
        f = CA / 'ccd' / (hashlib.sha1(url.encode()).hexdigest() + '.json')
        if f.exists():
            return {s['ncessch']: s for s in json.loads(f.read_text(encoding='utf8'))['results']}


def read(zp, base, name, cols):
    with zipfile.ZipFile(zp) as z:
        names = set(z.namelist())
    for alt in ALT.get(name, [name]):
        if base + alt in names:
            name = alt; break
    with zipfile.ZipFile(zp) as z, z.open(base + name) as f:
        head = pd.read_csv(f, nrows=0, encoding='latin-1').columns
    use = [c for c in head if c in cols or c in ('LEA_STATE', 'COMBOKEY', 'LEAID', 'SCHID')]
    with zipfile.ZipFile(zp) as z, z.open(base + name) as f:
        df = pd.read_csv(f, usecols=use, dtype=str, encoding='latin-1', low_memory=False)
    df = df[df['LEA_STATE'] == 'NE'].copy()
    return df


idx = {}
for f in glob.glob(str(DATA / 'geo_indicators_education_crdc_ext_*.json')) + glob.glob(str(DATA / 'education_entities' / 'crdc_ext_*.json')):
    if '_school_' in f:
        continue
    for r in json.loads(Path(f).read_text(encoding='utf8')):
        if r['indicator_id'].endswith('_count'):
            idx[(r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], r['year'])] = r
res = collections.Counter(); bad = []; numbad = []; n_by = collections.Counter(); _df = {}
for y, (zp, base, cy) in Z.items():
    d = ccd(cy)
    need = collections.defaultdict(set)
    for mid, fname, nump, denp in SPEC:
        for p in nump(y):
            need[fname] |= {f'{p}_{R}_{s}' for R in RS for s in 'MFX'}
            if p in RS_ZERO:
                need[fname] |= set(RS_ZERO[p])
        need['Enrollment.csv'] |= {f'{denp(y)}_{R}_{s}' for R in RS for s in 'MFX'}
    _df = {}
    for fname, cols in need.items():
        try:
            _df[fname] = read(zp, base, fname, cols)
        except Exception as e:
            print('skip file', y, fname, str(e)[:60])
    for mid, fname, nump, denp in SPEC:
        P = nump(y); DP = denp(y)
        cols = {f'{p}_{R}_{s}' for p in P + [DP] for R in RS for s in 'MFX'}
        df = _df.get(fname)
        if df is None or f'{P[0]}_BL_M' not in df.columns:
            continue
        df['key'] = df['COMBOKEY']
        agg = collections.defaultdict(lambda: [0.0, 0.0])
        E = _df['Enrollment.csv'].set_index('COMBOKEY')
        for _, r in df.iterrows():
            er = E.loc[r['key']] if r['key'] in E.index else None
            dd = d.get(r['key']); units = [('state', '31'), ('district', r['key'][:7])]
            if dd and str(dd.get('county_code') or '').startswith('31'):
                units.append(('county', str(dd['county_code'])))
            vals = {}
            for R, slug in RS.items():
                tot = 0.0; ok = True
                for p in P:
                    zfill = False
                    if p in RS_ZERO:
                        ic, ind = RS_ZERO[p]
                        try:
                            zfill = (ic in df.columns and float(r[ic]) == 0) or (ind in df.columns and r[ind] == 'No')
                        except (TypeError, ValueError):
                            zfill = False
                    for s in 'MFX':
                        c = f'{p}_{R}_{s}'
                        if c not in df.columns:
                            continue
                        v = r[c]
                        try:
                            x = float(v)
                        except (TypeError, ValueError):
                            x = -9.0
                        if s == 'X' and x < 0:
                            continue
                        if x < 0 and zfill:
                            x = 0.0
                        if x < 0:
                            ok = False
                        else:
                            tot += x
                den = 0.0; dok = True
                for s in 'MFX':
                    c = f'{DP}_{R}_{s}'
                    if s == 'X' and c not in E.columns:
                        continue
                    if er is None or c not in E.columns:
                        dok = False; continue
                    try:
                        x = float(er[c])
                    except (TypeError, ValueError):
                        x = -9.0
                    if s == 'X' and x < 0:
                        continue
                    if x < 0:
                        dok = False
                    else:
                        den += x
                vals[slug] = (tot, den) if (ok and dok) else None
            if all(v is not None for v in vals.values()):
                vals['all'] = (sum(v[0] for v in vals.values()), sum(v[1] for v in vals.values()))
            else:
                vals['all'] = None
            for slug, v in vals.items():
                if v is None:
                    continue
                for u in units:
                    a = agg[(u[0], u[1], slug)]; a[0] += v[0]; a[1] += v[1]
        for (lv, gid, slug), (nu, de) in agg.items():
            if mid == 'oos_days_missed' and False:
                continue
            key = (f'nea_edu_crdc_{mid}_count', lv, gid, slug, y)
            r = idx.get(key)
            if r is None:
                if de > 0:
                    res['missing_staged'] += 1; n_by[(mid, y, 'missing_staged')] += 1
                    if len(bad) < 300:
                        bad.append(dict(key=list(key), raw_num=nu, raw_den=de, why='no staged row'))
                continue
            res['n'] += 1; n_by[(mid, y, 'n')] += 1
            nok = abs(r['value'] - nu) < 0.5; res['num_ok'] += nok
            if not nok:
                numbad.append(dict(key=list(key), staged=[r['value'], r['denominator']], raw=[nu, de]))
            dok = abs(r['denominator'] - de) < 0.5
            chk = (y != 2024 and mid not in HS_NUM_ONLY)
            if chk:
                res['den_checked'] += 1; res['den_ok'] += dok
            if not nok or (chk and not dok):
                n_by[(mid, y, 'bad')] += 1
                if len(bad) < 300:
                    bad.append(dict(key=list(key), staged=[r['value'], r['denominator']], raw=[nu, de]))
    print('year', y, 'done', dict(res), flush=True)
OUT.write_text(json.dumps({'summary': dict(res), 'by': {'|'.join(map(str, k)): v for k, v in n_by.items()}, 'numerator_disagreements': numbad, 'disagreements': bad}, indent=1), encoding='utf8')
print(dict(res))
