"""Builds the highered manifest, indicator metadata and coverage ledger from the staged files (no network).
Writes: scripts/data-pull/manifests/education_highered.json, education_highered_indicator_metadata.json, and the ledger csv in the fix-reports folder.
Usage: python -I build_manifests.py"""
import sys, os, json, glob, csv, collections, time, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ipeds_common as ic

ROOT = ic.ROOT; PUB = ic.PUB; ENT = os.path.join(PUB, 'education_entities')
STAGE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'education', 'highered', 'stage')
MAN = os.path.join(ROOT, 'scripts', 'data-pull', 'manifests')
FIX = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
NOW = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())

ip = json.load(open(os.path.join(STAGE, 'ipeds_run_EF_EFFY_C_GR_GR200_OM_EFD_ADM_IC_SFA_STAFF.json')))
sc = json.load(open(os.path.join(STAGE, 'scorecard_run.json')))
rp = json.load(open(os.path.join(STAGE, 'rural_pool_run.json')))
MEAS = {}
MEAS.update(ip['meas']); MEAS.update(sc['meas']); MEAS.update(rp['meta'])

# ---- scan staged files -> (id, level, race) cells ----
files = sorted(glob.glob(os.path.join(PUB, 'geo_indicators_education_highered_*.json'))) + sorted(glob.glob(os.path.join(ENT, 'highered_*.json')))
cells = collections.defaultdict(lambda: dict(years=set(), n=0, nsup=0, rows_nonnull=0))
fileinfo = {}
for f in files:
    name = os.path.basename(f)
    if 'directory' in name:
        fileinfo[name] = dict(rows=len(json.load(open(f, encoding='utf-8'))), bytes=os.path.getsize(f), ids=0, suppressed=0, entity=True); continue
    rows = json.load(open(f, encoding='utf-8'))
    ids = set(); sup = 0
    for r in rows:
        k = (r['indicator_id'], r['geography_level'], r['race_group'])
        c = cells[k]; c['years'].add(r['year']); c['n'] += 1
        if r.get('suppressed'):
            c['nsup'] += 1; sup += 1
        ids.add(r['indicator_id'])
    fileinfo[name] = dict(rows=len(rows), bytes=os.path.getsize(f), ids=len(ids), suppressed=sup, entity=name.startswith('highered_'))
    del rows

def fam(mid):
    base = mid.replace('_rural_pool', '').replace('_pooled3yr', '')
    if base.startswith('nea_edu_scorecard_'):
        return 'SC'
    t = base.replace('nea_edu_ipeds_', '')
    for pre, f in (('fall_enrollment', 'EF'), ('enrollment_12month', 'EFFY'), ('completions', 'C'), ('grad_rate_200', 'GR200'), ('grad_rate', 'GR'), ('om_award', 'OM'), ('retention', 'EFD'), ('admissions', 'ADM'),
                   ('tuition', 'IC'), ('pell_share', 'SFA'), ('staff', 'STAFF')):
        if t.startswith(pre):
            return f
    return '?'
