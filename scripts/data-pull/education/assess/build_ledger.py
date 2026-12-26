"""Coverage ledger for the assess family: one row per measure x geography level x race group (year range). Built from the staged files + build tallies. Run last."""
import json, os, csv, collections, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
s = importlib.util.spec_from_file_location('edcommon', os.path.join(HERE, 'edcommon.py')); E = importlib.util.module_from_spec(s); s.loader.exec_module(E)
OUT = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\coverage-ledger-education-assess.csv'
tally = json.load(open(os.path.join(E.SCRATCH, 'build_edfacts_all.json')))['tally']
EXPECT = {'edfacts_assessments': list(range(2009, 2019)) + [2020], 'edfacts_acgr': list(range(2010, 2020)), 'edfacts_chronic': [2020, 2021, 2022], 'nde_absence': list(range(2014, 2026))}
SRCTXT = {'edfacts_assessments': 'EDFacts state assessments via Urban Institute Education Data Portal', 'edfacts_acgr': 'EDFacts ACGR via Urban Institute Education Data Portal', 'edfacts_chronic': 'ED Data Express chronic absenteeism zips (EDFacts FS195/DG814)', 'nde_absence': 'NDE Data Reports: Student Absence Counts by District xlsx'}
ENDP = {'edfacts_assessments': 'https://educationdata.urban.org/api/v1/{schools|school-districts}/edfacts/assessments/{year}/grade-99/{race|sex|special-populations}/?fips=31',
        'edfacts_acgr': 'https://educationdata.urban.org/api/v1/{schools|school-districts}/edfacts/grad-rates/{year}/?fips=31',
        'edfacts_chronic': 'https://eddataexpress.ed.gov/sites/default/files/2024-11/SY2223%20Chronic%20Absenteeism%20EDE%20110724.zip (and SY2122, SY2021)',
        'nde_absence': 'https://www.education.ne.gov/wp-content/uploads/<yyyy>/<mm>/<yyyy>-<yyyy>-Student-Absences-Counts-by-District.xlsx (12 files)'}
def fam(name):
    for k in EXPECT:
        if k in name: return k
rows = []; MEASURE = {}
def measure_of(iid): return iid
groups = collections.defaultdict(lambda: {'years': set(), 'ok': 0, 'sup': 0, 'files': set(), 'reasons': collections.Counter(), 'flag': collections.Counter()})
for kind, d, files in (('geo', E.DATA, [f for f in os.listdir(E.DATA) if f.startswith('geo_indicators_education_assess_')]),
                       ('entity', os.path.join(E.DATA, 'education_entities'), [f for f in os.listdir(os.path.join(E.DATA, 'education_entities')) if f.startswith('assess_')])):
    for f in sorted(files):
        fm = fam(f)
        for r in json.load(open(os.path.join(d, f), encoding='utf-8')):
            g = groups[(fm, r['indicator_id'], r['geography_level'], r['race_group'])]
            g['years'].add(r['year']); g['files'].add(('education_entities/' if kind == 'entity' else '') + f.split('_p')[0] if False else f)
            if r.get('suppressed'): g['sup'] += 1; g['reasons'][r.get('suppression_reason')] += 1
            else: g['ok'] += 1
