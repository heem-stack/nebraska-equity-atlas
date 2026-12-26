"""Measure catalog for the CRDC family (ids nea_edu_crdc_<measure>_<count|pct|usd>). The 22 ids already staged (discipline, retention, gifted, race harassment; see crdc_extend.py)
are NOT redefined here.  A spec is a dict; make_fn(spec, year, cols) returns fn(rec) -> {slug: (num, den)} | None for one collection.
kinds: race    race x sex cells summed over sex, num = students of the race, den = enrollment (or another named denominator) of the same race in the same schools
       sch     school-level attribute summed over schools (race 'all' only); optional second attribute gives a ratio (num, den)
       expo    student-weighted school attribute: for each race num = sum(enrollment_r x attribute), den = sum(enrollment_r)  (attribute 0/1 -> share of the race's students
               attending a school with the attribute; continuous attribute -> student-weighted average)
"""
from crdc_core import *

DEN = {'enr': [['SCH_ENR'], ['X12_ENROL']], 'idea': [['SCH_IDEAENR'], ['X12_IDEA']], 'el': [['SCH_ELENR'], ['SCH_LEPENR'], ['X12_LEP']],
       'ps': [['SCH_PSENR'], ['X12_INPK']]}
DEN_PHRASE = {'enr': 'enrolled students of the same race', 'idea': 'students with disabilities (IDEA) of the same race', 'el': 'English learners of the same race',
              'ps': 'preschool students of the same race'}


def tot_sum(rec, prefixes, zero=False):
    """all-race fallback from the TOT_ columns the CRDC publishes (TOT_<NAME>_<sex>); same reserve-code logic."""
    t = 0.0; ok = False
    for p in prefixes:
        base = 'TOT_' + (p[4:] if p.startswith('SCH_') else p)
        for S in ('M', 'F', 'X'):
            col = f'{base}_{S}'
            if col not in rec:
                continue
            x, _ = num(rec, col)
            if S == 'X' and x is None:
                continue
            if x is None:
                if zero:
                    x = 0.0
                else:
                    return None
            ok = True; t += x
    return t if ok else None


def S(rec, *cols):
    t = 0.0
    for c in cols:
        if c not in rec:
            return None
        x, _ = num(rec, c)
        if x is None:
            return None
        t += x
    return t


def first(rec, *alts):
    for a in alts:
        v = S(rec, *a)
        if v is not None:
            return v
    return None


def yes(rec, col):
    v = rec.get(col)
    return None if v in (None, '') else (1 if v == 'Yes' else (0 if v == 'No' else None))


def pos(rec, col):
    x, _ = num(rec, col) if col in rec else (None, None)
    return None if x is None else (1 if x > 0 else 0)


def anyflag(*vals):
    v = [x for x in vals if x is not None]
    return None if not v else max(v)


def zg(*conds):
    return [[c] for c in conds]


def _zero_for(spec, pl_prefix, rec, y=None):
    z = spec.get('zero')
    if not z:
        return False
    if isinstance(z, dict):
        return zero_hit(rec, z.get(pl_prefix), y)
    return zero_hit(rec, z, y)


def make_fn(spec, y, cols):
    k = spec['kind']; univ = spec.get('univ', 'all')
    if k == 'race':
        pl = resolve(spec['cands'], cols)
        dn = spec['den']; dpl = resolve(DEN[dn] if isinstance(dn, str) else dn, cols)
        if pl is None or dpl is None:
            return None
        den_zero = not isinstance(dn, str)
        mid = spec['mid']

        def fn(rec, codes=None):
            inu = in_universe(rec, univ, y)
            out = {}; cs = {}; ns = {}
            for R, slug in RACE.items():
                c = 0.0
                for p in pl:
                    v = race_sum(rec, [p], R, zero=_zero_for(spec, p, rec, y), codes=codes)
                    if v is None:
                        c = None; break
                    c += v
                n = race_sum(rec, dpl, R, zero=(den_zero and any(_zero_for(spec, p, rec, y) for p in pl)))
                if c is None or n is None:
                    out[slug] = None
                else:
                    out[slug] = (c, n); cs[slug] = c; ns[slug] = n
            if len(cs) == 7:
                out['all'] = (sum(cs.values()), sum(ns.values()))
            else:   # all-race fallback from the CRDC TOT_ columns
                c = 0.0
                for p in pl:
                    v = tot_sum(rec, [p], zero=_zero_for(spec, p, rec, y))
                    if v is None:
                        c = None; break
                    c += v
                n = tot_sum(rec, dpl, zero=(den_zero and any(_zero_for(spec, p, rec, y) for p in pl)))
                out['all'] = (c, n) if (c is not None and n is not None) else None
                if out['all'] is None and cs:
                    out['all'] = (sum(cs.values()), sum(ns.values()))   # no all-student total in this collection: pool the race cells the school does report, so 'all' always covers every race row (all >= each race; same cells as the race rows)
            if all(v is None for v in out.values()):
                return None
            if not inu and not any(v and v[0] > 0 for kk, v in out.items() if kk != 'all'):
                return None   # outside the grade-span universe and no positive count: not part of the universe (a school that reports students in the activity is kept even when its grade flags say otherwise)
            return out
        return fn
    if k == 'sch':
        a = spec['attr']; b = spec.get('attr_den')

        def fn(rec, codes=None):
            if not in_universe(rec, univ, y):
                return None
            va = a(rec)
            if va is None:
                return None
            if b is None:
                return {'all': (float(va), 1.0)}
            vb = b(rec)
            return {'all': (float(va), float(vb))} if vb is not None else None
        return fn
    if k == 'expo':
        a = spec['attr']; dpl = resolve(DEN['enr'], cols)
        if dpl is None:
            return None

        def fn(rec, codes=None):
            if not in_universe(rec, univ, y):
                return None
            va = a(rec)
            if va is None:
                return None
            out = {}; ns = {}
            for R, slug in RACE.items():
                n = race_sum(rec, dpl, R)
                out[slug] = None if n is None else (n * va, n)
                if n is not None:
                    ns[slug] = n
            if len(ns) == 7:
                out['all'] = (sum(v[0] for v in out.values() if v), sum(ns.values()))
            else:
                n = tot_sum(rec, dpl)
                out['all'] = None if n is None else (n * va, n)
                if out['all'] is None and ns:
                    out['all'] = (sum(v[0] for v in out.values() if v), sum(ns.values()))   # pool the reported race cells (see race kind)
            return out
        return fn
    raise ValueError(k)


