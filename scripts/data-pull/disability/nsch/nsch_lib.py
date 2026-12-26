"""NSCH estimation library: Nebraska subsets of the public-use topical files, measure definitions, weighted proportions with Taylor-series
linearization, Korn-Graubard intervals and NCHS Series 2 No. 175 reliability flags. No network access here (nsch_download.py fetches the files).

Design (NCHS 'NSCH Guide to Multi-Year Estimates', Oct 2025): weight FWC, strata = FIPSST x STRATUM, cluster (PSU) = HHID, Stata singleunit(certainty).
Nebraska is analysed alone (strata are nested in states, so the variance of a state estimate does not depend on other states); every domain
(race group, CSHCN, item universe) is a SUBPOPULATION estimate inside the full Nebraska design (all children of that year or pool keep their PSU/stratum
position; those outside the domain contribute zero scores), never a listwise subset.
"""
import glob, os, sys
import numpy as np
import pandas as pd
from scipy import stats

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as d  # noqa: E402

YEARS = list(range(2016, 2026))
SCRATCH = os.path.join(d.VERIFY_CACHE, 'nsch')          # unzipped .dta (own directory)
NE_CACHE = os.path.join(d.VERIFY_CACHE, 'nsch_ne')       # Nebraska-only extracts (scratch, never under public/ or scripts/)
POOLS = [(2016, 2019), (2020, 2022), (2023, 2025), (2016, 2025)]   # three non-overlapping pools + the full period
NE = 31
Z90 = 1.6448536269514722
MIN_N = 30   # unweighted denominator below this is suppressed (NCHS Series 2 No. 175 minimum sample size)

NEED = ['FIPSST', 'STRATUM', 'HHID', 'FWC', 'SC_AGE_YEARS', 'SC_CSHCN', 'SC_RACE_R', 'SC_HISPANIC_R', 'CURRCOV', 'K4Q04_R', 'K4Q01', 'DOWNSYN', 'BLINDNESS', 'K2Q43B', 'K2Q61A',
        'K2Q30A', 'K2Q30B', 'K2Q31A', 'K2Q31B', 'K2Q32A', 'K2Q32B', 'K2Q33A', 'K2Q33B', 'K2Q34A', 'K2Q34B', 'K2Q35A', 'K2Q35B', 'K2Q36A', 'K2Q36B',
        'K2Q37A', 'K2Q37B', 'K2Q38A', 'K2Q38B', 'K2Q42A', 'K2Q42B', 'K2Q60A', 'K2Q60B',
        # expanded CSHCN (HRSA Title V code): functional difficulties and conditions
        'BREATHING', 'SWALLOWING', 'STOMACH', 'PHYSICALPAIN', 'HANDS', 'COORDINATION', 'MEMORYCOND', 'WALKSTAIRS', 'DRESSING', 'ERRANDALONE',
        'ALLERGIES_CURR', 'ARTHRITIS_CURR', 'AUTOIMMUNE', 'BLOOD', 'CYSTFIB', 'K2Q41B', 'DIABETES_CURR', 'FASD', 'GENETIC', 'HEADACHE_CURR', 'HEART_CURR', 'K2Q40B']
DIFFICULTIES = ['BREATHING', 'SWALLOWING', 'STOMACH', 'PHYSICALPAIN', 'HANDS', 'COORDINATION', 'MEMORYCOND', 'WALKSTAIRS', 'DRESSING', 'ERRANDALONE', 'K2Q43B', 'BLINDNESS']
CONDITIONS = ['ALLERGIES_CURR', 'ARTHRITIS_CURR', 'AUTOIMMUNE', 'BLOOD', 'CYSTFIB', 'K2Q41B', 'DIABETES_CURR', 'DOWNSYN', 'FASD', 'GENETIC', 'HEADACHE_CURR', 'HEART_CURR', 'K2Q30B',
              'K2Q31B', 'K2Q32B', 'K2Q33B', 'K2Q34B', 'K2Q35B', 'K2Q36B', 'K2Q37B', 'K2Q38B', 'K2Q40B', 'K2Q42B', 'K2Q60B', 'K2Q61A']

