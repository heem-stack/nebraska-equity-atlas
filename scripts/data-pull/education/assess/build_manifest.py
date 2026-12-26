"""Writes scripts/data-pull/manifests/education_assess.json and education_assess_indicator_metadata.json from the staged files (ids, labels, units, counts are read back from the files).
Run after the three builders: python -I build_manifest.py"""
import json, os, collections, importlib.util, datetime
HERE = os.path.dirname(os.path.abspath(__file__))
s = importlib.util.spec_from_file_location('edcommon', os.path.join(HERE, 'edcommon.py')); E = importlib.util.module_from_spec(s); s.loader.exec_module(E)
MAN = os.path.join(E.ROOT, 'scripts', 'data-pull', 'manifests')
geo_files = sorted(f for f in os.listdir(E.DATA) if f.startswith('geo_indicators_education_assess_'))
ent_files = sorted(f for f in os.listdir(os.path.join(E.DATA, 'education_entities')) if f.startswith('assess_'))
RB_EDF = ('EDFacts race/ethnicity (federal 7-category aggregation, school-reported): Hispanic/Latino of any race; White, Black, Asian, American Indian/Alaska Native and Two or more races are non-Hispanic. '
          'Nebraska files carry no separate Native Hawaiian/Pacific Islander category (Urban/EDFacts race code 6 is absent), so nhpi has no rows. Rows are mutually exclusive groups; never sum overlapping groups with the all-students row.')
RB_NDE = ('NDE reporting categories: Hispanic (any race) is its own category; American Indian or Alaska Native, Asian, Black or African American, Native Hawaiian or Other Pacific Islander, Two or more races and White are non-Hispanic (NDE follows the federal 7-category aggregation). Mutually exclusive.')
RB_NA = 'No race split at this level: the group is a special population or all students (race_group = all).'
SRC = {'A': 'U.S. Department of Education EDFacts state assessment files (mathematics and reading or language arts proficiency), republished by the Urban Institute Education Data Portal (https://educationdata.urban.org/api/v1/{schools|school-districts}/edfacts/assessments/)',
       'G': 'U.S. Department of Education EDFacts adjusted cohort graduation rate files (ACGR), republished by the Urban Institute Education Data Portal (https://educationdata.urban.org/api/v1/{schools|school-districts}/edfacts/grad-rates/)',
       'C': 'U.S. Department of Education ED Data Express chronic absenteeism files (EDFacts FS195 DG814 counts, DG814PCT percent), SY2020-21 to SY2022-23 (https://eddataexpress.ed.gov/resources/reports-and-files/chronic-absenteeism-data)',
       'N': 'Nebraska Department of Education, Data Reports: Student Absence Counts by District workbooks, school years 2014-15 to 2025-26 (https://www.education.ne.gov/dataservices/data-reports/)'}
YEAR_NOTE = 'year = fall year of the school year (2018 = 2018-19), the convention of the existing CCD staged files; period carries the school-year text.'
AGG_NOTE = 'Aggregated from schools LOCATED in the unit (county of the school, place from the school city, ZIP from the school location ZIP); describes students in those schools, not residents.'
RANGE_NOTE = ('The source publishes the share as a RANGE (whole-percent low and high; exact only when more than 300 students) and suppresses it (-3) for small groups. Pooled bounds = sum(n x bound) / sum(n) over the schools, '
              'where students in schools whose range is withheld count as 0 for the lower and 100 for the upper bound. Staged value = midpoint of the pooled bounds, flagged value_is_midpoint; range_low/range_high carry the bounds; '
              'numerator is unknown (null); denominator = students tested/in the cohort. Suppressed when the denominator is below 100 (low_n) or when the bounds are more than 20 points apart. Percentages are never averaged.')
meta = {}
def put(iid, label, unit, kind, dec, direction, comp, definition, source, vintage, race_basis, rel, per=None, extra=None):
    m = {'label': label, 'domain': 'education', 'unit': unit, 'kind': kind, 'decimals': dec, 'direction': direction, 'comparableAcrossRaces': comp, 'definition': definition, 'source': source, 'vintage': vintage,
         'race_basis': race_basis, 'reliability_note': rel, 'pooled': False, 'sub_topic': 'education_assess'}
    if per: m['per_denominator'] = per
    if extra: m.update(extra)
    meta[iid] = m