SRCINFO = {  # family -> (first source year, last source year, convention, source file pattern, why the series does not start earlier / end later)
    'EF': (2010, 2023, 'fall year of the academic year (EF2023A = fall 2023 -> 2023, period 2023-24)', 'EF<year>A', 'EF2024A is not published (HTTP 404); 2009 file predates the current race categories'),
    'EFFY': (2010, 2023, 'start year of the academic year (EFFY2024 = AY 2023-24 -> 2023, period 2023-24)', 'EFFY<year+1>', 'EFFY2025 is not published (HTTP 404); AY 2009-10 (EFFY2010) predates the series start requested (year 2009)'),
    'C': (2010, 2023, 'start year of the academic year (C2024_A = awards July 2023-June 2024 -> 2023)', 'C<year+1>_A', 'C2025_A is not published (HTTP 404)'),
    'GR': (2010, 2022, 'start year of the academic year of the 150% status date (GR2023 = status at Aug 31 2023 -> 2022, period 2022-23); cohort_year carried (bachelor-seeking cohort = file year minus 6)', 'GR<year+1>', 'GR2024 is not published (HTTP 404)'),
    'GR200': (2010, 2022, 'same as GR (GR200_23 -> 2022)', 'GR200_<yy of year+1>', 'GR200_24 is not published (HTTP 404)'),
    'OM': (2014, 2022, 'start year of the academic year of the status date (OM2023 -> 2022); cohort_year = entry cohort (file year minus 8)', 'OM<year+1>', 'Outcome Measures began with the 2015-16 collection (OM2015): no earlier file exists (HTTP 404 for OM2014); OM2015 and OM2016 (years 2014-2015) use an earlier layout with only the all-students 6- and 8-year rates (no 4-year window, no Pell split), so the Pell, non-Pell and 4-year series start in 2016; OM2024 is not published'),
    'EFD': (2010, 2023, 'fall year of the status date (EF2023D -> 2023); cohort_year = year minus 1', 'EF<year>D', 'EF2024D is not published (HTTP 404)'),
    'ADM': (2014, 2023, 'fall year (ADM2023 -> 2023)', 'ADM<year>', 'ADM2013 and earlier are not published as complete data files (HTTP 404; the admissions component started in the 2014 collection)'),
    'IC': (2010, 2023, 'fall year of the academic year (IC2023_AY -> 2023, period 2023-24)', 'IC<year>_AY', 'IC2024_AY is not published (HTTP 404)'),
    'SFA': (2010, 2022, 'start year of the academic year (SFA2223 -> 2022)', 'SFA<yy><yy+1>', 'SFA2324 is not published (HTTP 404)'),
    'STAFF': (2012, 2023, 'fall year of the snapshot (S2023_OC -> 2023)', 'S<year>_OC', 'the Occupational Category file starts in fall 2012 (S2011_OC is HTTP 404); 2010-2011 staff files (S2010_F, S2011_F) use a different universe (full-time faculty by rank) and are not staged'),
    'SC': (2010, 2025, 'start year of the MERGED vintage (MERGED2022_23 -> 2022, period 2022-23), same as the existing nea_edu_scorecard_* files', 'MERGED<yyyy>_<yy>_PP', 'earnings and some measures are NA in several vintages of the bulk archive'),
}

def expected_range(mid):
    f = fam(mid); a, b, *_ = SRCINFO[f]
    if mid.endswith('_pooled3yr'):
        a += 2
    return a, b

DEN_NOTE = {
    'fall_enrollment': 'denominator = all students of the same level (undergraduate / graduate / full-time / part-time / first-time) including nonresident alien and race-unknown',
    'enrollment_12month': 'denominator = unduplicated 12-month headcount of the same level, all races',
    'completions': 'denominator = all awards of the same award group (first major only), all recipient races',
    'grad_rate_150_all': 'denominator = adjusted cohort of first-time full-time degree/certificate-seeking undergraduates (GRTYPE 2) of the same race',
    'grad_rate_150_bachelors': "denominator = adjusted cohort of first-time full-time bachelor's-seeking students (GRTYPE 8) of the same race",
    'grad_rate_100_bachelors': "denominator = adjusted cohort of first-time full-time bachelor's-seeking students (GRTYPE 8) of the same race",
    'grad_rate_transfer_out': 'denominator = adjusted cohort of first-time full-time degree/certificate-seeking undergraduates (GRTYPE 2) of the same race',
    'grad_rate_200': 'denominator = adjusted cohort at 200% of normal time (BAAC200 / L4AC200)',
    'om_award_rate': 'denominator = adjusted Outcome Measures cohort (OMACHRT) of the stated entry group',
    'retention': 'denominator = adjusted fall cohort (RRFTCTA / RRPTCTA)',
    'admissions': 'denominator = applicants (admit rate) or admitted students (yield)',
    'pell_share': 'denominator = full-time first-time degree/certificate-seeking undergraduates (SCUGFFN)',
    'staff': 'denominator = all staff or instructional staff of the stated category, all races',
    'repayment': 'denominator = borrowers in the repayment cohort (count published by the Scorecard)',
    'default': 'denominator = borrowers whose loans entered repayment in the cohort year (CDR3_DENOM)',
}
def den_note(mid):
    b = mid.replace('nea_edu_ipeds_', '').replace('nea_edu_scorecard_', '').replace('_rural_pool', '').replace('_pooled3yr', '')
    for k in sorted(DEN_NOTE, key=len, reverse=True):
        if b.startswith(k) or k in b:
            return DEN_NOTE[k]
    return 'none (count, price or median)'

