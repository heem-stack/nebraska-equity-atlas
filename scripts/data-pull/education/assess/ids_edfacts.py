"""Indicator id table for the EDFacts (Urban Institute Education Data Portal) assessment and graduation series (topic-education `assess`)."""
SUBGROUPS = {  # key -> (label fragment, source variable)
    'econ_disadvantaged': ('economically disadvantaged students', 'econ_disadvantaged'),
    'disability': ('students with disabilities (IDEA)', 'disability'),
    'english_learner': ('English learners', 'lep'),
    'homeless': ('students experiencing homelessness', 'homeless'),
    'foster_care': ('students in foster care', 'foster_care'),
    'migrant': ('migrant students', 'migrant'),
    'military_connected': ('military-connected students', 'military_connected'),
    'female': ('female students', 'sex'),
    'male': ('male students', 'sex'),
}
GRAD_SUBGROUPS = ['econ_disadvantaged', 'disability', 'english_learner', 'homeless', 'foster_care']
SUBJECT = {'read': 'reading or language arts', 'math': 'mathematics'}

def assess_id(subject, sg=None, kind='pct'):
    base = {'pct': f'nea_edu_edfacts_{subject}_prof_pct', 'count': f'nea_edu_edfacts_{subject}_tested_count'}[kind]
    return base + (f'_sg_{sg}' if sg else '')
def grad_id(sg=None, kind='pct'):
    base = {'pct': 'nea_edu_edfacts_acgr_pct', 'count': 'nea_edu_edfacts_acgr_cohort_count'}[kind]
    return base + (f'_sg_{sg}' if sg else '')

def assess_label(subject, sg=None, kind='pct'):
    who = SUBGROUPS[sg][0] if sg else 'students, by race and ethnicity'
    if kind == 'pct':
        return f'Share proficient in {SUBJECT[subject]}, {who}, state assessment (EDFacts, midpoint of reported range)'
    return f'Students tested in {SUBJECT[subject]} with a proficiency level, {who} (EDFacts, schools located here)'
def grad_label(sg=None, kind='pct'):
    who = SUBGROUPS[sg][0] if sg else 'students, by race and ethnicity'
    if kind == 'pct':
        return f'Four-year adjusted cohort graduation rate, {who} (EDFacts, midpoint of reported range)'
    return f'Four-year adjusted cohort size, {who} (EDFacts, schools located here)'
