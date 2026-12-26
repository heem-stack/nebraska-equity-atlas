"""Fixture tests for crdc_core / crdc_catalog (no network, no zips). Run: python -I scripts/data-pull/education/crdc/test_crdc_core.py  (exit 0 = pass)."""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from crdc_core import *
import crdc_catalog as CAT

def rec(**kw):
    r = {'LEAID': '3100002', 'SCHID': '191'}
    for R in RACE:
        for S in 'MF':
            r[f'SCH_ENR_{R}_{S}'] = '10'
    r.update(kw); return r

def cols_of(r): return set(r)

def spec(mid): return next(s for s in CAT.SPECS if s['mid'] == mid)

def t_school_key():
    assert school_key({'LEAID': '3100002.0', 'SCHID': '191'}) == '310000200191'
    assert school_key({'NCESSCH': '310000200191'}) == '310000200191'

def t_adapt_2012():
    a = adapt_2012({'M_AME_7_ENROL': '3', 'F_2_OR_MORE-ALG_G9_G10': '4', 'M_HI_PAC_7_ALG_ENR_G9_G10': '5', 'Incomplete': 'x'})
    assert a['X12_ENROL_AM_M'] == '3' and a['X12_ALG_G9_G10_TR_F'] == '4' and a['X12_ALG_G9_G10_HP_M'] == '5' and a['Incomplete'] == 'x'

def t_reserve_codes():
    r = rec(SCH_IDEAENR_BL_M='-9', SCH_IDEAENR_BL_F='2')
    assert race_sum(r, ['SCH_IDEAENR'], 'BL') is None          # reserve code -> unknown, never 0
    assert race_sum(r, ['SCH_IDEAENR'], 'BL', zero=True) == 2.0  # skip pattern: school reported no events
    assert num({'a': '-2'}, 'a') == (None, -2)

def t_race_measure_and_all():
    r = rec()
    for R in RACE:
        for S in 'MF':
            r[f'SCH_IDEAENR_{R}_{S}'] = '1'
    fn = CAT.make_fn(spec('idea_enrolled'), 2022, cols_of(r))
    out = fn(r)
    assert out['black'] == (2.0, 20.0) and out['all'] == (14.0, 140.0)

def t_all_requires_every_race_else_tot_fallback():
    r = rec(); r['SCH_IDEAENR_BL_M'] = '-9'
    for R in RACE:
        for S in 'MF':
            r.setdefault(f'SCH_IDEAENR_{R}_{S}', '1')
    r['SCH_IDEAENR_BL_M'] = '-9'; r['TOT_ENR_M'] = '70'; r['TOT_ENR_F'] = '70'; r['TOT_IDEAENR_M'] = '7'; r['TOT_IDEAENR_F'] = '7'
    out = CAT.make_fn(spec('idea_enrolled'), 2022, cols_of(r))(r)
    assert out['black'] is None and out['all'] == (14.0, 140.0)

def t_hs_universe_and_zero_fill():
    r = rec(SCH_GRADE_G09='Yes', SCH_APENR_IND='No')
    for R in RACE:
        for S in 'MF':
            r[f'SCH_APENR_{R}_{S}'] = '-9'
    out = CAT.make_fn(spec('ap_any'), 2022, cols_of(r))(r)
    assert out['white'] == (0.0, 20.0)                          # high school without AP: zero students, enrolled students stay in the denominator
    e = rec(SCH_GRADE_G05='Yes'); e.update({k: '-9' for k in r if k.startswith('SCH_APENR_')})
    assert CAT.make_fn(spec('ap_any'), 2022, cols_of(e))(e) is None   # elementary school is outside the universe

def t_exposure_and_sch():
    r = rec(SCH_GRADE_G10='Yes', SCH_MATHCLASSES_CALC='2')
    for R in RACE:
        for S in 'MF':
            r[f'SCH_MATHENR_CALC_{R}_{S}'] = '0'
    out = CAT.make_fn(spec('access_calculus'), 2022, cols_of(r))(r)
    assert out['black'] == (20.0, 20.0)
    r2 = rec(SCH_GRADE_G10='Yes', SCH_MATHCLASSES_CALC='0')
    assert CAT.make_fn(spec('access_calculus'), 2022, cols_of(r2))(r2)['black'] == (0.0, 20.0)
    f = CAT.make_fn(spec('counselors_fte'), 2022, {'SCH_FTECOUNSELORS'})
    assert f({'SCH_FTECOUNSELORS': '1.5'}) == {'all': (1.5, 1.0)}
    assert f({'SCH_FTECOUNSELORS': '-9'}) is None

def t_catalog_integrity():
    ids = [s['mid'] for s in CAT.SPECS]; assert len(ids) == len(set(ids))
    labels = []
    for s in CAT.SPECS:
        assert s['tier'] in (1, 2, 3) and s['direction'] in ('higher_better', 'lower_better', 'neutral')
        for k, used in (('cnt_label', s['has_cnt']), ('pct_label', s['has_pct'])):
            if used:
                assert s[k], (s['mid'], k); labels.append(s[k]); assert '\u2014' not in s[k] and not s[k][0].islower()
    assert len(labels) == len(set(labels)), 'duplicate labels'

if __name__ == '__main__':
    for n, f in list(globals().items()):
        if n.startswith('t_'):
            f(); print('ok', n)
