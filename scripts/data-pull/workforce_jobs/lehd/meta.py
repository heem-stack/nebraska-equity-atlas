"""Indicator metadata for the LEHD staging (QWI, LODES, J2J). One place for labels so labels are unique and readable in full (no LABEL_DUP).
Existing ids (qwi_*, lodes_jobs_by_*) keep their registered labels exactly; this session only extends their years (same id, new files)."""
import json, os
import common as C

QWI_SRC = 'U.S. Census Bureau, Quarterly Workforce Indicators (QWI), LEHD'
LODES_SRC = 'U.S. Census Bureau, LEHD Origin-Destination Employment Statistics (LODES8)'
J2J_SRC = 'U.S. Census Bureau, Job-to-Job Flows (J2J), LEHD'
RB_QWI = ('mixed', 'QWI crosses race with ethnicity: White, Black, Native American, Asian American, Pacific Islander and Mixed/other are race ALONE (or two-or-more) '
          'among NON-Hispanic workers; Latino is any race. The groups do not overlap, but Latino is not comparable to the others in the way an iteration table is; '
          'the all-race row (race A0, ethnicity A0) is the total.')
RB_LODES = ('alone_any_origin', 'LODES race = worker race alone (White, Black, Native American, Asian, Pacific Islander, two or more) of ANY ethnicity; Latino (CT02) is any race, '
            'so groups overlap and must never be added together; the all-worker total (C000) is the only sum.')
RB_NONE = ('not_applicable', 'All workers; the source tabulates this measure by worker characteristic, not by race.')

AGE = {'A01': 'Ages 14 to 18', 'A02': 'Ages 19 to 21', 'A03': 'Ages 22 to 24', 'A04': 'Ages 25 to 34', 'A05': 'Ages 35 to 44', 'A06': 'Ages 45 to 54',
       'A07': 'Ages 55 to 64', 'A08': 'Ages 65 to 99'}
EDU = {'E1': 'Less than high school', 'E2': 'High school or equivalent, no college', 'E3': 'Some college or associate degree',
       'E4': "Bachelor's degree or advanced degree", 'E5': 'Education not available (workers aged 24 or younger)'}
SEX = {'1': 'Male', '2': 'Female'}
DIMS = {'sex': ('worker sex', SEX), 'age': ('worker age group', AGE), 'education': ('worker education', EDU)}
FAMS = {'employment': ('qwi_avg_employment_by_{d}', 'Average quarterly employment by {t} (QWI)', 'count', 0, 'neutral',
                       'Mean of the four quarterly beginning-of-quarter QWI employment counts (all industries, private-sector ownership (QWI code A05)) for workers in this {t} group.'),
        'earnings': ('qwi_avg_monthly_earnings_by_{d}', 'Average monthly earnings by {t} (QWI)', 'usd', 0, 'higher_better',
                     'Mean of the four quarterly QWI average monthly earnings of full-quarter (stable) employees in this {t} group.'),
        'hires': ('qwi_hires_by_{d}', 'Hires per year by {t} (QWI)', 'count', 0, 'neutral', 'Sum of the four quarterly QWI hires (all accessions) in this {t} group.'),
        'separations': ('qwi_separations_by_{d}', 'Separations per year by {t} (QWI)', 'count', 0, 'neutral', 'Sum of the four quarterly QWI separations in this {t} group.')}


def qwi_group_id(fam, dim):
    return FAMS[fam][0].format(d={'sex': 'sex', 'age': 'age_group', 'education': 'education'}[dim])


def seg_id(kind, dim):
    return f'lodes_{kind}_jobs_by_{dim}_and_race'


def comp_id(kind, dim):
    return f'lodes_{kind}_jobs_by_{dim}'


M = {}


