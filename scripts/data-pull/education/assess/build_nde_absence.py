"""Nebraska Department of Education 'Student Absence Counts by District' workbooks (open xlsx on the NDE Data Reports page) -> staged files.
Per workbook (school years 2014-15 .. 2025-26; year = fall year of the school year, as in the CCD files): statewide counts by race, gender, poverty, special education and English learner
(SUMMARY sheet), district and school totals (DISTRICT TOTAL, SCHOOL TOTAL), statewide grade x race (DEMOGRAPHICS BY GRADE).
Measures: students with more than 10 / 15 / 20 days of total absences and students 'chronically absent' (NDE definition, available from 2018-19), as counts and % of membership.
Source suppression: '*' (NDE masks small cells). Run: python -I build_nde_absence.py"""
import importlib.util, sys, os, json, collections, time, re
import openpyxl
HERE = os.path.dirname(os.path.abspath(__file__))
def _imp(n, f):
    s = importlib.util.spec_from_file_location(n, os.path.join(HERE, f)); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
E = _imp('edcommon', 'edcommon.py')
import warnings; warnings.filterwarnings('ignore')
YEARS = list(range(2014, 2026))
SCHOOL_ENTITY_FROM = 2023     # 2023-24, 2024-25, 2025-26 at school level; 2014-15 .. 2022-23 school values are used for the place/ZIP/county pools and kept at district level only
SRC = 'Nebraska Department of Education, Data Reports: Student Absence Counts by District (ADVISER student attendance data)'
URL_NOTE = 'https://www.education.ne.gov/dataservices/data-reports/'
MEAS = {  # key -> (id, label fragment, workbook col idx within block)
    'gt10': ('nea_edu_nde_absent_gt10_days_pct', 'more than 10 days of absence', 1),
    'gt15': ('nea_edu_nde_absent_gt15_days_pct', 'more than 15 days of absence', 2),
    'gt20': ('nea_edu_nde_absent_gt20_days_pct', 'more than 20 days of absence', 3),
    'chronic': ('nea_edu_nde_chronic_absent_pct', 'chronically absent (NDE definition)', 4),
}
RACE = {'AMERICAN INDIAN OR ALASKA NATIVE': 'aian', 'ASIAN': 'asian', 'BLACK OR AFRICAN AMERICAN': 'black', 'HISPANIC': 'hispanic', 'NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER': 'nhpi', 'TWO OR MORE RACES': 'multiracial', 'WHITE': 'white', 'TOTAL': 'all'}
SG = {'POVERTY': 'poverty', 'SPECIAL EDUCATION': 'special_education', 'ENGLISH LEARNER': 'english_learner', 'LEP': 'english_learner', 'FEMALE': 'female', 'MALE': 'male'}
SG_LABEL = {'poverty': 'students in poverty', 'special_education': 'students in special education', 'english_learner': 'English learners', 'female': 'female students', 'male': 'male students'}
def mid(m, sg=None):
    iid, frag, _ = MEAS[m]; return iid + (f'_sg_{sg}' if sg else '')
def mlabel(m, sg=None):
    _, frag, _ = MEAS[m]; who = SG_LABEL[sg] if sg else 'students, by race and ethnicity'
    return f'Share of {who} with {frag} (NDE attendance data, schools located here)' if m != 'chronic' else f'Share of {who} {frag} (NDE attendance data, schools located here)'
def period(y): return f'{y}-{str(y + 1)[2:]}'
def num(v):
    if v is None: return None
    if isinstance(v, (int, float)): return v
    s = str(v).strip()
    if s == '*' or s == '': return '*'
    try: return float(s.replace(',', ''))
    except Exception: return '*'