labels = json.load(open(os.path.join(E.ROOT, 'scripts', 'data-pull', 'manifests', 'education_assess_indicator_metadata.json'), encoding='utf-8'))
for (fm, iid, lvl, race), g in sorted(groups.items()):
    exp = EXPECT[fm]
    if iid.endswith('_pooled3yr'): exp = [2011, 2014, 2017, 2020] if fm == 'edfacts_assessments' else [2012, 2015, 2018]
    if fm == 'nde_absence' and 'chronic' in iid: exp = [y for y in exp if y >= 2018]
    yrs = sorted(g['years']); missing = [y for y in exp if y not in g['years']]
    nw = tally.get('|'.join([iid, lvl, race]), {})
    n_not_written = nw.get('suppressed_not_written', 0)
    status = 'loaded' if g['ok'] and not missing else ('partially loaded' if g['ok'] else 'suppressed')
    if g['ok'] and (missing or n_not_written): status = 'partially loaded' if missing else 'loaded'
    if lvl == 'school' and g['ok']: status = 'partially loaded'
    reasons = '; '.join(f'{k}={v}' for k, v in g['reasons'].most_common(4))
    note = ('entity file (district/school lookup, not a geography shard). ' if lvl in ('school_district', 'school') else '') + (f'suppression reasons: {reasons}. ' if reasons else '') + (f'{n_not_written} further low-n cells (denominator < 10 or subgroup at county/place/ZIP with denominator < 100) are suppressed and NOT written (volume); counted in n_suppressed. ' if n_not_written else '')
    if lvl == 'school': note += 'school level staged for the latest three collections only (volume rule); earlier years at district level only. '
    if fm.startswith('edfacts_') and fm != 'edfacts_chronic': note += 'Source publishes ranges: value = midpoint of pooled bounds (value_is_midpoint), range_low/range_high carried. '
    if missing:
        if fm == 'edfacts_assessments': note += 'No 2019-20 assessments (federal waiver) and no Urban EDFacts file after 2020-21. '
        elif fm == 'edfacts_acgr': note += 'Urban EDFacts ACGR ends 2019-20; later ACGR years only in ED Data Express download tool (WAF challenge, restricted to automated clients). '
        elif fm == 'nde_absence' and 'chronic' in iid: note += 'chronic-absence column starts 2018-19. '
        else: note += 'group/level cells absent or suppressed in these years. '
    rows.append([labels.get(iid, {}).get('label', iid), iid, lvl, race, yrs[0], yrs[-1], ' '.join(map(str, missing)) or 'none', status, g['ok'] + g['sup'] + n_not_written, g['sup'] + n_not_written, SRCTXT[fm], ENDP[fm], note.strip()])
# ---- measures not loaded (evidence)
def nl(measure, iid, lvl, race, status, source, endpoint, note): rows.append([measure, iid, lvl, race, '', '', 'all', status, 0, 0, source, endpoint, note])
NEP = 'https://nep.education.ne.gov/ (Angular single-page app; entry point answers HTTP 200 text/html, 38,470 bytes; /robots.txt 404; no download or API links in the page; "Data Requests" is a manual request form)'
for m, ident in (('NSCAS English language arts proficiency by race and ethnicity, school/district/ESU/state, 2018 onward', 'nea_edu_nde_nscas_ela_proficient'), ('NSCAS mathematics proficiency by race and ethnicity', 'nea_edu_nde_nscas_math_proficient'), ('NSCAS science proficiency by race and ethnicity', 'nea_edu_nde_nscas_science_proficient'), ('NeSA reading, mathematics, science proficiency by race and ethnicity, 2010-2017', 'nea_edu_nde_nesa_proficient')):
    nl(m, ident, 'school/district/ESU/state', 'all races', 'not publicly published', 'Nebraska Education Profile (NDE)', NEP, 'interactive only / not bulk-published: no open CSV, Excel or documented JSON API found; the NDE assessment pages (www.education.ne.gov/assessment/...) link only technical documents. Legacy state-level education.nscas_*_proficient_race (2024) cannot be verified against a primary file.')
for m, ident in (('NDE four-year and five-year cohort graduation rate by race', 'nea_edu_nde_cohort_grad_rate'), ('NDE dropout rate by race', 'nea_edu_nde_dropout_rate'), ('NDE postsecondary enrollment by race', 'nea_edu_nde_postsecondary_enrollment'), ('NDE suspension and expulsion counts and rates by race', 'nea_edu_nde_discipline'), ('NDE teachers by race and experience', 'nea_edu_nde_teachers'), ('NDE Pre-K counts', 'nea_edu_nde_prek_counts'), ('NDE English learner and special education counts', 'nea_edu_nde_el_sped_counts')):
    nl(m, ident, 'school/district/state', 'all races', 'not publicly published', 'Nebraska Education Profile (NDE)', NEP, 'interactive only / not bulk-published: not in the NDE Data Reports downloads (district counts pdf, membership csv, free/reduced lunch xlsx, absence xlsx, stats and facts pdf). Obtainable only through the NEP viewer or a manual NDE data request.')
