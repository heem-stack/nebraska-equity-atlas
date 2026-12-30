"""ED Civil Rights Data Collection (CRDC) school discipline & related measures by race -> Nebraska COUNTY + STATE rollups.
Source: https://civilrightsdata.ed.gov/data (public bulk zips, no key): 2017-18, 2020-21, 2021-22 school-level files, Nebraska rows only. County of each school: NCES EDGE public-school geocodes (CNTY).
Race (CRDC): HI hispanic any race; AM AIAN, AS Asian, HP NHPI, BL Black, WH White, TR two-or-more = non-Hispanic; 'all' = sum of the 7.  M+F+X summed (X = non-binary column, present from 2021-22; added 2026-12-29, wave3c E1).  'Without disability' + 'with disability (IDEA)' parts summed so each measure covers all students (504-only not added: it overlaps).
Cell: count = sum over schools with a valid (>=0) count AND valid enrollment for that race; pct = count / enrollment of the same schools x 100 (students of that race).  CRDC reserved negative codes (-9/-11/-12...) -> school excluded from that cell.  EXCEPTION (retention, corrected 2026-12-21): a school with any SCH_RET_<grade>_IND of Yes/No counts as 0 retained (CRDC codes 'offered the grade, retained nobody' as -9) and stays in the denominator.
Set CRDC_DRY_RUN_DIR=<folder> to rebuild into that folder only (no public/data or manifest write).
Suppression: enrollment denominator < 100 -> low_n (raw kept); counties with no CRDC school -> api_no_estimate.  Output: geo_indicators_education_crdc_discipline_county_2018_2022.json"""
import sys, zipfile, io, csv, re, collections, os, pathlib
sys.path.insert(0, os.path.dirname(__file__))
from _jcommon import *
csv.field_size_limit(10**8)
PULLED = now_iso(); BY = 'data-gap-justice'
CR = CACHE / 'crdc'
VINT = {2018: ('2017-18-crdc-data.zip', '2017-18-crdc-data-corrected-publication 2/2017-18 Public-Use Files/Data/SCH/CRDC/CSV/', 'edge_1718.zip', '2017-18'),
        2021: ('2020-21-crdc-data.zip', 'CRDC/School/', 'edge_2021.zip', '2020-21'), 2022: ('2021-22-crdc-data.zip', 'SCH/', 'edge_2122.zip', '2021-22')}
RACE = {'HI': 'hispanic', 'AM': 'aian', 'AS': 'asian', 'HP': 'nhpi', 'BL': 'black', 'WH': 'white', 'TR': 'multiracial'}
GR = ['KG'] + [f'G{n:02d}' for n in range(1, 13)]
# measure -> (file, [column prefixes before _{R}_{S}], label, direction)
M = {'iss': ('Suspensions', ['SCH_DISCWODIS_ISS', 'SCH_DISCWDIS_ISS_IDEA'], 'Students receiving in-school suspension'),
     'oos_single': ('Suspensions', ['SCH_DISCWODIS_SINGOOS', 'SCH_DISCWDIS_SINGOOS_IDEA'], 'Students with one out-of-school suspension'),
     'oos_multiple': ('Suspensions', ['SCH_DISCWODIS_MULTOOS', 'SCH_DISCWDIS_MULTOOS_IDEA'], 'Students with multiple out-of-school suspensions'),
     'expulsion_with_services': ('Expulsions', ['SCH_DISCWODIS_EXPWE', 'SCH_DISCWDIS_EXPWE_IDEA'], 'Students expelled with educational services'),
     'expulsion_without_services': ('Expulsions', ['SCH_DISCWODIS_EXPWOE', 'SCH_DISCWDIS_EXPWOE_IDEA'], 'Students expelled without educational services'),
     'law_enforcement_referral': ('Referrals and Arrests', ['SCH_DISCWODIS_REF', 'SCH_DISCWDIS_REF_IDEA'], 'Students referred to law enforcement'),
     'school_arrest': ('Referrals and Arrests', ['SCH_DISCWODIS_ARR', 'SCH_DISCWDIS_ARR_IDEA'], 'Students arrested for a school-related incident'),
     'corporal_punishment': ('Corporal Punishment', ['SCH_DISCWODIS_CORP', 'SCH_DISCWDIS_CORP_IDEA'], 'Students receiving corporal punishment'),
     'retention': ('Retention', [f'SCH_RET_{g}' for g in GR], 'Students retained in grade'),
     'harassment_race_reported': ('Harassment and Bullying', ['SCH_HBREPORTED_RAC'], 'Students reported harassed or bullied on the basis of race, color or national origin'),
     'gifted_talented': ('Gifted and Talented', ['SCH_GTENR'], 'Students enrolled in gifted and talented programs')}