def read_workbook(y):
    wb = openpyxl.load_workbook(os.path.join(E.NDE_CACHE, f'absence_{period(y)}.xlsx'), read_only=True, data_only=True)
    out = {'summary': {}, 'summary_pov_race': [], 'grade_race': [], 'district': [], 'school': [], 'county': []}
    # --- SUMMARY blocks
    rows = [list(r) for r in wb['SUMMARY'].iter_rows(values_only=True)]
    block = None; in_pov = False
    for r in rows:
        c0 = (str(r[0]).strip() if r[0] is not None else '')
        if c0.startswith('POVERTY = Y'): in_pov = True; continue      # the poverty-only race block repeats the 'RACE/ETHNICITY' header: it must not overwrite the all-student block
        if c0 in ('GRADE', 'RACE/ETHNICITY', 'GENDER', 'INDICATORS'): block = 'POVRACE' if (in_pov and c0 == 'RACE/ETHNICITY') else c0; continue
        if c0.startswith('MEMBERSHIP') or c0.startswith('STUDENTS') or not c0: 
            if c0.startswith('STUDENTS THAT ARE CHRONICALLY'): out['summary'][('state_total_chronic',)] = r[1:3]
            continue
        vals = [num(v) for v in r[1:10]]
        if block == 'RACE/ETHNICITY' and c0 in RACE: out['summary'][('race', RACE[c0])] = vals
        elif block == 'GENDER' and c0 in SG: out['summary'][('sg', SG[c0])] = vals
        elif block == 'INDICATORS' and c0 in SG: out['summary'][('sg', SG[c0])] = vals
        elif block == 'POVRACE' and c0 in RACE: out['summary_pov_race'].append((RACE[c0], vals))
        elif block == 'GRADE' and (c0 == 'TOTAL'): out['summary'][('grade_total',)] = vals
    # --- DEMOGRAPHICS BY GRADE (race section only)
    sec = None
    for r in wb['DEMOGRAPHICS BY GRADE'].iter_rows(values_only=True):
        c0 = (str(r[0]).strip() if r[0] is not None else '')
        if c0 in ('RACE-ETHNICITY', 'GENDER', 'POVERTY', 'SPECIAL EDUCATION', 'ENGLISH LEARNER'): sec = c0; continue
        if sec == 'RACE-ETHNICITY' and r[1] in RACE:
            out['grade_race'].append((c0, RACE[r[1]], [num(v) for v in r[2:9]]))
    # --- COUNTY / DISTRICT / SCHOOL
    for name, key in (('COUNTY TOTAL', 'county'), ('DISTRICT TOTAL', 'district'), ('SCHOOL TOTAL', 'school')):
        hdr = None
        for r in wb[name].iter_rows(values_only=True):
            if hdr is None:
                if r[0] in ('COUNTY CODE', 'DISTRICT CODE'): hdr = [str(c or '').replace('\n', ' ').strip().upper() for c in r]
                continue
            if r[0] is None and r[1] is None: continue
            d = dict(zip(hdr, r)); out[key].append(d)
    return out

def parse_row(d, off):
    """membership, gt10, gt15, gt20, chronic raw cells from a COUNTY/DISTRICT/SCHOOL dict"""
    g = lambda *keys: next((d[k] for k in d if any(k.startswith(x) for x in keys)), None)
    return {'mem': num(d.get('MEMBERSHIP')), 'gt10': num(g('STUDENTS WITH MORE THAN 10')), 'gt15': num(g('STUDENTS WITH MORE THAN 15')), 'gt20': num(g('STUDENTS WITH MORE THAN 20')), 'chronic': num(g('CHRONIC'))}

def mkrow(m, sg, lvl, gid, gname, race, y, cnt, mem, extra=None, grade=None):
    iid = mid(m, sg)
    r = {'indicator_id': iid, 'indicator': mlabel(m, sg), 'domain': 'education', 'geography_id': gid, 'geography_level': lvl}
    if gname: r['geography_name'] = gname
    if extra: r.update(extra)
    r.update({'race_group': race, 'raceth_label': E.RACE_LABEL.get(race, race), 'year': y, 'period': period(y)})
    if grade is not None: r['grade'] = grade
    r.update({'unit': 'percent_0_100', 'source': SRC, 'vintage': f'NDE school year {period(y)} (workbook run {URL_NOTE})'})
    # counts: float or '*' or None
    if mem is None or mem == '*' or cnt is None:
        r.update({'value': None, 'suppressed': True, 'suppression_reason': 'not_reported', 'numerator': None, 'denominator': None if mem in (None, '*') else int(mem)}); return r
    if cnt == '*':
        r.update({'value': None, 'suppressed': True, 'suppression_reason': 'source_asterisk_small_count', 'numerator': None, 'denominator': int(mem), 'quality_flag': 'NDE masks cells with fewer than 10 students (*)'}); return r
    if cnt > mem:   # source defect: more students with absences than students in membership (membership is a count-date figure); never publish a share above 100
        r.update({'value': None, 'suppressed': True, 'suppression_reason': 'count_exceeds_membership_in_source', 'numerator': None, 'denominator': int(mem), 'quality_flag': f'NDE count {int(cnt)} exceeds membership {int(mem)}'}); ST['count_exceeds_membership'] += 1; return r
    if mem < 100:
        r.update({'value': None, 'suppressed': True, 'suppression_reason': 'low_n', 'numerator': int(cnt), 'denominator': int(mem)}); return r
    r.update({'value': round(100.0 * cnt / mem, 4), 'suppressed': False, 'numerator': int(cnt), 'denominator': int(mem), 'quality_flag': 'administrative_count; percent computed from published counts'})
    return r

