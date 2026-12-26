"""EDFacts chronic absenteeism (ED Data Express open zip files, SY2020-21 .. SY2022-23; FS195 / DG814 student counts and DG814PCT percent) -> staged files.
Reads the Nebraska ndjson extracted by extract_ede.py. Year = fall year of the school year (2020-21 -> 2020), as in the CCD files.
Counts are privacy-protected by the Department (perturbation: +/-1 for cells <=4, swapping for cells <=3): they are NOT exact counts for small cells.
Run: python -I build_ede_chronic.py"""
import importlib.util, sys, os, json, collections, time
HERE = os.path.dirname(os.path.abspath(__file__))
def _imp(n, f):
    s = importlib.util.spec_from_file_location(n, os.path.join(HERE, f)); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
E = _imp('edcommon', 'edcommon.py')
ND = os.path.join(E.SCRATCH, 'ede_ne')
T0 = time.time()
YEARS = {2020: ('SY2021', '110324', '110324', '110324', '110324'), 2021: ('SY2122', '110424', '110324', '110124', '110124'), 2022: ('SY2223', '090324', '090324', '091924', '082724')}
FILES = {2020: {'sea': 'SY2021_FS195_DG814_SEA_110324', 'lea': 'SY2021_FS195_DG814_LEA_110324', 'sch': 'SY2021_FS195_DG814_SCH_110324', 'pct_sea': 'SY2021_DG814PCT_SEA_110324', 'pct_lea': 'SY2021_DG814PCT_LEA_110324'},
         2021: {'sea': 'SY2122_FS195_DG814_SEA_110424', 'lea': 'SY2122_FS195_DG814_LEA_110324', 'sch': 'SY2122_FS195_DG814_SCH_110124', 'pct_sea': 'SY2122_DG814PCT_SEA_110124', 'pct_lea': 'SY2122_DG814PCT_LEA_110124'},
         2022: {'sea': 'SY2223_FS195_DG814_SEA_090324', 'lea': 'SY2223_FS195_DG814_LEA_090324', 'sch': 'SY2223_FS195_DG814_SCH_091924', 'pct_sea': 'SY2223_DG814PCT_SEA_082724', 'pct_lea': 'SY2223_DG814PCT_LEA_082724'}}
RACE = {'AM7': 'aian', 'AS7': 'asian', 'PI7': 'nhpi', 'BL7': 'black', 'HI7': 'hispanic', 'MU7': 'multiracial', 'WH7': 'white', 'ALLSEA': 'all', 'ALLLEA': 'all', 'ALLSCH': 'all'}
SGM = {'WDIS': 'disability', 'DISAB504STAT': 'section_504', 'ECODIS': 'econ_disadvantaged', 'LEP': 'english_learner', 'HOM': 'homeless'}
SG_LABEL = {'disability': 'students with disabilities (IDEA)', 'section_504': 'students with Section 504 plans', 'econ_disadvantaged': 'economically disadvantaged students', 'english_learner': 'English learners', 'homeless': 'students experiencing homelessness'}
SRC = 'U.S. Dept. of Education EDFacts FS195 chronic absenteeism files, ED Data Express'
Q = 'privacy_protected_counts(perturbed_cells_le4)'
def period(y): return f'{y}-{str(y + 1)[2:]}'
def rd(name):
    with open(os.path.join(ND, name + '.ne.ndjson'), encoding='utf-8') as f:
        return [json.loads(l) for l in f]
def fnum(s):
    try: return float(s)
    except Exception: return None
def cid(sg=None): return 'nea_edu_edfacts_chronic_absent_count' + (f'_sg_{sg}' if sg else '')
def clabel(sg=None): return 'Students chronically absent, ' + (SG_LABEL[sg] if sg else 'by race and ethnicity') + ' (EDFacts, schools located here)'
PCT_ID = 'nea_edu_edfacts_chronic_absent_pct'; PCT_LABEL = 'Share of all students chronically absent, as published (EDFacts, ED Data Express)'
DER_ID = 'nea_edu_edfacts_chronic_absent_pct_by_race_derived'; DER_LABEL = 'Share of students chronically absent, by race and ethnicity (EDFacts count over CCD enrollment, derived)'
def base(iid, label, lvl, gid, gname, race, y, extra=None):
    r = {'indicator_id': iid, 'indicator': label, 'domain': 'education', 'geography_id': gid, 'geography_level': lvl}
    if gname: r['geography_name'] = gname
    if extra: r.update({k: v for k, v in extra.items() if v is not None})
    r.update({'race_group': race, 'raceth_label': E.RACE_LABEL.get(race, race), 'year': y, 'period': period(y)}); return r