# --- labels/units read back from the staged rows
seen = {}
for fdir, files in ((E.DATA, geo_files), (os.path.join(E.DATA, 'education_entities'), ent_files)):
    for f in files:
        for r in json.load(open(os.path.join(fdir, f), encoding='utf-8')):
            seen.setdefault(r['indicator_id'], (r['indicator'], r['unit']))
for iid, (label, unit) in sorted(seen.items()):
    sg = iid.split('_sg_')[1] if '_sg_' in iid else None
    race_basis = RB_NA if sg else (RB_NDE if '_nde_' in iid else RB_EDF)
    if iid.startswith('nea_edu_edfacts_read_') or iid.startswith('nea_edu_edfacts_math_'):
        subj = 'reading or language arts' if '_read_' in iid else 'mathematics'
        if iid.endswith('_tested_count'):
            put(iid, label, 'count', 'count', 0, 'neutral', False, f'Number of students tested in {subj} with a proficiency level assigned (EDFacts num_valid), summed over the schools located in the unit. Administrative count. ' + AGG_NOTE, SRC['A'], '2009-10 to 2018-19 and 2020-21 (no 2019-20 collection)', race_basis, 'Exact administrative count (no margin of error); it is the denominator of the proficiency rows.')
        else:
            put(iid, label, 'percent_0_100', 'share', 1, 'higher_better', True, f'Share of tested students scoring proficient or above on the Nebraska state assessment in {subj}' + ', all tested grades combined (grades 3-8 and high school). Proficiency definitions are the state own (NeSA through 2016-17, NSCAS from 2017-18): not comparable with other states and not a continuous series across the change. ' + AGG_NOTE, SRC['A'], '2009-10 to 2018-19 and 2020-21 (no 2019-20 collection); ' + YEAR_NOTE, race_basis,
                RANGE_NOTE, per='tested students with a proficiency level (denominator field)')
    elif iid.startswith('nea_edu_edfacts_acgr_cohort'):
        put(iid, label, 'count', 'count', 0, 'neutral', False, 'Size of the four-year adjusted cohort (EDFacts cohort_num) summed over the high schools located in the unit. ' + AGG_NOTE, SRC['G'], '2010-11 to 2019-20', race_basis, 'Exact administrative count.')
    elif iid.startswith('nea_edu_edfacts_acgr_pct'):
        put(iid, label, 'percent_0_100', 'share', 1, 'higher_better', True, 'Four-year adjusted cohort graduation rate (regular diploma within four years of entering grade 9). ' + AGG_NOTE, SRC['G'], '2010-11 to 2019-20; ' + YEAR_NOTE, race_basis, RANGE_NOTE, per='students in the adjusted cohort (denominator field)')
    elif iid.startswith('nea_edu_edfacts_chronic_absent_count'):
        put(iid, label, 'count', 'count', 0, 'neutral', False, 'Unduplicated students absent 10 percent or more of school days (EDFacts FS195 / DG814), summed over schools located in the unit. State rows are the published SEA counts. ' + AGG_NOTE + ' School-level counts are privacy protected by the Department (perturbation: plus or minus one student for cells of 4 or fewer, random swapping for cells of 3 or fewer); school counts by race are published by sex and summed here (female + male).', SRC['C'], 'SY2020-21 to SY2022-23; ' + YEAR_NOTE, race_basis, 'Counts carry the Department disclosure-avoidance noise; sums of many schools are reliable, single small cells are not exact.')
    elif iid == 'nea_edu_edfacts_chronic_absent_pct':
        put(iid, label, 'percent_0_100', 'share', 1, 'lower_better', True, 'Percent of students chronically absent (DG814 numerator over fall membership denominator) as published by the Department for all students; state row and school district rows (entity file).', SRC['C'], 'SY2020-21 to SY2022-23; ' + YEAR_NOTE, RB_NA, 'Published numerator and denominator carried; numerator is privacy protected.', per='students in membership (denominator field)')
    elif iid == 'nea_edu_edfacts_chronic_absent_pct_by_race_derived':
        put(iid, label, 'percent_0_100', 'share', 1, 'lower_better', True, 'DERIVED by this project: chronically absent students of the group (EDFacts DG814 count, schools located in the unit) divided by the group enrollment in the same schools (NCES CCD school enrollment by race, fall membership, via the Urban Institute portal). The Department publishes percents only for all students; this by-race percent mixes two collections with different reference dates and can exceed 100 in small cells (then suppressed).', SRC['C'] + ' and NCES CCD enrollment', 'SY2020-21 to SY2022-23; ' + YEAR_NOTE, RB_EDF.replace('EDFacts race/ethnicity', 'CCD race/ethnicity'), 'Numerator is privacy-perturbed; denominator is exact CCD membership; suppressed when the denominator is below 100 or the ratio exceeds 100.', per='CCD enrollment of the group in the schools (denominator field)')
    elif iid.startswith('nea_edu_nde_'):
        thr = {'gt10': 'more than 10', 'gt15': 'more than 15', 'gt20': 'more than 20'}
        key = 'chronic' if 'chronic' in iid else ('gt10' if 'gt10' in iid else 'gt15' if 'gt15' in iid else 'gt20')
        d = ('Students NDE flags as chronically absent' if key == 'chronic' else f'Students with {thr[key]} total days of absence') + ' as a share of K-12 membership (ADVISER student attendance data). State rows by race and by special population are published in the workbook SUMMARY sheet; county, place and ZIP rows pool the SCHOOL TOTAL sheet over schools located in the unit (the workbook county sheet counts districts by headquarter county and is not used); district and school rows are in the entity files. NDE masks small cells (*): such cells are null with a reason, pooled cells with a masked component are suppressed and carry the possible range (range_low/range_high).'
        if key == 'chronic': d += ' The chronic-absence column exists from 2018-19; in 2021-22 the workbook column equals the more-than-15-days column at state level (source defect, see findings).'
        put(iid, label, 'percent_0_100', 'share', 1, 'lower_better', True, d + ' ' + AGG_NOTE, SRC['N'], 'school years 2014-15 to 2025-26 (chronic from 2018-19); ' + YEAR_NOTE, race_basis,
            'Administrative counts (membership and absence counts) carried as denominator and numerator; no margin of error. Suppressed when membership is below 100 or the numerator is masked by NDE (n < 10).', per='K-12 membership (denominator field)')