nl('NDE chronic absenteeism by race at district/school level', 'nea_edu_nde_chronic_absent_pct', 'school_district/school', 'by race', 'not publicly published', 'NDE Student Absence Counts by District xlsx', 'workbooks above', 'race detail is published at state level only (SUMMARY and DEMOGRAPHICS BY GRADE sheets); county/district/school sheets are all-student totals.')
nl('NDE absence by race at county, place, ZIP', 'nea_edu_nde_absent_gt20_days_pct', 'county/place/zcta', 'by race', 'not publicly published', 'NDE workbooks', 'workbooks above', 'no race split below the state in the open files; place/ZIP all-student values are pooled from school rows.')
nl('NDE discipline: Nonpublic suspension/expulsion report', 'nea_edu_nde_nonpublic_discipline', 'state', 'all', 'not yet pulled', 'NDE Consolidated Data Collection page', 'https://www.education.ne.gov/wp-content/uploads/2023/05/Report_of_Suspension_Expulsions_Nonpublic_2022-2023.pdf', 'PDF for nonpublic schools only (2022-23); not parsed (out of the public-school scope, no race detail seen).')
nl('Assessments and graduation rates after 2019-20 / 2020-21 (ED Data Express data download tool)', 'nea_edu_edfacts_*', 'school/district/state', 'by race', 'restricted', 'ED Data Express', 'https://eddataexpress.ed.gov/download/data-builder/data-download-tool?f[0]=file_spec:150&f[1]=file_spec:151&f[2]=school_year:2022-2023 -> HTTP 202, 0 bytes, header x-amzn-waf-action: challenge', 'restricted to automated clients (AWS WAF challenge); not retried or worked around.')
nl('EDFacts data files on www.ed.gov / www2.ed.gov', 'nea_edu_edfacts_*', 'school/district/state', 'by race', 'restricted', 'U.S. Department of Education', 'https://www.ed.gov/data and https://www2.ed.gov/about/inits/ed/edfacts/data-files/index.html -> HTTP 403 text/html', 'restricted to automated clients; recorded as evidence only; no other route used to fetch the same content.')
nl('Open data catalog API and Open Data Platform', 'nea_edu_edfacts_*', 'n/a', 'n/a', 'not publicly published', 'data.ed.gov, catalog.data.gov', 'https://data.ed.gov/ -> 200 (880-byte JavaScript shell), https://data.ed.gov/robots.txt -> 403 AccessDenied (XML); https://catalog.data.gov/api/3/action/package_search -> 404', 'no documented open file or API found for EDFacts assessment or graduation data newer than the Urban Institute copy.')
nl('EDFacts chronic absenteeism SY2018-19 and SY2019-20', 'nea_edu_edfacts_chronic_absent_count', 'school/district/state', 'by race', 'not yet pulled', 'ED Data Express', 'https://eddataexpress.ed.gov/resources/reports-and-files/chronic-absenteeism-data', 'the open zip files cover SY2020-21 to SY2022-23 only; earlier years and SY2023-24+ only through the restricted download tool.')
nl('EDFacts assessment and graduation: Native Hawaiian/Pacific Islander', 'nea_edu_edfacts_*', 'all', 'nhpi', 'not publicly published', 'Urban Institute EDFacts files', 'race code 6 absent in every Nebraska file checked', 'no NHPI rows in the Urban EDFacts Nebraska files (NCES state ACGR table lists NHPI only from 2015-16).')
nl('EDFacts migrant and military-connected students: graduation', 'nea_edu_edfacts_acgr_pct', 'all', 'sg', 'not publicly published', 'Urban Institute EDFacts grad-rates', 'variables list', 'the ACGR file carries race, EL, disability, economically disadvantaged, homeless and foster care subgroups only.')
nl('NDE absence at school level, 2014-15 to 2022-23', 'nea_edu_nde_absent_gt20_days_pct', 'school', 'all', 'partially loaded', 'NDE workbooks', 'SCHOOL TOTAL sheets', 'staged at district level only (volume); school rows of those years are included in the county/place/ZIP pools.')
nl('EDFacts grade-level (3-8, high school) and sex proficiency at county/place/ZIP', 'nea_edu_edfacts_*', 'county/place/zcta', 'by grade', 'partially loaded', 'Urban Institute EDFacts', 'grade-3..grade-9 endpoints', 'pulled and staged at DISTRICT level only (all-student rows by grade; grade 99 for every subgroup); the geography row shape has no grade dimension. School level: latest three collections (2016-17, 2017-18, 2020-21), grade 99 only.')
with open(OUT, 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['measure', 'indicator_id', 'geography_level', 'race_group', 'first_year', 'last_year', 'years_missing', 'status', 'n_cells', 'n_suppressed', 'source', 'endpoint_or_file', 'note']); w.writerows(rows)
print(len(rows), 'ledger rows ->', OUT)