SPECS = []


def iid_of(s, kind):
    """nea_edu_crdc_<measure>_<count|pct|usd>: totals in dollars end in _usd, dollar averages end in _usd, everything else _count or _pct."""
    suf = ('usd' if s['cnt_unit'] == 'usd' else 'count') if kind == 'cnt' else ('usd' if s['pct_unit'] == 'usd' else 'pct')
    return f"nea_edu_crdc_{s['mid']}_{suf}"


def add(**kw):
    kw.setdefault('univ', 'all'); kw.setdefault('tier', 2); kw.setdefault('direction', 'neutral'); kw.setdefault('has_cnt', True); kw.setdefault('has_pct', True)
    kw.setdefault('cnt_unit', 'count'); kw.setdefault('pct_unit', 'percent_0_100'); kw.setdefault('den', 'enr'); kw.setdefault('zero', None)
    kw.setdefault('scale', 100 if kw['pct_unit'] == 'percent_0_100' else 1)
    SPECS.append(kw)


def race(mid, phr, cands, tier=2, direction='neutral', univ='all', den='enr', zero=None, has_pct=True, pct_phrase=None, defn='', cnt_phr=None):
    dphr = pct_phrase or (DEN_PHRASE[den] if isinstance(den, str) else 'enrolled students')
    if univ == 'hs':
        dphr += ' in schools serving any of grades 9-12'
    if univ == 'g78':
        dphr += ' in schools serving grade 7 or 8'
    add(mid=mid, kind='race', cnt_label=(cnt_phr or phr) + ' - count', pct_label=phr + ' as a share of ' + dphr, cands=cands, tier=tier, direction=direction, univ=univ, den=den,
        zero=zero, has_pct=has_pct, defn=defn or phr)


# ---------------------------------------------------------------- enrollment composition
race('idea_enrolled', 'Students with disabilities served under IDEA', [['SCH_IDEAENR'], ['X12_IDEA']], tier=1)
race('sec504_enrolled', 'Students served under Section 504', [['SCH_504ENR'], ['X12_504']], tier=2)
race('el_enrolled', 'English learner students enrolled', [['SCH_ELENR'], ['SCH_LEPENR'], ['X12_LEP']], tier=1)
race('el_program_enrolled', 'English learner students enrolled in English language instruction programs', [['SCH_ELPROGENR'], ['SCH_LEPPROGENR'], ['X12_INLEP']], tier=2)
race('ps_enrolled', 'Preschool students enrolled', [['SCH_PSENR'], ['X12_INPK']], tier=2, has_pct=False)
# ---------------------------------------------------------------- IDEA educational environment (placement) by race, EDFacts file merged into the CRDC (2013-14 and 2017-18 only)
for env, nm, t in (('RC80', 'inside a regular class 80% or more of the day', 1), ('RC79TO40', 'inside a regular class 40% to 79% of the day', 3), ('RC39', 'inside a regular class less than 40% of the day', 2),
                   ('SS', 'in a separate school', 2)):
    race(f'idea_placement_{env.lower()}', f'Students with disabilities (IDEA) educated {nm}', [[f'PLC_{env}']], tier=t, den=[['PLC_TOT']],
         pct_phrase='students with disabilities (IDEA) of the same race reported in an educational environment',
         direction=('higher_better' if env == 'RC80' else ('lower_better' if env in ('RC39', 'SS') else 'neutral')),
         defn=f'IDEA students (EDFacts educational environment file merged into the CRDC) educated {nm}; environments with no row for a school are zero students')