STAGE = collections.defaultdict(list); ENT = collections.defaultdict(list); ST = collections.Counter(); T0 = time.time()
# directory join: NDE school code '12-0056-002' -> '120056002' ; CCD seasch '120056000-120056002' (second part)
DIR = {}
def dirmap(y):
    if y in DIR: return DIR[y]
    d = None; used = y
    for yy in sorted(range(2010, 2025), key=lambda a: (abs(a - y), a)):
        d = E.ccd_directory(yy)
        if d: used = yy; break
    mp = {}
    for r in d:
        sea = str(r.get('seasch') or '')
        if '-' in sea: mp[sea.split('-')[1]] = r
    lea = {}
    for r in d:
        sl = str(r.get('state_leaid') or '').replace('NE-', '')
        if sl: lea.setdefault(sl, r['leaid'])
    if not mp:   # CCD directory of 2014/2015 carries no state school id (seasch): bridge through the 2016 directory (NCES ids are stable), then use this year's record
        d16 = E.ccd_directory(2016); byid = {r['ncessch']: r for r in d}
        for r in d16:
            sea = str(r.get('seasch') or '')
            if '-' in sea: mp[sea.split('-')[1]] = byid.get(r['ncessch'], r)
        for r in d16:
            sl = str(r.get('state_leaid') or '').replace('NE-', '')
            if sl: lea.setdefault(sl, r['leaid'])
        ST['directory_seasch_bridged_via_2016'] += 1
    DIR[y] = (mp, lea, used); return DIR[y]

class Pool:
    def __init__(self): self.mem = 0; self.cnt = 0; self.unk = 0; self.nschool = 0; self.memsup = 0
    def add(self, mem, cnt):
        if mem is None or mem == '*': self.memsup += 1; return
        self.mem += mem; self.nschool += 1
        if cnt is None: return
        if cnt == '*': self.unk += 1
        else: self.cnt += cnt