# race / ethnicity from the survey's constructed variables SC_RACE_R (race alone, 'Detailed') and SC_HISPANIC_R
RACE_CATS = {'SC_RACE_R': {1: 'White alone', 2: 'Black or African American alone', 3: 'American Indian or Alaska Native alone', 4: 'Asian alone',
                           5: 'Native Hawaiian and Other Pacific Islander alone', 7: 'Two or More Races'},
             'SC_HISPANIC_R': {1: 'Hispanic or Latino Origin', 2: 'Not Hispanic or Latino Origin'}}
RACE_MAP = {'white': (1, 2), 'black': (2, 2), 'aian': (3, 2), 'asian': (4, 2), 'nhpi': (5, 2), 'multiracial': (7, 2)}   # (SC_RACE_R, SC_HISPANIC_R); hispanic = SC_HISPANIC_R 1
RACE_ORDER = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']
RACE_DESC = {'all': 'All children', 'white': 'White alone, not Hispanic', 'black': 'Black or African American alone, not Hispanic', 'hispanic': 'Hispanic or Latino, any race',
             'asian': 'Asian alone, not Hispanic', 'aian': 'American Indian or Alaska Native alone, not Hispanic', 'nhpi': 'Native Hawaiian and Other Pacific Islander alone, not Hispanic',
             'multiracial': 'Two or More Races, not Hispanic'}


def ne_file(y):
    return os.path.join(NE_CACHE, f'ne_{y}.pkl')


def load_year(y, refresh=False):
    """Nebraska rows of the topical file of year y (columns NEED, upper-cased, design variables standardised)."""
    p = ne_file(y)
    if os.path.exists(p) and not refresh:
        return pd.read_pickle(p)
    f = glob.glob(os.path.join(SCRATCH, str(y), '*.dta'))[0]
    with pd.io.stata.StataReader(f) as rd:
        names = {k.upper(): k for k in rd.variable_labels()}
        df = rd.read(convert_categoricals=False)
    df.columns = [c.upper() for c in df.columns]
    df = df[df['FIPSST'] == NE][[c for c in NEED if c in df.columns]].copy()
    df['STRATUM'] = df['STRATUM'].astype(str).str.strip().replace({'2A': '2'})   # NCHS guide: recode 2A to 2 so 2016 (two strata) can be pooled
    df['YEAR'] = y
    os.makedirs(NE_CACHE, exist_ok=True)
    df.to_pickle(p)
    return df


def _isin(s, vals):
    return s.isin(vals).to_numpy()


def cond_current(a, b):
    """'Currently has' from the ever-told item a and the currently-has follow-up b (1 yes, 2 no): yes = a1 & b1; no = a2, or a1 & b2; else not in the universe."""
    def f(df):
        A, B = df[a], df[b]
        yes = (A == 1) & (B == 1)
        no = (A == 2) | ((A == 1) & (B == 2))
        return (yes | no).to_numpy(), yes.to_numpy()
    return f


def ever(a):
    def f(df):
        A = df[a]
        return A.isin([1, 2]).to_numpy(), (A == 1).to_numpy()
    return f


def yesno_item(v, yes_vals=(1,), all_vals=(1, 2), within=None):
    def f(df):
        S = df[v]
        uni = S.isin(all_vals)
        if within is not None:
            uni = uni & (df[within[0]] == within[1])
        return uni.to_numpy(), (uni & S.isin(yes_vals)).to_numpy()
    return f