# ---------------------------------------------------------------- chronic absenteeism
race('chronic_absent', 'Students chronically absent (missed 15 or more school days)', [['SCH_ABSENT']], tier=1, direction='lower_better')
# ---------------------------------------------------------------- advanced coursework (universe: schools serving grades 9-12)
AP = dict(univ='hs', direction='higher_better')
race('ap_any', 'Students enrolled in at least one Advanced Placement (AP) course', [['SCH_APENR'], ['X12_ONE_AP']], tier=1, zero=zg(('SCH_APENR_IND', 'No'), ('SCH_APENR_IND', '-9', {2024}), ('PROVIDE_AP', '0')), **AP)
race('ap_math', 'Students enrolled in an AP mathematics course', [['SCH_APMATHENR'], ['X12_MATH_AP']], zero=zg(('SCH_APMATHENR_IND', 'No'), ('SCH_APENR_IND', 'No'), ('SCH_APMATHENR_IND', '-9', {2024}), ('SCH_APENR_IND', '-9', {2024}), ('PROVIDE_AP', '0')), **AP)
race('ap_science', 'Students enrolled in an AP science course', [['SCH_APSCIENR'], ['X12_SCIENCE_AP']], zero=zg(('SCH_APSCIENR_IND', 'No'), ('SCH_APENR_IND', 'No'), ('SCH_APSCIENR_IND', '-9', {2024}), ('SCH_APENR_IND', '-9', {2024}), ('PROVIDE_AP', '0')), **AP)
race('ap_computer_science', 'Students enrolled in an AP computer science course', [['SCH_APCOMPENR']], zero=zg(('SCH_APCOMPENR_IND', 'No'), ('SCH_APENR_IND', 'No'), ('SCH_APCOMPENR_IND', '-9', {2024}), ('SCH_APENR_IND', '-9', {2024})), **AP)
race('ib_enrolled', 'Students enrolled in an International Baccalaureate (IB) Diploma Programme', [['SCH_IBENR'], ['X12_IB_DIPLOMA']], zero=zg(('SCH_IBENR_IND', 'No'), ('SCH_IBENR_IND', '-9', {2024})), **AP)
race('ap_exam_taken', 'Students who took at least one AP exam', [['SCH_APEXAM_ONEORMORE'], ['X12_TOOK_ALL_AP_EXAM', 'X12_TOOK_SOME_AP_EXAM']], zero=zg(('SCH_APENR_IND', 'No'), ('PROVIDE_AP', '0')), **AP)
race('ap_exam_passed', 'Students who passed at least one AP exam', [['SCH_APPASS_ONEORMORE'], ['X12_PASSED_ALL_AP_EXAM', 'X12_PASSED_SOME_AP_EXAM']], zero=zg(('SCH_APENR_IND', 'No'), ('PROVIDE_AP', '0')), **AP)
add(mid='ap_exam_pass_rate', kind='race', cnt_label='Students who passed at least one AP exam - count', pct_label='Students who passed at least one AP exam as a share of students of the same race who took an AP exam',
    cands=[['SCH_APPASS_ONEORMORE'], ['X12_PASSED_ALL_AP_EXAM', 'X12_PASSED_SOME_AP_EXAM']], den=[['SCH_APEXAM_ONEORMORE'], ['X12_TOOK_ALL_AP_EXAM', 'X12_TOOK_SOME_AP_EXAM']], zero=zg(('SCH_APENR_IND', 'No'), ('PROVIDE_AP', '0')), univ='hs', tier=2, direction='higher_better', has_cnt=False, defn='AP exam pass rate by race')
race('satact_tested', 'Students who took the SAT or ACT', [['SCH_SATACT'], ['X12_SAT_ACT']], tier=1, **AP)
race('dual_enrolled', 'Students enrolled in a dual enrollment or dual credit program', [['SCH_DUALENR']], tier=1, zero=zg(('SCH_DUAL_IND', 'No')), **AP)
MC = lambda col: [(col, 0)]
race('algebra1_g7_8', 'Students enrolled in Algebra I in grades 7-8', [['SCH_ALGENR_G0708'], ['SCH_ALGENR_GS0708'], ['X12_ALG_G7_G8']], tier=1, univ='g78', direction='higher_better',
     zero=[[('SCH_ALGENR_G07_IND', 'No'), ('SCH_ALGENR_G08_IND', 'No')]])
race('algebra1_g8', 'Students enrolled in Algebra I in grade 8', [['SCH_ALGENR_G08']], tier=2, univ='g78', direction='higher_better', zero=zg(('SCH_ALGENR_G08_IND', 'No')),
     defn='Algebra I in grade 8 only (the 2015-16, 2017-18 and 2020-21 files publish race detail for grade 8 only; grade 7 is a school total)')
race('algebra1_g7_8_passed', 'Students who passed Algebra I in grades 7-8', [['SCH_ALGPASS_G0708'], ['SCH_ALGPASS_GS0708'], ['X12_PASSED_ALG1_G7_G8']], tier=2, univ='g78', direction='higher_better')
race('algebra1_g9_12', 'Students enrolled in Algebra I in grades 9-12', [['SCH_ALGENR_GS0910', 'SCH_ALGENR_GS1112'], ['X12_ALG_G9_G10', 'X12_ALG_G11_G12']], tier=1, univ='hs',
     zero=[[('SCH_MATHCLASSES_ALG', 0)], [('SCH_ALGCLASSES_GS0712', 0)]])
race('algebra1_g9_12_passed', 'Students who passed Algebra I in grades 9-12', [['SCH_ALGPASS_GS0910', 'SCH_ALGPASS_GS1112'], ['X12_PASSED_ALG1_G9_G10', 'X12_PASSED_ALG1_G11_G12']], tier=2, univ='hs', direction='higher_better',
     zero=[[('SCH_MATHCLASSES_ALG', 0)], [('SCH_ALGCLASSES_GS0712', 0)]])