IPEDS_RACE = ('IPEDS race and ethnicity categories (2010 onward): White, Black or African American, Asian, American Indian or Alaska Native, Native Hawaiian or Other Pacific Islander and Two or more races are NON-Hispanic and mutually exclusive; Hispanic or Latino is any race. '
              'white = White non-Hispanic. Nonresident alien and race-unknown are separate IPEDS categories (not canonical race groups): carried only as the two all-race counts nea_edu_ipeds_fall_enrollment_nonresident_alien_students and ..._race_unknown_students and inside the denominators. Groups are never summed across overlapping definitions.')
meta = {}
for mid, m in MEAS.items():
    f = fam(mid); a, b = expected_range(mid)
    races = sorted({k[2] for k in cells if k[0] == mid})
    levels = sorted({k[1] for k in cells if k[0] == mid})
    yrs = sorted({y for k, c in cells.items() if k[0] == mid for y in c['years']})
    miss = [y for y in range(max(2010, yrs[0]) if yrs else a, (yrs[-1] if yrs else b) + 1) if yrs and y not in yrs]
    pooled = bool(m.get('pooled'))
    has_race = races != ['all']
    # standard.mjs KINDS: share | rate | count | amount | index | score | ratio | duration
    kind = 'count' if m['unit'] == 'count' else 'amount' if m['unit'] == 'usd' else ('share' if ('share' in mid or mid.endswith('_pct') and any(t in mid for t in ('pell_share', 'loan_share', 'generation_share'))) else 'rate')
    unit = m['unit']
    is_ip = mid.startswith('nea_edu_ipeds')
    srcname = 'NCES IPEDS complete data files (https://nces.ed.gov/ipeds/datacenter/DataFiles.aspx)' if is_ip else 'US Dept of Education College Scorecard bulk data (https://collegescorecard.ed.gov/data/, College_Scorecard_Raw_Data_11022026.zip, MERGED institution files)'
    rel = ('Exact administrative counts from a complete census of institutions (IPEDS): no sampling error, no margin of error. ' if (is_ip and unit == 'count') else
           'Computed from published counts: numerator and denominator are carried on every row; a value with a denominator under 100 is suppressed (null, suppression_reason low_n); no margin of error because the inputs are complete counts, not a sample. Geography values are pooled from counts (sum of numerators over sum of denominators), never an average of percentages. ' if unit == 'percent_0_100' else
           'Published price or median; institution level only; no margin of error published. ')
    if is_ip:
        rel += 'IPEDS imputation flags: institution rows carry the X-flag of the source cell verbatim in quality_flag; geography rows add includes_imputed_inputs when any contributing cell was imputed (J, K, L, N, P). Figures describe students, staff, awards or cohorts of institutions LOCATED in the unit, not residents of the unit.'
    else:
        rel += 'Source privacy-suppressed cells (PrivacySuppressed) are null with the source flag in quality_flag; NA cells have no row (not published). Medians carry the cohort count as denominator when the source publishes it.'
    meta[mid] = dict(label=m['label'], domain='education', unit=unit, kind=kind, decimals=m['decimals'], direction=m['direction'], comparableAcrossRaces=bool(m.get('cmp')) and has_race and unit == 'percent_0_100',
                     definition=m['definition'], source=srcname, vintage=m['vintage'].replace('<file year>', 'yyyy').replace('<year>', 'yyyy').replace('<yy>', 'yy').replace('<yyyy>', 'yyyy'),
                     race_basis=IPEDS_RACE if (is_ip and has_race) else ('Not published by race at the source: race_group is all.' if not has_race else 'See race_basis of the equivalent IPEDS series'),
                     reliability_note=rel, pooled=pooled or mid.endswith('_rural_pool'), sub_topic='education_highered', per_denominator=den_note(mid),
                     year_convention=SRCINFO[f][2], first_year=yrs[0] if yrs else None, last_year=yrs[-1] if yrs else None, source_first_year=a, source_last_year=b, years_missing=miss, race_groups=races, geography_levels=levels,
                     period_kind=m.get('period_kind'))
    if pooled or mid.endswith('_pooled3yr'):
        meta[mid]['pool_definition'] = 'Rolling window of the three most recent collections ending in the year shown: numerators and denominators of the same institutions are summed over the window, then divided (percentages are never averaged). Windows overlap between consecutive years.'
    if mid.endswith('_rural_pool'):
        meta[mid]['pool_definition'] = m.get('pool_definition')
    if not is_ip:
        meta[mid]['extends'] = 'new measure; existing nea_edu_scorecard_* ids (completion rate by race, average net price, median debt of completers, median earnings 6 and 10 years) are not duplicated. Completion by race in the Scorecard is the same NCES graduation-rate data as nea_edu_ipeds_grad_rate_150_all (verified 1784 of 1784 cells, Scorecard vintage y = IPEDS year y-1) and is therefore not restaged.'