LAB_CACHE = {}
for y in YEARS:
    wbd = read_workbook(y)
    st = wbd['summary']; has_chronic = any(isinstance(v[7], (int, float)) for k, v in st.items() if k[0] == 'race' and len(v) > 7)
    mp, leamap, dyr = dirmap(y)
    # ----- state: race and subgroups
    for key_, v in st.items():
        if len(key_) != 2 or key_[0] not in ('race', 'sg'): continue
        kind, name = key_
        mem = v[0]
        for m, idx in (('gt10', 1), ('gt15', 3), ('gt20', 5), ('chronic', 7)):
            if m == 'chronic' and not has_chronic: ST['chronic_not_in_workbook'] += 1; continue
            if kind == 'sg' and m in ('gt10', 'gt15'): continue
            cnt = v[idx] if idx < len(v) else None
            STAGE[('state',)].append(mkrow(m, None if kind == 'race' else name, 'state', '31', 'Nebraska', name if kind == 'race' else 'all', y, cnt, mem))
    for race, vals in wbd['summary_pov_race']:
        ST['poverty_race_block_rows_not_staged_source_inconsistent'] += 1
    # grade x race (entity file; state level)
    for grade, race, v in wbd['grade_race']:
        mem = v[0]
        for m, idx in (('gt10', 1), ('gt15', 3), ('gt20', 5)):
            ENT[('state_grade',)].append(mkrow(m, None, 'state', '31', 'Nebraska', race, y, v[idx], mem, grade=grade))
    # ----- schools
    sch_rows = []
    for d in wbd['school']:
        code = str(d.get('SCHOOL CODE') or '').replace('-', ''); p = parse_row(d, 0)
        rec = mp.get(code)
        sch_rows.append((d, code, p, rec))
        if rec is None: ST['school_not_in_ccd_directory'] += 1
    # district entity rows + district -> leaid
    for d in wbd['district']:
        dcode = str(d.get('DISTRICT CODE') or '').replace('-', ''); p = parse_row(d, 0)
        leaid = leamap.get(dcode)
        if leaid is None: ST['district_no_leaid'] += 1
        for m in ('gt10', 'gt15', 'gt20', 'chronic'):
            if m == 'chronic' and not has_chronic: continue
            ENT[('district',)].append(mkrow(m, None, 'school_district', leaid or ('NDE:' + dcode), d.get('DISTRICT NAME'), 'all', y, p[m], p['mem'], extra={'nde_district_code': d.get('DISTRICT CODE')}))
    pools = collections.defaultdict(lambda: collections.defaultdict(Pool)); names = {}; extras = {}
    for d, code, p, rec in sch_rows:
        geo = E.school_geo(rec, min(y, 2024)) if rec else None
        ex = {'nde_school_code': d.get('SCHOOL CODE'), 'nde_district_code': d.get('DISTRICT CODE'), 'leaid': rec['leaid'] if rec else None, 'district': d.get('DISTRICT NAME'),
              'county_fips': geo['county'] if geo else None, 'city': geo['city'] if geo else None, 'zip': geo['zip'] if geo else None, 'locale': geo['locale'] if geo else None}
        gid = rec['ncessch'] if rec else 'NDE:' + code
        for m in ('gt10', 'gt15', 'gt20', 'chronic'):
            if m == 'chronic' and not has_chronic: continue
            if y >= SCHOOL_ENTITY_FROM: ENT[('school',)].append(mkrow(m, None, 'school', gid, d.get('SCHOOL NAME'), 'all', y, p[m], p['mem'], extra=ex))   # volume rule: school level only for the latest three collections
        if geo:
            for (lv, g_id, gn, gx) in E.geo_targets(geo):
                names[(lv, g_id)] = gn; extras[(lv, g_id)] = gx
                for m in ('gt10', 'gt15', 'gt20', 'chronic'):
                    if m == 'chronic' and not has_chronic: continue
                    pools[(lv, g_id)][m].add(p['mem'], p[m])
    # geography rows from school pools (county, place, zcta); state 'all' comes from the SUMMARY sheet
    for (lv, g_id), pm in pools.items():
        if lv == 'state': continue
        for m, P in pm.items():
            if P.mem <= 0: continue
            if P.unk or P.memsup:
                row = mkrow(m, None, lv, g_id, names[(lv, g_id)], 'all', y, '*', P.mem, extra=extras[(lv, g_id)])
                row['suppression_reason'] = 'component_schools_masked_by_source'
                row['quality_flag'] = f'{P.unk} of {P.nschool} schools masked (*) by NDE; pooled count not computable (known part {int(P.cnt)})'
                row['range_low'] = round(100.0 * P.cnt / P.mem, 2); row['range_high'] = round(100.0 * (P.cnt + 9 * P.unk) / P.mem, 2)
            else:
                row = mkrow(m, None, lv, g_id, names[(lv, g_id)], 'all', y, P.cnt, P.mem, extra=extras[(lv, g_id)])
            STAGE[(lv,)].append(row)
    # county sheet (headquarter county) -> evidence only; compare to school-location pooling later
    wbd_county = wbd['county']
    json.dump([{k: v for k, v in c.items()} for c in wbd_county], open(os.path.join(E.SCRATCH, f'nde_county_sheet_{y}.json'), 'w'), default=str)
    ST['directory_year_used_' + str(dyr)] += 1
    print('NDE', period(y), 'done', round(time.time() - T0), 's', 'schools', len(sch_rows), 'dir', dyr, flush=True)

res = []
for lv in ('state', 'county', 'place', 'zcta'):
    w = E.Writer(f'geo_indicators_education_assess_nde_absence_{lv}_2014_2025', E.DATA); w.rows = STAGE[(lv,)]; res += w.flush()
ENTDIR = os.path.join(E.DATA, 'education_entities')
for k, nm in (('district', 'assess_nde_absence_district_2014_2025'), ('school', 'assess_nde_absence_school_2023_2025'), ('state_grade', 'assess_nde_absence_state_grade_race_2014_2025')):
    w = E.Writer(nm, ENTDIR); w.rows = ENT[(k,)]; res += [(f'education_entities/{a}', b, c) for a, b, c in w.flush()]
tot = 0
for n, r, b in res: print(f'{n}: {r} rows {b/1e6:.2f} MB'); tot += b
print(dict(ST)); print('total MB', round(tot / 1e6, 1), 'elapsed', round(time.time() - T0))
json.dump({'files': res, 'stats': ST}, open(os.path.join(E.SCRATCH, 'build_nde_absence.json'), 'w'), indent=1)