def _add(i, label, unit, dec, direction, definition, source, rb, **kw):
    e = {'label': label, 'domain': 'workforce', 'subtopic': kw.pop('subtopic', 'employment_wages'), 'unit': unit, 'decimals': dec, 'direction': direction,
         'kind': 'count' if unit == 'count' else ('rate' if unit == 'rate' else unit), 'definition': definition, 'source': source,
         'race_basis': rb[0], 'race_basis_note': rb[1], 'comparableAcrossRaces': kw.pop('comparable', False), 'measureType': kw.pop('measureType', None) or unit}
    e.update(kw)
    M[i] = e


# --- existing QWI ids (labels and units copied verbatim from economics_indicator_metadata.json; this session adds years 2010-2014 / newest) ---
_ex = json.load(open(os.path.join(C.MANIFEST_DIR, 'economics_indicator_metadata.json'), encoding='utf-8'))
for i in ('qwi_avg_employment', 'qwi_avg_monthly_earnings', 'qwi_hires', 'qwi_separations', 'qwi_turnover_rate', 'qwi_avg_employment_by_industry',
          'qwi_avg_monthly_earnings_by_industry', 'lodes_jobs_by_residence', 'lodes_jobs_by_workplace'):
    x = _ex[i]
    src = LODES_SRC if i.startswith('lodes') else QWI_SRC
    rb = RB_LODES if i.startswith('lodes') else RB_QWI
    dfn = x['definition']
    if i.startswith('qwi'):
        dfn = dfn.rstrip('.') + '. Ownership filter: QWI code A05 = private sector only (state, local and federal government employment is NOT included); the earlier text of this definition said all ownership, which was incorrect (verified against the LEHD CSV: A05 equals the private-ownership file, A00 = all ownership is larger).'
    _add(i, x['indicator'], {'percent': 'percent_0_100'}.get(x['unit'], x['unit']), x['decimals'], {'higher_is_better': 'higher_better', 'lower_is_better': 'lower_better'}.get(x['direction'], x['direction']),
         dfn, src, rb, comparable=False, extends_existing=True)

_add('qwi_avg_employment_all_ownership', 'Average quarterly employment, all ownership including government (QWI)', 'count', 0, 'neutral',
     'Mean of the four quarterly QWI beginning-of-quarter employment counts, all industries and ALL ownership (private plus federal, state and local government; QWI code A00). Larger than the private-sector series qwi_avg_employment (code A05).', QWI_SRC, RB_QWI)
_add('qwi_avg_monthly_earnings_all_ownership', 'Average monthly earnings, all ownership including government (QWI)', 'usd', 0, 'higher_better',
     'Mean of the four quarterly QWI average monthly earnings of full-quarter (stable) employees, all industries and ALL ownership (QWI code A00, includes government).', QWI_SRC, RB_QWI, comparable=True)
_add('qwi_stable_employment', 'Full-quarter employment, quarterly average (QWI)', 'count', 0, 'neutral',
     'Mean of the four quarterly QWI full-quarter (stable) employment counts: workers employed by the same employer in the previous, current and next quarter (all industries, private-sector ownership (QWI code A05)).', QWI_SRC, RB_QWI, per='workers')
_add('qwi_new_hire_earnings', 'Average monthly earnings of new hires, stable jobs (QWI)', 'usd', 0, 'higher_better',
     'Mean of the four quarterly QWI average monthly earnings of new hires who reached full-quarter (stable) status (all industries, private-sector ownership (QWI code A05)).', QWI_SRC, RB_QWI, comparable=True)
_add('qwi_job_creation', 'Jobs gained by expanding firms per year (QWI)', 'count', 0, 'neutral',
     'Sum of the four quarterly QWI firm job gains (job creation) for workers in this group.', QWI_SRC, RB_QWI)
_add('qwi_job_destruction', 'Jobs lost by shrinking firms per year (QWI)', 'count', 0, 'neutral',
     'Sum of the four quarterly QWI firm job losses (job destruction) for workers in this group.', QWI_SRC, RB_QWI)
_add('qwi_latest_quarter_employment', 'Employment in the most recent quarter (QWI)', 'count', 0, 'neutral',
     'Beginning-of-quarter QWI employment for the newest published quarter (2026 quarter 1; the annual series ends at 2025 because 2026 has one quarter).', QWI_SRC, RB_QWI, period_note='2026-Q1')