for mid, phr, cands, zs, t in [('geometry', 'geometry', [['SCH_MATHENR_GEOM'], ['SCH_GEOMENR_GS0712'], ['X12_GEOMETRY']], [('SCH_MATHCLASSES_GEOM', 0), ('SCH_GEOMCLASSES_GS0712', 0), ('NUM_CLASS_GEOMETRY', 0)], 2),
                               ('algebra2', 'Algebra II', [['SCH_MATHENR_ALG2'], ['X12_ALGEBRA2']], [('SCH_MATHCLASSES_ALG2', 0), ('NUM_CLASS_ALG2', 0)], 2),
                               ('advanced_math', 'an advanced mathematics course', [['SCH_MATHENR_ADVM'], ['X12_MATH']], [('SCH_MATHCLASSES_ADVM', 0), ('NUM_CLASS_MATH', 0)], 2),
                               ('calculus', 'calculus', [['SCH_MATHENR_CALC'], ['X12_CALCULUS']], [('SCH_MATHCLASSES_CALC', 0), ('NUM_CLASS_CALCULUS', 0)], 1),
                               ('biology', 'biology', [['SCH_SCIENR_BIOL'], ['X12_BIOLOGY']], [('SCH_SCICLASSES_BIOL', 0), ('NUM_CLASS_BIOLOGY', 0)], 2),
                               ('chemistry', 'chemistry', [['SCH_SCIENR_CHEM'], ['X12_CHEMISTRY']], [('SCH_SCICLASSES_CHEM', 0), ('NUM_CLASS_CHEMISTRY', 0)], 2),
                               ('physics', 'physics', [['SCH_SCIENR_PHYS'], ['X12_PHYSICS']], [('SCH_SCICLASSES_PHYS', 0), ('NUM_CLASS_PHYSICS', 0)], 1),
                               ('computer_science', 'computer science', [['SCH_COMPENR_CSCI']], [('SCH_COMPCLASSES_CSCI', 0)], 1)]:
    race(mid + '_enrolled', 'Students enrolled in ' + phr, cands, tier=t, univ='hs', direction='higher_better', zero=[[c] for c in zs])
add(mid='credit_recovery_students', kind='sch', cnt_label='Students participating in a credit recovery program - count', pct_label='Students participating in a credit recovery program as a share of enrolled students',
    attr=lambda r: S(r, 'SCH_CREDITRECOVERYENR'), attr_den=lambda r: tot_sum(r, ['SCH_ENR']), univ='hs', tier=3, defn='credit recovery participants (school total, no race detail published)')
# ---------------------------------------------------------------- discipline extras (existing 22 ids untouched)
race('oos_days_missed', 'Instructional days missed due to out-of-school suspension', [['SCH_DAYSMISSED']], tier=2, direction='lower_better', has_pct=False,
     zero=[[('SCH_OOSINSTANCES_WODIS', 0), ('SCH_OOSINSTANCES_IDEA', 0)]], defn='sum of days missed by students suspended out of school, by race of the student')
race('expulsion_zero_tolerance', 'Students expelled under zero-tolerance policies', [['SCH_DISCWODIS_EXPZT', 'SCH_DISCWDIS_EXPZT_IDEA'], ['X12_ZERO_TOL_NO_DIS', 'X12_ZERO_TOL_DIS']], tier=2, direction='lower_better')
race('transfer_alternative_school', 'Students transferred to an alternative school for disciplinary reasons', [['SCH_DISCWODIS_TFRALT', 'SCH_DISCWDIS_TFRALT_IDEA']], tier=1, direction='lower_better')
race('preschool_suspended_out_of_school', 'Preschool children suspended out of school (one or more times)', [['SCH_PSDISC_SINGOOS', 'SCH_PSDISC_MULTOOS'], ['SCH_PSDISC_OOMOOS'], ['X12_PREK_SINGLE_SUS', 'X12_PREK_MULT_SUS']], tier=1, direction='lower_better', den='ps',
     zero=[[('SCH_PSOOSINSTANCES_ALL', 0)]])
race('preschool_expelled', 'Preschool children expelled', [['SCH_PSDISC_EXP'], ['X12_PREK_EXP']], tier=2, direction='lower_better', den='ps')
race('iss_idea', 'Students with disabilities (IDEA) receiving in-school suspension', [['SCH_DISCWDIS_ISS_IDEA'], ['X12_IN_SCH_SUS_DIS']], tier=2, direction='lower_better', den='idea')
race('oos_idea', 'Students with disabilities (IDEA) suspended out of school (one or more times)', [['SCH_DISCWDIS_SINGOOS_IDEA', 'SCH_DISCWDIS_MULTOOS_IDEA'], ['X12_SINGLE_SUS_DIS', 'X12_MULT_SUS_DIS']], tier=1, direction='lower_better', den='idea',
     zero={'SCH_DISCWDIS_SINGOOS_IDEA': [[('SCH_OOSINSTANCES_IDEA', 0)]], 'SCH_DISCWDIS_MULTOOS_IDEA': [[('SCH_OOSINSTANCES_IDEA', 0)]]})
race('expulsion_idea', 'Students with disabilities (IDEA) expelled', [['SCH_DISCWDIS_EXPWE_IDEA', 'SCH_DISCWDIS_EXPWOE_IDEA'], ['X12_EXP_SERV_DIS', 'X12_EXP_NO_SERV_DIS']], tier=2, direction='lower_better', den='idea')
race('referral_idea', 'Students with disabilities (IDEA) referred to law enforcement', [['SCH_DISCWDIS_REF_IDEA'], ['X12_LAW_DIS']], tier=2, direction='lower_better', den='idea',
     zero={'SCH_DISCWDIS_REF_IDEA': [[('SCH_REFINSTANCES_IDEA', 0)]]})