DIR = {'gifted_talented': 'higher_is_better'}
edge = {}
for y, (_, _, ez, _) in VINT.items():
    pass
ne_sch = json.loads((CACHE / 'nces' / 'nces_ne_schools.json').read_text(encoding='utf8'))
EDGEKEY = {2018: '1718', 2021: '2021', 2022: '2122'}
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')
def read_ne(zf, path):
    with zf.open(path) as f:
        r = csv.reader(io.TextIOWrapper(f, encoding='latin-1'))
        h = next(r); ci = h.index('LEA_STATE'); ki = h.index('COMBOKEY'); out = {}
        for row in r:
            if len(row) > ci and row[ci] == 'NE': out[row[ki]] = dict(zip(h, row))
        return out
def val(d, col):
    v = d.get(col)
    if v is None or v == '': return None
    try: x = float(v)
    except Exception: return None
    return None if x < 0 else x
def school_race_value(d, prefixes, R, skip_neg=False):
    """Sum M+F over prefixes. A reserved negative code voids the school cell, EXCEPT for per-grade measures (retention) where a negative means the grade is not offered: those are skipped, and the cell is void only if no grade reports."""
    tot = 0.0; found = False
    for p in prefixes:
        for S in ('M', 'F', 'X'):
            col = f'{p}_{R}_{S}'
            if col not in d: continue
            x = val(d, col)
            if S == 'X' and x is None: continue   # 2021-22 and later: non-binary column; -9 = not applicable, ignored; a valid count is added (same rule as crdc_extend.py and crdc/crdc_core.py). 2017-18 and 2020-21 have no X column.
            if x is None:
                if skip_neg: continue
                return None
            found = True; tot += x
    return tot if found else None
RLAB = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'),
        'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial')}