# key, label stem, definition builder, variables, question (verbatim, from the 2021-2025 topical variable list), kind, direction
MEASURES = [
    dict(key='cshcn', stem='Children with special health care needs, screener definition', fn=lambda df: (df['SC_CSHCN'].isin([1, 2]).to_numpy(), (df['SC_CSHCN'] == 1).to_numpy()),
         vars='SC_CSHCN', basis='CSHCN Screener (K2Q10-K2Q23): meets at least one screener criterion with a condition lasting or expected to last 12 months or longer',
         q="CSHCN Screener, five consequence-based criteria: prescription medicine, more medical, mental health or educational services than usual, limited ability, special therapy, or treatment/counseling for an emotional, developmental or behavioral problem, each due to a health condition lasting or expected to last 12 months or longer",
         kind='current', direction='lower_better', unit_note='children 0-17'),
    dict(key='asd_current', stem='Children currently with autism spectrum disorder', fn=cond_current('K2Q35A', 'K2Q35B'), vars='K2Q35A + K2Q35B',
         q="Has a doctor or other health care provider EVER told you that this child has Autism or Autism Spectrum Disorder (ASD)? (include Asperger's Disorder or PDD) / If yes, does this child CURRENTLY have the condition?",
         kind='current', direction='lower_better'),
    dict(key='adhd_current', stem='Children currently with ADD or ADHD', fn=cond_current('K2Q31A', 'K2Q31B'), vars='K2Q31A + K2Q31B',
         q="Has a doctor or other health care provider EVER told you that this child has Attention Deficit Disorder or Attention-Deficit/Hyperactivity Disorder, that is, ADD or ADHD? / If yes, does this child CURRENTLY have the condition?",
         kind='current', direction='lower_better'),
    dict(key='developmental_delay_current', stem='Children currently with developmental delay', fn=cond_current('K2Q36A', 'K2Q36B'), vars='K2Q36A + K2Q36B',
         q="Has a doctor, other health care provider, or educator EVER told you that this child has Developmental Delay? / If yes, does this child CURRENTLY have the condition?",
         kind='current', direction='lower_better'),
    dict(key='intellectual_disability_current', stem='Children currently with an intellectual disability', fn=cond_current('K2Q60A', 'K2Q60B'), vars='K2Q60A + K2Q60B',
         q="Has a doctor, other health care provider, or educator EVER told you that this child has Intellectual Disability (formerly known as Mental Retardation)? / If yes, does this child CURRENTLY have the condition (the disability, from 2018)?",
         kind='current', direction='lower_better'),
    dict(key='learning_disability_current', stem='Children currently with a learning disability', fn=cond_current('K2Q30A', 'K2Q30B'), vars='K2Q30A + K2Q30B',
         q="Has a doctor, other health care provider, or educator EVER told you that this child has a Learning Disability? / If yes, does this child CURRENTLY have the disability (the condition, 2016-2017)?",
         kind='current', direction='lower_better'),
    dict(key='speech_language_current', stem='Children currently with a speech or other language disorder', fn=cond_current('K2Q37A', 'K2Q37B'), vars='K2Q37A + K2Q37B',
         q="Has a doctor, other health care provider, or educator EVER told you that this child has a speech or other language disorder? / If yes, does this child CURRENTLY have the condition?",
         kind='current', direction='lower_better'),
    dict(key='anxiety_current', stem='Children currently with anxiety problems', fn=cond_current('K2Q33A', 'K2Q33B'), vars='K2Q33A + K2Q33B',
         q="Has a doctor or other health care provider EVER told you that this child has Anxiety Problems? / If yes, does this child CURRENTLY have the condition (these problems, from 2023)?",
         kind='current', direction='lower_better'),
    dict(key='depression_current', stem='Children currently with depression', fn=cond_current('K2Q32A', 'K2Q32B'), vars='K2Q32A + K2Q32B',
         q="Has a doctor or other health care provider EVER told you that this child has Depression? / If yes, does this child CURRENTLY have the condition?",
         kind='current', direction='lower_better'),
    dict(key='behavior_conduct_current', stem='Children currently with behavioral or conduct problems', fn=cond_current('K2Q34A', 'K2Q34B'), vars='K2Q34A + K2Q34B',
         q="Has a doctor, other health care provider, or educator EVER told you that this child has Behavioral or Conduct Problems? / If yes, does this child CURRENTLY have the condition (these problems, from 2023)?",
         kind='current', direction='lower_better'),
    dict(key='tourette_current', stem='Children currently with Tourette syndrome', fn=cond_current('K2Q38A', 'K2Q38B'), vars='K2Q38A + K2Q38B',
         q="Has a doctor or other health care provider EVER told you that this child has Tourette Syndrome? / If yes, does this child CURRENTLY have the condition?",
         kind='current', direction='lower_better'),
    dict(key='epilepsy_current', stem='Children currently with epilepsy or a seizure disorder', fn=cond_current('K2Q42A', 'K2Q42B'), vars='K2Q42A + K2Q42B',
         q="Has a doctor or other health care provider EVER told you that this child has Epilepsy or seizure disorder? / If yes, does this child CURRENTLY have the condition?",
         kind='current', direction='lower_better'),
    dict(key='cerebral_palsy_ever', stem='Children ever told they have cerebral palsy', fn=ever('K2Q61A'), vars='K2Q61A',
         q="Has a doctor or other health care provider EVER told you that this child has Cerebral Palsy? (the 'currently' follow-up K2Q61B exists only 2016-2020, so the ever-told item is used for every year)",
         kind='ever', direction='lower_better'),
    dict(key='down_syndrome_ever', stem='Children ever told they have Down syndrome', fn=ever('DOWNSYN'), vars='DOWNSYN',
         q="Has a doctor or other health care provider EVER told you that this child has Down Syndrome? (the 'currently' follow-up DOWNSYN_CURR exists only 2016-2017, so the ever-told item is used for every year)",
         kind='ever', direction='lower_better'),
    dict(key='hearing_problems', stem='Children with deafness or problems with hearing', fn=yesno_item('K2Q43B'), vars='K2Q43B',
         q="Does this child have any of the following? Deafness or problems with hearing (present-tense item, no ever-told wording)", kind='present', direction='lower_better'),
    dict(key='vision_problems', stem='Children with blindness or problems with seeing', fn=yesno_item('BLINDNESS'), vars='BLINDNESS',
         q="Does this child have any of the following? Blindness or problems with seeing, even when wearing glasses (present-tense item, no ever-told wording)", kind='present', direction='lower_better'),
    dict(key='cshcn_insured', stem='Children with special health care needs who are currently insured', fn=yesno_item('CURRCOV', within=('SC_CSHCN', 1)), vars='CURRCOV among SC_CSHCN = 1',
         q="Is this child CURRENTLY covered by ANY kind of health insurance or health coverage plan? (asked of all children; staged for children with special health care needs)", kind='access', direction='higher_better',
         uni='children with special health care needs'),
    dict(key='cshcn_personal_doctor', stem='Children with special health care needs who have a personal doctor or nurse', fn=yesno_item('K4Q04_R', yes_vals=(1, 2), all_vals=(1, 2, 3), within=('SC_CSHCN', 1)),
         vars='K4Q04_R in (1, 2) among SC_CSHCN = 1',
         q="Do you have one or more persons you think of as this child's personal doctor or nurse? (yes, one person / yes, more than one person versus no). This is ONE component of the medical-home composite, not the composite itself",
         kind='access', direction='higher_better', uni='children with special health care needs'),
    dict(key='cshcn_usual_sick_care', stem='Children with special health care needs who have a usual place for sick care', fn=yesno_item('K4Q01', within=('SC_CSHCN', 1)), vars='K4Q01 among SC_CSHCN = 1',
         q="Is there a place you or another caregiver USUALLY take this child when they are sick or you need advice about their health? (one component of the medical-home composite, not the composite)",
         kind='access', direction='higher_better', uni='children with special health care needs'),
]