race('arrest_idea', 'Students with disabilities (IDEA) arrested for a school-related incident', [['SCH_DISCWDIS_ARR_IDEA'], ['X12_ARREST_DIS']], tier=3, direction='lower_better', den='idea',
     zero={'SCH_DISCWDIS_ARR_IDEA': [[('SCH_ARRINSTANCES_IDEA', 0)], [('SCH_REFINSTANCES_IDEA', 0)]]})
# ---------------------------------------------------------------- restraint and seclusion (students; instances are school counts below)
X12RS = {'MECH': ('X12_MECH_REST_NON_IDEA', 'X12_MECH_REST_IDEA'), 'PHYS': ('X12_PHYS_REST_NON_IDEA', 'X12_PHYS_REST_IDEA'), 'SECL': ('X12_SECLU_NON_IDEA', 'X12_SECLU_IDEA')}
for key, nm in (('MECH', 'mechanical restraint'), ('PHYS', 'physical restraint'), ('SECL', 'seclusion')):
    lk = {'MECH': 'restraint_mechanical', 'PHYS': 'restraint_physical', 'SECL': 'seclusion'}[key]
    zr = {f'SCH_RS_NONIDEA_{key}': [[(f'SCH_RSINSTANCES_{key}_WODIS', 0)], [(f'SCH_{key}_IND', 'No')]], f'SCH_RS_IDEA_{key}': [[(f'SCH_RSINSTANCES_{key}_IDEA', 0)], [(f'SCH_{key}_IND', 'No')]]}
    race(lk, f'Students subjected to {nm}', [[f'SCH_RS_NONIDEA_{key}', f'SCH_RS_IDEA_{key}'], list(X12RS[key])], tier=(1 if key in ('PHYS', 'SECL') else 2), direction='lower_better', zero=zr)
    race(lk + '_idea', f'Students with disabilities (IDEA) subjected to {nm}', [[f'SCH_RS_IDEA_{key}'], [X12RS[key][1]]], tier=2, direction='lower_better', den='idea',
         zero={f'SCH_RS_IDEA_{key}': [[(f'SCH_RSINSTANCES_{key}_IDEA', 0)], [(f'SCH_{key}_IND', 'No')]]})
# ---------------------------------------------------------------- harassment and bullying (race-basis students reported are already staged as nea_edu_crdc_harassment_race_reported_*)
for key, nm, t in (('SEX', 'sex', 1), ('DIS', 'disability', 1)):
    race(f'hb_{nm}_reported', f'Students reported as harassed or bullied on the basis of {nm}', [[f'SCH_HBREPORTED_{key}'], [f'X12_HARASSED_{key}']], tier=t, direction='lower_better', zero=zg((f'SCH_HBALLEGATIONS_{key}', 0)))
for key, nm in (('SEX', 'sex'), ('RAC', 'race, color or national origin'), ('DIS', 'disability')):
    race(f'hb_{nm.split(",")[0]}_disciplined', f'Students disciplined for harassing or bullying on the basis of {nm}', [[f'SCH_HBDISCIPLINED_{key}'], [f'X12_DISC_HAR_{key}']], tier=2, direction='neutral', zero=zg((f'SCH_HBALLEGATIONS_{key}', 0)))
# ---------------------------------------------------------------- school-level counts (race 'all')


def sch(mid, phr, attr, tier=2, direction='neutral', cnt_unit='count', univ='all', defn='', den_attr=None, pct_label=None, has_pct=False, pct_unit='percent_0_100', has_cnt=True):
    add(mid=mid, kind='sch', cnt_label=phr + ' - count', pct_label=pct_label, attr=attr, attr_den=den_attr, tier=tier, direction=direction, cnt_unit=cnt_unit, univ=univ, has_pct=has_pct, pct_unit=pct_unit,
        defn=defn or phr, den='enr', has_cnt=has_cnt)


for key, nm in (('MECH', 'mechanical restraint'), ('PHYS', 'physical restraint'), ('SECL', 'seclusion')):
    sch(f'{ {"MECH": "restraint_mechanical", "PHYS": "restraint_physical", "SECL": "seclusion"}[key] }_instances', f'Instances of {nm} (all students)',
        (lambda k: lambda r: S(r, f'SCH_RSINSTANCES_{k}_WODIS', f'SCH_RSINSTANCES_{k}_IDEA'))(key), tier=3, direction='lower_better', defn=f'instances of {nm}, students without disabilities plus students with IDEA disabilities')
sch('oos_instances', 'Out-of-school suspension instances (all students)', lambda r: S(r, 'SCH_OOSINSTANCES_WODIS', 'SCH_OOSINSTANCES_IDEA'), tier=3, direction='lower_better',
    defn='out-of-school suspension instances, students without disabilities plus IDEA students (Section 504 students reported separately and not added)')
sch('preschool_oos_instances', 'Out-of-school suspension instances of preschool children', lambda r: S(r, 'SCH_PSOOSINSTANCES_ALL'), tier=3, direction='lower_better')
sch('corporal_punishment_instances', 'Instances of corporal punishment (all students)', lambda r: S(r, 'SCH_CORPINSTANCES_WODIS', 'SCH_CORPINSTANCES_WDIS'), tier=3, direction='lower_better')
for key, nm in (('SEX', 'sex'), ('RAC', 'race, color or national origin'), ('DIS', 'disability'), ('ORI', 'sexual orientation'), ('REL', 'religion')):
    sch(f'hb_allegations_{ {"SEX": "sex", "RAC": "race", "DIS": "disability", "ORI": "sexual_orientation", "REL": "religion"}[key] }', f'Allegations of harassment or bullying on the basis of {nm}',
        (lambda k: lambda r: S(r, f'SCH_HBALLEGATIONS_{k}'))(key), tier=2, direction='lower_better', defn=f'allegations of harassment or bullying on the basis of {nm}, as reported by the school')