rows = []; REG = {}; log = {}
for year, (zname, base, ez, period) in VINT.items():
    zf = zipfile.ZipFile(CR / zname)
    names = {os.path.basename(n): n for n in zf.namelist() if n.startswith(base) and n.endswith('.csv')}
    cmap = {s['NCESSCH']: s['CNTY'] for s in ne_sch[EDGEKEY[year]] if s.get('CNTY')}
    enr = read_ne(zf, base + 'Enrollment.csv'); files = {}
    log[year] = {'schools_in_enrollment': len(enr), 'schools_with_county': sum(1 for k in enr if k in cmap), 'measures': {}}
    for mk_, (fname, prefixes, lab) in M.items():
        if fname + '.csv' not in names: log[year]['measures'][mk_] = 'file_missing'; continue
        files.setdefault(fname, read_ne(zf, base + fname + '.csv'))
        data = files[fname]
        agg = collections.defaultdict(lambda: [0.0, 0.0, 0])           # (county|'31', race) -> [count, enrollment, schools]
        used = 0
        for sch, d in data.items():
            e = enr.get(sch)
            if not e: continue
            cty = cmap.get(sch)
            for R, slug in RACE.items():
                c = school_race_value(d, prefixes, R, skip_neg=(mk_ == 'retention'))
                # RETENTION RULE (corrected 2026-12-21, housing-edu finding, coordinator-approved): CRDC codes a school that offered a grade but retained nobody as SCH_RET_<grade>_IND='No' with every race cell -9 ("not applicable/skipped").
                # Dropping those schools kept only schools with >=1 retained student in the denominator (biased the rate up ~1.6-2x).  A school with any SCH_RET_<grade>_IND in (Yes, No) counts as ZERO retained and stays in the denominator;
                # schools with no IND at all (no grade applicable) stay excluded.  retention_count values are unchanged (zero adds nothing).
                if c is None and mk_ == 'retention' and any(str(d.get(f'{p}_IND', '')).strip() in ('Yes', 'No') for p in prefixes): c = 0.0
                n = school_race_value(e, ['SCH_ENR'], R)
                if c is None or n is None: continue
                for g in ([cty] if cty else []) + ['31']:
                    a = agg[(g, slug)]; a[0] += c; a[1] += n; a[2] += 1
                    al = agg[(g, 'all')]; al[0] += c; al[1] += n
            used += 1
        log[year]['measures'][mk_] = {'schools': len(data), 'with_enrollment': used}
        for g in list(county_names) + ['31']:
            for slug in list(RACE.values()) + ['all']:
                a = agg.get((g, slug)); code, rl = RLAB[slug]
                for sfx, unit in (('_count', 'count'), ('_pct', 'percent')):
                    iid = f'nea_edu_crdc_{mk_}{sfx}'
                    ttl = lab + (' - count' if unit == 'count' else ' as a share of enrolled students of the same race')
                    REG[iid] = {'label': ttl, 'domain': 'education', 'unit': unit, 'source': f'ED Civil Rights Data Collection {period} school-level files (NCES EDGE school geocodes for county)', 'pulled_at': PULLED, 'race_definitions': {}}
                    r = {'indicator_id': iid, 'indicator': ttl, 'domain': 'education', 'geo_type': 'state' if g == '31' else 'county', 'geography_level': 'state' if g == '31' else 'county', 'geography_id': g,
                         'geography_name': 'Nebraska' if g == '31' else county_names[g], 'race_group': slug, 'raceth_label': rl, 'year': year, 'unit': unit, 'source': f'CRDC {period}'}
                    if a is None or a[2] == 0 and slug != 'all':
                        r.update(value=None, suppressed=True, suppression_reason='api_no_estimate', quality_flag='no_crdc_school_with_valid_data')
                    else:
                        cnt, den = a[0], a[1]
                        if unit == 'count':
                            r.update(value=int(cnt), suppressed=False, denominator=int(den))
                        elif den < 100:
                            r.update(value=None, suppressed=True, suppression_reason='low_n' if den else 'zero_population', numerator=int(cnt), denominator=int(den))
                            if den: r['raw_value_suppressed'] = round(cnt / den * 100, 2)
                        else:
                            v = round(cnt / den * 100, 2); r.update(value=v, suppressed=False, numerator=int(cnt), denominator=int(den))
                            if v > 100: r.update(value=None, suppressed=True, suppression_reason='high_moe', raw_value_suppressed=v, quality_flag='share_gt_100_events_not_students')
                    rows.append({k: v for k, v in r.items() if v is not None or k in ('value', 'suppressed')})
c = collections.Counter((r['indicator_id'], r['geography_id'], r['race_group'], r['year']) for r in rows); assert not [k for k, v in c.items() if v > 1]
DRY = os.environ.get('CRDC_DRY_RUN_DIR')     # verification mode: write the rebuilt rows to this folder only; never touch public/data or manifests
if DRY:
    pathlib.Path(DRY).mkdir(parents=True, exist_ok=True)
    (pathlib.Path(DRY) / 'geo_indicators_education_crdc_discipline_county_2018_2022.json').write_text(json.dumps(rows), encoding='utf8')
    print('DRY RUN ->', DRY, len(rows), 'rows'); sys.exit(0)
write_json('geo_indicators_education_crdc_discipline_county_2018_2022.json', rows)
print(len(rows), 'rows', len(REG), 'ids'); print(json.dumps(log)[:1800])
mp = MANIFEST_DIR / 'justice.json'; m = json.loads(mp.read_text(encoding='utf8')); reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['crdc_discipline'] = {'source': 'ED Civil Rights Data Collection public-use files 2017-18, 2020-21, 2021-22 (school level, Nebraska rows)', 'url': 'https://civilrightsdata.ed.gov/data', 'county_map': 'NCES EDGE public school geocodes (CNTY)', 'pulled_at': PULLED,
    'files': ['geo_indicators_education_crdc_discipline_county_2018_2022.json'], 'script': '21_crdc_discipline.py', 'log': log,
    'known_limits': ['County = county of the SCHOOL (not student residence). Rollups of school-reported counts; reserved negative codes exclude that school from the cell.', 'CRDC counts are students (a student suspended twice counts once in single/multiple split).', '2015-16 and earlier: not included (layout differs); 2019-20 not collected (COVID).',
                     'Race: Hispanic any race, other groups non-Hispanic; no Unknown/Other category exists in CRDC.', 'pct > 100 (events counted instead of students) is suppressed high_moe.']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