def cshcn_expanded(df):
    """HRSA Title V code (Title _V_Code_Stata_2016-2025.do): cshcn_exp = SC_CSHCN == 1 | (diffcnt >= 1 & condcnt >= 1). diffcnt counts the 12 functional-difficulty items = 1;
    condcnt counts the condition items = 1 (union list: a variable absent in a year is missing there, which matches the per-year lists of 22 / 23 / 22 conditions)."""
    diff = sum((df[v] == 1).astype(int) for v in DIFFICULTIES if v in df)
    cond = sum((df[v] == 1).astype(int) for v in CONDITIONS if v in df)
    exp = (df['SC_CSHCN'] == 1) | ((diff >= 1) & (cond >= 1))
    return df['SC_CSHCN'].isin([1, 2]).to_numpy(), exp.to_numpy()


AGE_VARIANTS = [('asd_current', 'Children ages 3 to 17 currently with autism spectrum disorder'), ('adhd_current', 'Children ages 3 to 17 currently with ADD or ADHD'),
                ('anxiety_current', 'Children ages 3 to 17 currently with anxiety problems'), ('depression_current', 'Children ages 3 to 17 currently with depression'),
                ('behavior_conduct_current', 'Children ages 3 to 17 currently with behavioral or conduct problems')]
_base = {m['key']: m for m in MEASURES}
for _k, _stem in AGE_VARIANTS:
    _m = dict(_base[_k])
    _m.update(key=_k + '_3_17', stem=_stem, age_min=3, ages='3 to 17')
    MEASURES.append(_m)