for mid, phr, attr in [('offense_rape', 'Reported incidents of rape or attempted rape', lambda r: S(r, 'SCH_OFFENSE_RAPE')),
                       ('offense_sexual_battery', 'Reported incidents of sexual battery', lambda r: S(r, 'SCH_OFFENSE_BATT')),
                       ('offense_robbery', 'Reported incidents of robbery', lambda r: first(r, ('SCH_OFFENSE_ROBWW', 'SCH_OFFENSE_ROBWX', 'SCH_OFFENSE_ROBWOW'), ('SCH_OFFENSE_ROBWW', 'SCH_OFFENSE_ROBWOW'))),
                       ('offense_attack_with_weapon', 'Reported physical attacks or fights with a weapon', lambda r: first(r, ('SCH_OFFENSE_ATTWW', 'SCH_OFFENSE_ATTWX'), ('SCH_OFFENSE_ATTWW',))),
                       ('offense_attack_without_weapon', 'Reported physical attacks or fights without a weapon', lambda r: S(r, 'SCH_OFFENSE_ATTWOW')),
                       ('offense_threat_with_weapon', 'Reported threats of physical attack with a weapon', lambda r: first(r, ('SCH_OFFENSE_THRWW', 'SCH_OFFENSE_THRWX'), ('SCH_OFFENSE_THRWW',))),
                       ('offense_threat_without_weapon', 'Reported threats of physical attack without a weapon', lambda r: S(r, 'SCH_OFFENSE_THRWOW')),
                       ('offense_firearm_possession', 'Reported incidents of firearm or explosive device possession', lambda r: S(r, 'SCH_OFFENSE_POSSWX'))]:
    sch(mid, phr, attr, tier=3, direction='lower_better', defn=phr + ' (school-reported incidents)')
# ---------------------------------------------------------------- staff and finance
FT = dict(cnt_unit='index')
sch('teachers_fte', 'Full-time-equivalent teachers', lambda r: first(r, ('SCH_FTETEACH_TOT',), ('TOT_FTE',)), tier=2, **FT, defn='FTE of teachers')
sch('teachers_certified_fte', 'Full-time-equivalent teachers meeting state certification and licensure requirements', lambda r: first(r, ('SCH_FTETEACH_CERT',), ('FTE_CERT',)), tier=2, **FT, direction='higher_better')
sch('teachers_first_year_fte', 'Full-time-equivalent first-year teachers', lambda r: first(r, ('SCH_FTETEACH_FY',), ('TEACH_1ST_YR',)), tier=2, **FT)
sch('teachers_second_year_fte', 'Full-time-equivalent second-year teachers', lambda r: first(r, ('SCH_FTETEACH_SY',), ('TEACH_2ND_YR',)), tier=2, **FT)
sch('teachers_absent_over_10_days_fte', 'Full-time-equivalent teachers absent more than 10 school days', lambda r: first(r, ('SCH_FTETEACH_ABSENT',), ('FTE_ABSENT',)), tier=2, direction='lower_better', **FT)
sch('counselors_fte', 'Full-time-equivalent school counselors', lambda r: first(r, ('SCH_FTECOUNSELORS',), ('COUNSEL',)), tier=2, **FT)
sch('nurses_fte', 'Full-time-equivalent school nurses', lambda r: S(r, 'SCH_FTESERVICES_NUR'), tier=3, **FT)
sch('psychologists_fte', 'Full-time-equivalent school psychologists', lambda r: S(r, 'SCH_FTESERVICES_PSY'), tier=3, **FT)
sch('social_workers_fte', 'Full-time-equivalent school social workers', lambda r: S(r, 'SCH_FTESERVICES_SOC'), tier=3, **FT)
sch('security_officers_fte', 'Full-time-equivalent sworn law enforcement officers (including school resource officers)', lambda r: S(r, 'SCH_FTESECURITY_LEO'), tier=2, **FT)
sch('security_guards_fte', 'Full-time-equivalent security guards', lambda r: S(r, 'SCH_FTESECURITY_GUA'), tier=3, **FT)
sch('teachers_certified_share', 'Share of teacher FTE that is certified', lambda r: S(r, 'SCH_FTETEACH_CERT'), den_attr=lambda r: S(r, 'SCH_FTETEACH_TOT'), tier=2, **FT, direction='higher_better',
    has_pct=True, has_cnt=False, pct_label='Certified teachers as a share of full-time-equivalent teachers')   # no *_share_count twin: the numerator is teachers_certified_fte_count and the pct row carries numerator and denominator
sch('teachers_inexperienced_share', 'First- and second-year teacher FTE', lambda r: S(r, 'SCH_FTETEACH_FY', 'SCH_FTETEACH_SY'), den_attr=lambda r: S(r, 'SCH_FTETEACH_TOT'), tier=2, **FT, direction='lower_better',
    has_pct=True, has_cnt=False, pct_label='First- and second-year teachers as a share of full-time-equivalent teachers')   # no *_share_count twin (numerator = first-year + second-year FTE counts)