json.dump(meta, open(os.path.join(MAN, 'education_highered_indicator_metadata.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)

# ---- manifest ----
scripts = 'scripts/data-pull/education/highered/'
man = dict(domain='education_highered', pulled_at=NOW, owner='topic-education / highered family agent',
           note='Staged only; integration (registry, shards, lint) is done by stat-datawriter. Entity files under public/data/education_entities are lookups (not shards, not registered). Year conventions per series in education_highered_indicator_metadata.json.',
           file={})
for name, fi in sorted(fileinfo.items()):
    if fi['entity']:
        key = 'education_entities/' + name
        src = 'IPEDS institution directory (HD) NE rows' if 'directory' in name else ('NCES IPEDS complete data files' if 'ipeds' in name else 'College Scorecard bulk MERGED institution files')
        man['file'][key] = dict(rows=fi['rows'], indicator_ids=fi['ids'], suppressed_rows=fi['suppressed'], bytes=fi['bytes'], source=src, script=scripts + ('ipeds_ne.py' if 'ipeds' in name else 'scorecard_ne.py'))
    else:
        man['file'][name] = dict(rows=fi['rows'], indicator_ids=fi['ids'], suppressed_rows=fi['suppressed'], bytes=fi['bytes'], source='NCES IPEDS complete data files' if '_ipeds_' in name else 'College Scorecard bulk MERGED files',
                                 script=scripts + ('rural_pools.py' if 'rural_pool' in name else 'ipeds_ne.py' if '_ipeds_' in name else 'scorecard_ne.py'))
man['timings'] = ip['timings'] + [dict(t, stage='scorecard: ' + t['stage']) for t in sc['timings'] if not t['stage'].startswith('read+normalize')]
man['total_mb'] = round(sum(fi['bytes'] for fi in fileinfo.values()) / 1e6, 1)
json.dump(man, open(os.path.join(MAN, 'education_highered.json'), 'w', encoding='utf-8'), indent=1)

# ---- ledger ----
ep = {'EF': 'EF<year>A.zip', 'EFFY': 'EFFY<year>.zip', 'C': 'C<year>_A.zip', 'GR': 'GR<year>.zip', 'GR200': 'GR200_<yy>.zip', 'OM': 'OM<year>.zip', 'EFD': 'EF<year>D.zip', 'ADM': 'ADM<year>.zip', 'IC': 'IC<year>_AY.zip', 'SFA': 'SFA<yy><yy>.zip', 'STAFF': 'S<year>_OC.zip', 'SC': 'MERGED<yyyy>_<yy>_PP.csv in College_Scorecard_Raw_Data_11022026.zip'}
led = []
for (mid, lv, race), c in sorted(cells.items()):
    f = fam(mid); a, b = expected_range(mid); ys = sorted(c['years'])
    miss = [y for y in range(a, b + 1) if y not in c['years']] if f != 'SC' else [y for y in range(ys[0], ys[-1] + 1) if y not in c['years']]
    status = 'loaded' if not c['nsup'] else ('suppressed' if c['nsup'] == c['n'] else 'partially loaded')
    base = ('https://nces.ed.gov/ipeds/datacenter/data/' if f != 'SC' else 'https://ed-public-download.scorecard.network/downloads/') + ep[f]
    note = SRCINFO[f][4] + ('; ' if SRCINFO[f][4] else '') + ('institution-level rows (entity file), not a geography shard' if lv == 'institution' else 'institutions located in the unit, not residents')
    led.append([meta[mid]['label'], mid, lv, race, ys[0], ys[-1], ' '.join(map(str, miss)) or '', status, c['n'], c['nsup'], meta[mid]['source'].split(' (')[0], base, note])
# rows for what is NOT loaded
nl = [
    ('Fall enrollment 2024 (EF2024A)', '', 'all', 'all', 2024, 2024, '2024', 'not publicly published', 0, 0, 'NCES IPEDS', 'https://nces.ed.gov/ipeds/datacenter/data/EF2024A.zip', 'HTTP 404 (not yet released as of 2026-12-24)'),
    ('Completions by CIP field of study (6-digit and 2-digit) by race', '', 'institution', 'all', 2010, 2023, '', 'not yet pulled', 0, 0, 'NCES IPEDS', 'https://nces.ed.gov/ipeds/datacenter/data/C<year>_A.zip', 'published by the source (CIPCODE x AWLEVEL x race); the row shape has no field-of-study dimension and one id per field would add ~150 ids; only the all-fields total (CIPCODE 99) is staged. Recommend a dedicated field-of-study entity design'),
    ('Graduation rate by sex, Pell status and transfer-out detail (GR sections)', '', 'institution', 'all', 2010, 2022, '', 'not yet pulled', 0, 0, 'NCES IPEDS', 'https://nces.ed.gov/ipeds/datacenter/data/GR<year>.zip', 'GR files also carry completion by sex and the 100%/110%/125%/150% timelines; only the 150% total and bachelor 4/6-year completion are staged'),
    ('Fall enrollment by sex, age, residence of first-time students, distance education (EF B, C, DE)', '', 'institution', 'all', 2010, 2023, '', 'not yet pulled', 0, 0, 'NCES IPEDS', 'https://nces.ed.gov/ipeds/datacenter/data/EF<year>B.zip, EF<year>C.zip', 'age and residence tables are published but carry no race; not staged in this pass'),
    ('Finance (F1A, F2, F3): revenues, expenses, endowment', '', 'institution', 'all', 2010, 2022, '', 'not yet pulled', 0, 0, 'NCES IPEDS', 'https://nces.ed.gov/ipeds/datacenter/data/F<yy><yy>_F1A.zip', 'files cached in the shared cache; no race detail exists; three different form layouts (public GASB, private FASB, for-profit) were not harmonised in this pass'),
    ('Staff by race before fall 2012 (S_F full-time faculty by rank, 2010-2011)', '', 'institution', 'all', 2010, 2011, '2010 2011', 'partially loaded', 0, 0, 'NCES IPEDS', 'https://nces.ed.gov/ipeds/datacenter/data/S2010_F.zip', 'published (HTTP 200) but a different universe (full-time faculty by rank) than the Occupational Category series; not mixed into the S_OC series; not staged'),
    ('Outcome Measures by race', '', 'all', 'all', 2014, 2022, '', 'not publicly published', 0, 0, 'NCES IPEDS', 'OM<year>.zip', 'IPEDS Outcome Measures are published by entry type and Pell status only, not by race'),
    ('Graduation rate 200% by race', '', 'all', 'all', 2010, 2022, '', 'not publicly published', 0, 0, 'NCES IPEDS', 'GR200_<yy>.zip', 'the 200% file has no race breakdown'),
    ('Retention, admissions, tuition, net price by race', '', 'all', 'all', 2010, 2023, '', 'not publicly published', 0, 0, 'NCES IPEDS / College Scorecard', 'EF<year>D.zip, ADM<year>.zip, IC<year>_AY.zip', 'no race breakdown at the source'),
    ('Scorecard earnings, debt, repayment by race', '', 'all', 'all', 2010, 2025, '', 'not publicly published', 0, 0, 'College Scorecard', 'MERGED<yyyy>_<yy>_PP.csv', 'the Scorecard publishes race only for completion and enrollment composition; earnings, debt and repayment only by income, dependency, gender, Pell and first-generation'),
    ('Scorecard field-of-study earnings and debt (program level)', '', 'institution', 'all', 2010, 2025, '', 'not yet pulled', 0, 0, 'College Scorecard', 'Most-Recent-Cohorts-Field-of-Study_10152026.zip (33.9 MB cached) and FieldOfStudyData<yy>_<yy>_PP.csv', 'cached; program (CIP x credential) rows have no field dimension in the row shape; not staged. No race detail in the source'),
    ('Scorecard repayment rates after vintage 2016_17', '', 'institution', 'all', 2017, 2025, '2017 2018 2019 2020 2021 2022 2023 2024 2025', 'not publicly published', 0, 0, 'College Scorecard', 'MERGED<yyyy>_<yy>_PP.csv', 'RPY_3YR_RT is NA from vintage 2017_18 onward in the bulk archive'),
    ('Scorecard earnings in vintages with all-NA earnings', '', 'institution', 'all', 2010, 2025, '2010 2015 2016 2017 2018 2019 2021 2023 2024 2025', 'not publicly published', 0, 0, 'College Scorecard', 'MERGED<yyyy>_<yy>_PP.csv', 'MD_EARN_WNE_P6/P8/P10 are all NA in these vintages of the bulk archive (earnings cohorts are refreshed in some releases only)'),
    ('Nebraska state sources: CCPE, University of Nebraska, NSCS, community colleges (race-specific enrollment, completion, transfer, remediation)', '', 'institution', 'all', 2010, 2025, '', 'not publicly published', 0, 0, 'Nebraska Coordinating Commission for Postsecondary Education and system offices', 'see report section on state sources', 'see the report: open dashboards are interactive (no file download link found at the pages tested); no bulk file was fetched; NCES IPEDS already carries the same institutions'),
]
led += [list(x) for x in nl]
hdr = ['measure', 'indicator_id', 'geography_level', 'race_group', 'first_year', 'last_year', 'years_missing', 'status', 'n_cells', 'n_suppressed', 'source', 'endpoint_or_file', 'note']
lp = os.path.join(FIX, 'coverage-ledger-education-highered.csv')
with open(lp + '.tmp', 'w', encoding='utf-8', newline='') as fh:
    w = csv.writer(fh); w.writerow(hdr); w.writerows(led)
os.replace(lp + '.tmp', lp)
print('metadata ids', len(meta), 'ledger rows', len(led), 'files', len(fileinfo), 'total MB', man['total_mb'])