MEASURES.append(dict(key='cshcn_expanded', stem='Children with special health care needs, expanded definition', fn=cshcn_expanded,
                     vars='SC_CSHCN + 12 difficulty items + condition items (HRSA Title V code)',
                     q="Expanded CSHCN (HRSA MCHB, Title V code 2016-2025): meets the CSHCN Screener, OR has at least one of 12 functional difficulties (breathing, swallowing, digesting food, "
                       "physical pain, hands, coordination, memory/concentration, walking stairs, dressing, errands alone, hearing, vision) AND at least one of 22-23 current or lifelong health conditions "
                       "(per year; the Title V list: allergies, arthritis (to 2021), autoimmune (2022+), blood disorders, cystic fibrosis, diabetes, Down syndrome, FASD (2022+), genetic condition (to 2022), "
                       "headaches, heart condition, learning disability, ADD/ADHD, depression, anxiety, behavior problems, autism, developmental delay, speech disorder, Tourette, asthma, epilepsy, intellectual disability, cerebral palsy)",
                     kind='current', direction='lower_better', basis='expanded', unit_note='children 0-17'))



def groups(df):
    """-> {race slug: boolean mask} for the survey's constructed race/Hispanic variables."""
    r, h = df['SC_RACE_R'], df['SC_HISPANIC_R']
    m = {'all': np.ones(len(df), bool), 'hispanic': (h == 1).to_numpy()}
    for g, (rc, hc) in RACE_MAP.items():
        m[g] = ((r == rc) & (h == hc)).to_numpy()
    return m


def pool_frame(y0, y1):
    ys = [y for y in YEARS if y0 <= y <= y1]
    df = pd.concat([load_year(y) for y in ys], ignore_index=True)
    df['FWC'] = df['FWC'] / len(ys)           # NCHS guide: divide the weight by the number of pooled years (average annual population)
    return df


def design(df):
    """(w, psu index, stratum index, n_psu, n_strata) for the whole Nebraska design of this frame."""
    w = df['FWC'].to_numpy(float)
    psu = pd.factorize(df['HHID'])[0]
    st = pd.factorize(df['STRATUM'].astype(str))[0]
    # each PSU must live in exactly one stratum
    chk = pd.DataFrame({'p': psu, 's': st}).groupby('p')['s'].nunique()
    assert (chk == 1).all(), 'HHID spans strata'
    return w, psu, st, int(psu.max()) + 1, int(st.max()) + 1