for mid, nm, col in [('counselor', 'a school counselor', 'SCH_FTECOUNSELORS'), ('nurse', 'a school nurse', 'SCH_FTESERVICES_NUR'), ('psychologist', 'a school psychologist', 'SCH_FTESERVICES_PSY'),
                     ('social_worker', 'a school social worker', 'SCH_FTESERVICES_SOC'), ('law_enforcement_officer', 'a sworn law enforcement officer on staff', 'SCH_FTESECURITY_LEO')]:
    add(mid=f'access_{mid}', kind='expo', cnt_label=None, pct_label=f'Students attending a school with {nm}', attr=(lambda c: lambda r: (None if S(r, c) is None else (1 if S(r, c) > 0 else 0)))(col),
        tier=(2 if mid in ('counselor', 'law_enforcement_officer') else 3), direction=('neutral' if mid == 'law_enforcement_officer' else 'higher_better'), has_cnt=False,
        defn=f'share of enrolled students attending a school with {nm} (FTE above zero)')
add(mid='teachers_certified_exposure', kind='expo', cnt_label=None, pct_label='Certified share of teachers at the school the average student attends (student-weighted)',
    attr=lambda r: (None if (S(r, 'SCH_FTETEACH_CERT') is None or not S(r, 'SCH_FTETEACH_TOT')) else S(r, 'SCH_FTETEACH_CERT') / S(r, 'SCH_FTETEACH_TOT')), tier=2, direction='higher_better', has_cnt=False,
    pct_unit='percent_0_100', defn='student-weighted average of the school-level certified-teacher share (numerator = student-equivalents, not poolable)')
add(mid='teachers_inexperienced_exposure', kind='expo', cnt_label=None, pct_label='First- and second-year share of teachers at the school the average student attends (student-weighted)',
    attr=lambda r: (None if (S(r, 'SCH_FTETEACH_FY', 'SCH_FTETEACH_SY') is None or not S(r, 'SCH_FTETEACH_TOT')) else S(r, 'SCH_FTETEACH_FY', 'SCH_FTETEACH_SY') / S(r, 'SCH_FTETEACH_TOT')), tier=2,
    direction='lower_better', has_cnt=False, defn='student-weighted average of the school-level first- and second-year teacher share (numerator = student-equivalents, not poolable)')
# IDEA disability category by race (EDFacts file merged into the CRDC; 2013-14 and 2017-18)
DISC = {'AUT': ('autism', 2), 'DB': ('deaf-blindness', 3), 'DD': ('developmental delay', 3), 'EMN': ('emotional disturbance', 2), 'HI': ('hearing impairment', 3), 'MD': ('multiple disabilities', 3),
        'MR': ('intellectual disability', 2), 'OHI': ('other health impairment', 2), 'OI': ('orthopedic impairment', 3), 'SLD': ('specific learning disability', 2), 'SLI': ('speech or language impairment', 2),
        'TBI': ('traumatic brain injury', 3), 'VI': ('visual impairment', 3)}
for c, (nm, t) in DISC.items():
    race(f'idea_category_{c.lower()}', f'Students with disabilities (IDEA) identified with {nm}', [[f'DIS_{c}']], tier=t, den=[['DIS_TOT']],
         pct_phrase='students with disabilities (IDEA) of the same race reported by disability category', defn=f'IDEA students identified with {nm} (EDFacts disability category file merged into the CRDC); categories with no row for a school are zero students')
# finance (2011-12 to 2017-18 only; not collected from 2020-21)
PERS = lambda r: first(r, ('SCH_SAL_TOTPERS_WFED',), ('SCH_SAL_TOTPERS_WOFED',))   # all funds including federal (WFED >= WOFED); adding WOFED would double count
PERS_SL = lambda r: S(r, 'SCH_SAL_TOTPERS_WOFED')   # state and local funds only (the figure the Urban API publishes as salaries_total)
NPE_SL = lambda r: S(r, 'SCH_NPE_WOFED')
NPE = lambda r: first(r, ('SCH_NPE_WFED',), ('SCH_NPE_WOFED',))
TOTENR = lambda r: tot_sum(r, ['SCH_ENR'])
sch('personnel_spending', 'School personnel expenditures (salaries, state and local funds)', PERS_SL, tier=3, cnt_unit='usd', defn='total personnel salary expenditures reported by the school from state and local funds (CRDC WOFED columns, excluding federal funds)')
sch('nonpersonnel_spending', 'School non-personnel expenditures (state and local funds)', NPE_SL, tier=3, cnt_unit='usd', defn='non-personnel expenditures reported by the school from state and local funds (CRDC WOFED column)')
sch('personnel_spending_all_funds', 'School personnel expenditures (salaries, all funds including federal)', PERS, tier=3, cnt_unit='usd', defn='total personnel salary expenditures from all funds including federal funds (CRDC WFED column; the WOFED column is the state and local part of it)')
sch('nonpersonnel_spending_all_funds', 'School non-personnel expenditures (all funds including federal)', NPE, tier=3, cnt_unit='usd', defn='non-personnel expenditures from all funds including federal funds (CRDC WFED column)')
sch('teacher_salary_spending', 'Teacher salary expenditures (state and local funds)', lambda r: S(r, 'SCH_SAL_TEACH_WOFED'), tier=3, cnt_unit='usd')
add(mid='average_teacher_salary', kind='sch', cnt_label=None, pct_label='Average teacher salary per full-time-equivalent teacher (state and local funds)', attr=lambda r: S(r, 'SCH_SAL_TEACH_WOFED'),
    attr_den=lambda r: (S(r, 'SCH_FTE_TEACH_WOFED') or None), tier=2, has_cnt=False, has_pct=True, pct_unit='usd', scale=1, direction='neutral', defn='teacher salary expenditures divided by teacher FTE (state and local funds)')