for dim, (t, groups) in DIMS.items():
    for fam, (idt, lab, unit, dec, direc, dfn) in FAMS.items():
        i = qwi_group_id(fam, dim)
        _add(i, lab.format(t=t), unit, dec, direc, dfn.format(t=t) + ' All races combined; the source does not cross sex, age or education with race.', QWI_SRC, RB_NONE,
             subtopic='worker_characteristics')

_J = [('j2j_job_to_job_hires', 'Job-to-job hires per year (J2J)', 'J2JHire', 'Sum of the four quarterly J2J job-to-job hires: workers hired after a separation with a short or no observed spell of nonemployment (state, all industries, all firm sizes and ages).'),
      ('j2j_job_to_job_separations', 'Job-to-job separations per year (J2J)', 'J2JSep', 'Sum of the four quarterly J2J job-to-job separations: separations followed by a hire with a short or no spell of nonemployment.'),
      ('j2j_hires_from_nonemployment', 'Hires from nonemployment per year (J2J)', 'NEHire', 'Sum of the four quarterly J2J hires following any spell of nonemployment.'),
      ('j2j_separations_to_nonemployment', 'Separations to nonemployment per year (J2J)', 'ENSep', 'Sum of the four quarterly J2J separations into any spell of nonemployment.')]
for i, lab, var, dfn in _J:
    _add(i, lab, 'count', 0, 'neutral', dfn + ' Race groups: race alone among non-Hispanic workers; Latino any race.', J2J_SRC, RB_QWI, subtopic='job_flows')
_add('j2j_job_to_job_separation_rate', 'Job-to-job separation rate (J2J)', 'percent_0_100', 1, 'neutral',
     'Annual job-to-job separations as a percent of average beginning-of-quarter main jobs (sum of four quarterly J2JSep divided by the mean of four quarterly MainB). Derived by this pipeline from two published J2J measures; the Census does not publish this annual rate.',
     J2J_SRC, RB_QWI, subtopic='job_flows', comparable=True)

_AGE_LAB = {'age': 'worker age group', 'earnings': 'worker monthly earnings band', 'industry_class': 'industry class'}
for kind, kt, kd in (('res', 'Jobs held by residents', 'RAC (residence area characteristics: jobs of workers who LIVE in the area)'),
                     ('wrk', 'Jobs located in the area', 'WAC (workplace area characteristics: jobs located in the area)')):
    for dim, t in _AGE_LAB.items():
        _add(seg_id(kind, dim), f'{kt} by {t} and worker race (LODES)', 'count', 0, 'neutral',
             f'LODES8 {kd}, segment files for {t} (all jobs, JT00), by worker race. A composition count with synthetic-data noise infused by the Census; zero means no jobs. Not a disparity measure.',
             LODES_SRC, RB_LODES, subtopic='commuting_jobs')
    for dim, t in (('industry', 'industry sector'), ('education', 'worker education'), ('sex', 'worker sex')):
        _add(comp_id(kind, dim), f'{kt} by {t} (LODES)', 'count', 0, 'neutral',
             f'LODES8 {kd}, all jobs (JT00) by {t}; all workers (the source does not cross this with race). Education is tabulated for workers aged 30 and older only. Synthetic-data noise infused; zero means no jobs.',
             LODES_SRC, RB_NONE, subtopic='commuting_jobs')

PERIOD = {'qwi': 'ACS-free; annual = four quarters', }


def label(i):
    return M[i]['label']


def dump(path=None, extra=None):
    out = {}
    for i, e in M.items():
        o = dict(e)
        o['indicator'] = o['label']
        o['scale'] = 'percent 0-100' if o['unit'] == 'percent_0_100' else o['unit']
        o['unitLabel'] = o['unit']
        out[i] = o
    return out


if __name__ == '__main__':
    labs = [e['label'] for e in M.values()]
    assert len(labs) == len(set(labs)), 'duplicate labels'
    print(len(M), 'ids, labels unique')