for iid, m in meta.items():
    if iid.endswith('_pooled3yr'):
        wins = 'collections 2009-10..2011-12, 2012-13..2014-15, 2015-16..2017-18, 2018-19 and 2020-21' if '_prof_' in iid else 'collections 2010-11..2012-13, 2013-14..2015-16, 2016-17..2018-19'
        m['pooled'] = True
        m['pool_definition'] = 'Non-overlapping windows of up to three EDFacts collections (' + wins + '); tested students (or cohort) and range bounds are pooled as sum(n x bound) / sum(n) per school-located unit, race groups only; year = last collection of the window, period spells the window. Counts pooled, never percentages.'
        m['definition'] = 'POOLED multi-year version of the single-year series (separate id, never replaces the fine value). ' + m['definition']
json.dump(meta, open(os.path.join(MAN, 'education_assess_indicator_metadata.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
def stats(path):
    rows = json.load(open(path, encoding='utf-8')); ids = {r['indicator_id'] for r in rows}
    return {'rows': len(rows), 'indicator_ids': len(ids), 'suppressed_rows': sum(1 for r in rows if r.get('suppressed')), 'size_mb': round(os.path.getsize(path) / 1e6, 2)}
man = {'domain': 'education', 'sub_topic': 'education_assess', 'owner': 'topic-education (assess)', 'pulled_at': datetime.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%SZ'),
       'note': 'Staged only; integration (registry, shards) is for stat-datawriter. Entity files (district/school lookups) are not geography shards.', 'file': {}, 'entity_files': {}}
SCR = {'edfacts_assessments': 'scripts/data-pull/education/assess/build_edfacts.py (raw: pull_edfacts.mjs)', 'edfacts_acgr': 'scripts/data-pull/education/assess/build_edfacts.py (raw: pull_edfacts.mjs)',
       'edfacts_chronic': 'scripts/data-pull/education/assess/build_ede_chronic.py (raw: extract_ede.py)', 'nde_absence': 'scripts/data-pull/education/assess/build_nde_absence.py'}
for f in geo_files:
    k = next(x for x in SCR if x in f); man['file'][f] = {**stats(os.path.join(E.DATA, f)), 'script': SCR[k]}
for f in ent_files:
    k = next(x for x in SCR if x in f); man['entity_files'][f'education_entities/{f}'] = {**stats(os.path.join(E.DATA, 'education_entities', f)), 'script': SCR[k]}
json.dump(man, open(os.path.join(MAN, 'education_assess.json'), 'w', encoding='utf-8'), indent=1)
print(len(meta), 'ids;', len(geo_files), 'geo files;', len(ent_files), 'entity files')