add(mid='per_pupil_personnel_spending', kind='expo', cnt_label=None, pct_label='Personnel spending per pupil at the school the average student attends (student-weighted)',
    attr=lambda r: (None if (PERS(r) is None or not TOTENR(r)) else PERS(r) / TOTENR(r)), tier=2, has_cnt=False, pct_unit='usd', scale=1, direction='higher_better',
    defn='student-weighted average of school personnel salary expenditures per enrolled student')
add(mid='per_pupil_nonpersonnel_spending', kind='expo', cnt_label=None, pct_label='Non-personnel spending per pupil at the school the average student attends (student-weighted)',
    attr=lambda r: (None if (NPE(r) is None or not TOTENR(r)) else NPE(r) / TOTENR(r)), tier=3, has_cnt=False, pct_unit='usd', scale=1, direction='higher_better',
    defn='student-weighted average of school non-personnel expenditures per enrolled student')
add(mid='teacher_salary_exposure', kind='expo', cnt_label=None, pct_label='Average teacher salary at the school the average student attends (student-weighted)',
    attr=lambda r: (None if (S(r, 'SCH_SAL_TEACH_WOFED') is None or not S(r, 'SCH_FTE_TEACH_WOFED')) else S(r, 'SCH_SAL_TEACH_WOFED') / S(r, 'SCH_FTE_TEACH_WOFED')), tier=3, has_cnt=False, pct_unit='usd', scale=1,
    direction='higher_better', defn='student-weighted average of the school average salary per teacher FTE')
# ---------------------------------------------------------------- course offerings (schools serving grades 9-12) and student access
def yes9(r, col):
    v = yes(r, col)
    return 0 if (v is None and r.get(col) == '-9') else v


OFFER = [('ap', 'Advanced Placement (AP) courses', lambda r: anyflag(yes(r, 'SCH_APENR_IND'), pos(r, 'SCH_APCOURSES'), (0 if (r.get('SCH_APENR_IND') == '-9' and r.get('SCH_APCOURSES') == '-9') else None), (1 if r.get('PROVIDE_AP') == '1' else (0 if r.get('PROVIDE_AP') == '0' else None))), 1),
         ('ib', 'International Baccalaureate (IB) Diploma Programme', lambda r: yes9(r, 'SCH_IBENR_IND'), 3),
         ('dual_enrollment', 'dual enrollment or dual credit', lambda r: yes(r, 'SCH_DUAL_IND'), 2),
         ('algebra2', 'Algebra II', lambda r: anyflag(pos(r, 'SCH_MATHCLASSES_ALG2'), pos(r, 'NUM_CLASS_ALG2')), 3),
         ('calculus', 'calculus', lambda r: anyflag(pos(r, 'SCH_MATHCLASSES_CALC'), pos(r, 'NUM_CLASS_CALCULUS')), 1),
         ('physics', 'physics', lambda r: anyflag(pos(r, 'SCH_SCICLASSES_PHYS'), pos(r, 'NUM_CLASS_PHYSICS')), 2),
         ('chemistry', 'chemistry', lambda r: anyflag(pos(r, 'SCH_SCICLASSES_CHEM'), pos(r, 'NUM_CLASS_CHEMISTRY')), 3),
         ('computer_science', 'computer science', lambda r: pos(r, 'SCH_COMPCLASSES_CSCI'), 2),
         ('credit_recovery', 'a credit recovery program', lambda r: yes(r, 'SCH_CREDITRECOVERY_IND'), 3)]
for mid, nm, fl, t in OFFER:
    sch(f'offers_{mid}', f'High schools offering {nm}', fl, tier=3, univ='hs', direction='higher_better', defn=f'count of schools serving any of grades 9-12 that offer {nm} (denominator = high schools reporting)')
    add(mid=f'access_{mid}', kind='expo', cnt_label=None, pct_label=f'Students attending a high school that offers {nm}', attr=fl, univ='hs', tier=t, direction='higher_better', has_cnt=False,
        defn=f'share of the race\'s enrolled students (in schools serving grades 9-12) who attend a school offering {nm}')
# ---------------------------------------------------------------- internet access and devices (2021-22 and 2023-24)
for mid, nm, col in [('fiber', 'fiber-optic internet', 'SCH_INTERNET_FIBER'), ('wifi', 'wireless internet (Wi-Fi) in classrooms', 'SCH_INTERNET_WIFI'),
                     ('school_devices', 'school-provided internet-connected learning devices', 'SCH_INTERNET_SCHDEV'), ('takehome_devices', 'devices students can take home', 'SCH_INTERNET_STUDDEV')]:
    sch(f'internet_{mid}_schools', f'Schools with {nm}', (lambda c: lambda r: yes(r, c))(col), tier=3, defn=f'count of schools reporting {nm}')
    add(mid=f'access_internet_{mid}', kind='expo', cnt_label=None, pct_label=f'Students attending a school with {nm}', attr=(lambda c: lambda r: yes(r, c))(col), tier=3, direction='higher_better', has_cnt=False,
        defn=f'share of enrolled students attending a school reporting {nm}')