def cnt_row(sg, lvl, gid, gname, race, y, v, extra=None):
    r = base(cid(sg), clabel(sg), lvl, gid, gname, race, y, extra)
    r.update({'value': int(round(v)), 'unit': 'count', 'suppressed': False, 'quality_flag': Q, 'source': SRC, 'vintage': f'SY{period(y)}'}); return r

STAGE = collections.defaultdict(list); ENT = collections.defaultdict(list); ST = collections.Counter()
for y in (2022, 2021, 2020):
    F = FILES[y]; dyr = min(y, 2024)
    directory = {r['ncessch']: r for r in E.ccd_directory(dyr)}
    enr = collections.defaultdict(dict)   # ncessch -> race -> enrollment (CCD, same fall year)
    for r in (E.ccd_enrollment(y) or []):
        rc = E.RACE.get(r['race']); 
        if rc and r.get('enrollment') is not None and r['enrollment'] >= 0: enr[r['ncessch']][rc] = r['enrollment']
    # ---- state (published SEA) : race (total sex) and special populations
    sea = rd(F['sea'])
    for x in sea:
        if x['CHARACTERISTICS'] != '': continue
        v = fnum(x['NUMERIC_VALUE'])
        if v is None: ST['sea_nonnumeric'] += 1; continue
        if x['SUBGROUP'] in RACE: STAGE['state'].append(cnt_row(None, 'state', '31', 'Nebraska', RACE[x['SUBGROUP']], y, v))
        elif x['SUBGROUP'] in SGM: STAGE['state'].append(cnt_row(SGM[x['SUBGROUP']], 'state', '31', 'Nebraska', 'all', y, v))
    # ---- school level: geography pooling (county/place/zcta; also state pooled for verification only) + entity rows
    sch = rd(F['sch']); pool = collections.defaultdict(float); names = {}; extras = {}; schools_with_data = set(); sch_cnt = collections.defaultdict(dict)
    # school file: only ALLSCH carries a total-sex row; every other subgroup is published by sex (F, M): total = F + M (non-binary students, if any, are only in ALLSCH)
    cell = collections.defaultdict(dict); schname = {}
    for x in sch:
        v = fnum(x['NUMERIC_VALUE'])
        if v is None: continue
        cell[(x['NCES_SCH'], x['SUBGROUP'])][x['CHARACTERISTICS']] = v; schname[x['NCES_SCH']] = x.get('SCHOOL_NAME')
    for (n, sgk), cv in cell.items():
        if '' in cv: v = cv['']; ST['school_total_from_blank_row'] += 1
        else: v = cv.get('F', 0.0) + cv.get('M', 0.0); ST['school_total_from_F_plus_M'] += 1
        if sgk in RACE: grp = ('race', RACE[sgk])
        elif sgk in SGM: grp = ('sg', SGM[sgk])
        else: continue
        rec = directory.get(n)
        if rec is None: ST['school_not_in_directory'] += 1; continue
        geo = E.school_geo(rec, dyr); schools_with_data.add(n)
        sch_cnt[n][grp] = v
        for (lv, g_id, gn, ex) in E.geo_targets(geo):
            if lv == 'state':
                pool[('state_check', '31', grp, y)] += v; continue
            pool[(lv, g_id, grp, y)] += v; names[(lv, g_id)] = gn; extras[(lv, g_id)] = ex
        ex = {'leaid': rec['leaid'], 'district': rec.get('lea_name'), 'county_fips': geo['county'], 'city': geo['city'], 'zip': geo['zip'], 'locale': geo['locale']}
        ENT['school'].append(cnt_row(None if grp[0] == 'race' else grp[1], 'school', n, schname.get(n), grp[1] if grp[0] == 'race' else 'all', y, v, ex))
    for (lv, g_id, grp, yy), v in pool.items():
        if lv == 'state_check': ST[f'state_pooled_{grp[0]}_{grp[1]}_{y}'] = int(v); continue
        STAGE[lv].append(cnt_row(None if grp[0] == 'race' else grp[1], lv, g_id, names[(lv, g_id)], grp[1] if grp[0] == 'race' else 'all', y, v, extras[(lv, g_id)]))
    # ---- derived percent by race (count / CCD enrollment), pooled over schools located in the unit; denominators from ALL schools with CCD enrollment for that race
    dpool = collections.defaultdict(lambda: [0.0, 0.0, 0, 0]); dn = {}; dex = {}
    for n, byrace in enr.items():
        rec = directory.get(n)
        if rec is None: continue
        geo = E.school_geo(rec, dyr)
        for race, e in byrace.items():
            c = sch_cnt.get(n, {}).get(('race', race), 0.0)
            for (lv, g_id, gn, ex) in E.geo_targets(geo):
                P = dpool[(lv, g_id, race)]; P[0] += c; P[1] += e; P[2] += 1; dn[(lv, g_id)] = gn; dex[(lv, g_id)] = ex
                if c > e: P[3] += 1
    for (lv, g_id, race), (c, e, k, over) in dpool.items():
        r = base(DER_ID, DER_LABEL, lv, g_id, dn[(lv, g_id)], race, y, dex[(lv, g_id)])
        r.update({'unit': 'percent_0_100', 'numerator': int(round(c)), 'denominator': int(e), 'source': SRC + ' / NCES CCD enrollment (Urban Institute Education Data Portal)', 'vintage': f'SY{period(y)}',
                  'quality_flag': 'derived; numerator privacy-perturbed; denominator is CCD fall membership (different reference date)' + (f'; {over} schools with count>enrollment' if over else '')})
        if e < 100: r.update({'value': None, 'suppressed': True, 'suppression_reason': 'low_n'}); ST['derived_low_n'] += 1
        else:
            val = 100.0 * c / e
            if val > 100: r.update({'value': None, 'suppressed': True, 'suppression_reason': 'derived_over_100'}); ST['derived_over_100'] += 1
            else: r.update({'value': round(val, 4), 'suppressed': False}); ST['derived_ok'] += 1
        if e < 10 and lv != 'state': ST['derived_not_written_lt10'] += 1; continue
        STAGE[lv].append(r)
    # ---- published percent (all students): state and LEA
    for x in rd(F['pct_sea']):
        r = base(PCT_ID, PCT_LABEL, 'state', '31', 'Nebraska', 'all', y)
        r.update({'value': fnum(x['NUMERIC_VALUE']), 'unit': 'percent_0_100', 'numerator': int(fnum(x['NUMERATOR'])), 'denominator': int(fnum(x['DENOMINATOR'])), 'suppressed': False, 'source': SRC, 'vintage': f'SY{period(y)}', 'quality_flag': Q + '; numerator may differ from DG814 count file'})
        STAGE['state'].append(r)
    for x in rd(F['pct_lea']):
        r = base(PCT_ID, PCT_LABEL, 'school_district', x['LEAID'], x['LEA_NAME'], 'all', y)
        v = fnum(x['NUMERIC_VALUE']); den = fnum(x['DENOMINATOR']); nu = fnum(x['NUMERATOR'])
        r.update({'unit': 'percent_0_100', 'numerator': int(nu) if nu is not None else None, 'denominator': int(den) if den is not None else None, 'source': SRC, 'vintage': f'SY{period(y)}', 'quality_flag': Q + '; text_value=' + str(x['TEXT_VALUE'])})
        if v is None: r.update({'value': None, 'suppressed': True, 'suppression_reason': 'source_text:' + str(x['TEXT_VALUE'])}); ST['pct_lea_suppressed'] += 1
        else: r.update({'value': v, 'suppressed': False})
        ENT['district_pct'].append(r)
    # ---- LEA counts (entity)
    for x in rd(F['lea']):
        if x['CHARACTERISTICS'] != '': continue
        v = fnum(x['NUMERIC_VALUE'])
        if v is None: continue
        if x['SUBGROUP'] in RACE: ENT['district'].append(cnt_row(None, 'school_district', x['LEAID'], x['LEA_NAME'], RACE[x['SUBGROUP']], y, v))
        elif x['SUBGROUP'] in SGM: ENT['district'].append(cnt_row(SGM[x['SUBGROUP']], 'school_district', x['LEAID'], x['LEA_NAME'], 'all', y, v))
    print('EDE', y, 'done', round(time.time() - T0), 's', flush=True)

res = []
for lv in ('state', 'county', 'place', 'zcta'):
    w = E.Writer(f'geo_indicators_education_assess_edfacts_chronic_{lv}_2020_2022', E.DATA); w.rows = STAGE[lv]; res += w.flush()
ENTDIR = os.path.join(E.DATA, 'education_entities')
w = E.Writer('assess_edfacts_chronic_district_2020_2022', ENTDIR); w.rows = ENT['district'] + ENT['district_pct']; res += [(f'education_entities/{a}', b, c) for a, b, c in w.flush()]
w = E.Writer('assess_edfacts_chronic_school_2020_2022', ENTDIR); w.rows = ENT['school']; res += [(f'education_entities/{a}', b, c) for a, b, c in w.flush()]
tot = 0
for n, r, b in res: print(f'{n}: {r} rows {b/1e6:.2f} MB'); tot += b
print(dict(ST)); print('total MB', round(tot / 1e6, 1), 'elapsed', round(time.time() - T0))
json.dump({'files': res, 'stats': ST}, open(os.path.join(E.SCRATCH, 'build_ede_chronic.json'), 'w'), indent=1)