def taylor(w, psu, st, nps, nst, u, y, dom):
    """Ratio p = sum(w d u y)/sum(w d u); linearised scores per PSU, stratified variance with finite-sample factor n_h/(n_h-1); single-PSU strata contribute 0 (certainty).
    Returns dict(p, var, n_dom, k_dom, wnum, wden, lonely)."""
    m = dom & u
    n = int(m.sum())
    if n == 0:
        return dict(n=0)
    wd = w * m
    den = wd.sum()
    wn = (wd * y).sum()
    p = wn / den
    z = wd * (y.astype(float) - p) / den
    zp = np.bincount(psu, weights=z, minlength=nps)                     # PSU totals
    # stratum of each PSU
    st_of = np.zeros(nps, int)
    st_of[psu] = st
    var, lonely = 0.0, 0
    for h in range(nst):
        sel = st_of == h
        nh = int(sel.sum())
        if nh < 2:
            lonely += 1
            continue
        zh = zp[sel]
        var += nh / (nh - 1) * ((zh - zh.mean()) ** 2).sum()
    return dict(p=p, var=var, n=n, k=int((m & y).sum()), wnum=wn, wden=den, lonely=lonely)


def kg_interval(p, var, n, n_rows, df_design, level=0.95):
    """Korn-Graubard / Clopper-Pearson interval with effective sample size (NCHS Series 2 No. 175 Appendix; same as survey::svyciprop(method='beta'));
    n_eff = p(1-p)/var * (t_{n_rows-1}/t_{df})^2, capped at the unweighted denominator n. Returns (lo, hi, n_eff) as proportions."""
    a = 1 - level
    if var <= 0 or p <= 0 or p >= 1:
        neff = float(n)
    else:
        neff = p * (1 - p) / var
        neff *= (stats.t.ppf(a / 2, n_rows - 1) / stats.t.ppf(a / 2, df_design)) ** 2
        neff = min(neff, float(n))
    x = neff * p
    lo = 0.0 if x <= 0 else stats.beta.ppf(a / 2, x, neff - x + 1)
    hi = 1.0 if x >= neff else stats.beta.ppf(1 - a / 2, x + 1, neff - x)
    return float(lo), float(hi), float(neff)


def nchs_flags(p, lo, hi, neff, k):
    """NCHS Series 2 No. 175 (2017) proportion standards (reliability-standard.md section 3): effective n < 30; CI width >= 0.30; CI width 0.05-0.30 with relative width
    (width/p) > 130%. Project addition (as in pums_pull.py): fewer than 10 sampled cases. Returns list of reason codes (empty = passes)."""
    out = []
    w = hi - lo
    if neff < 30:
        out.append('effective_n_lt_30')
    if w >= 0.30:
        out.append('ci_width_ge_30pts')
    elif w >= 0.05 and p > 0 and w / p > 1.30:
        out.append('relative_ci_width_gt_130pct')
    if k < 10:
        out.append('fewer_than_10_cases')
    return out


def estimate_cell(des, u, y, dom):
    """Full estimate record for one measure x group in one design; None-free dict with 'status' in ok | low_n | zero_cases."""
    w, psu, st, nps, nst = des
    t = taylor(w, psu, st, nps, nst, u, y, dom)
    if t['n'] == 0:
        return dict(status='low_n', n=0, k=0)
    if t['n'] < MIN_N:
        return dict(status='low_n', n=t['n'], k=t['k'])
    if t['k'] == 0:
        return dict(status='zero_cases', n=t['n'], k=0, wden=t['wden'])
    se = float(np.sqrt(t['var']))
    lo, hi, neff = kg_interval(t['p'], t['var'], t['n'], len(w), nps - nst)
    return dict(status='ok', n=t['n'], k=t['k'], p=t['p'], se=se, lo=lo, hi=hi, neff=neff, wnum=t['wnum'], wden=t['wden'], lonely=t['lonely'],
                flags=nchs_flags(t['p'], lo, hi, neff, t['k']))
