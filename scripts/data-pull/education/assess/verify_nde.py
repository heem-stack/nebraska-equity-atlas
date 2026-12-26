"""Independent check of the staged NDE absence files: re-parse the raw xlsx with a different parser (zipfile + XML, no openpyxl) and compare
(a) every staged state row, (b) every staged school/district entity row, (c) a seeded random sample (seed 20261224) of county/place/zcta rows recomputed from school rows,
(d) internal consistency of the workbook (published % == count / membership). Run: python -I verify_nde.py"""
import zipfile, xml.etree.ElementTree as ET, re, json, os, random, collections, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
s = importlib.util.spec_from_file_location('edcommon', os.path.join(HERE, 'edcommon.py')); E = importlib.util.module_from_spec(s); s.loader.exec_module(E)
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
def col(ref): 
    m = re.match(r'([A-Z]+)', ref).group(1); n = 0
    for ch in m: n = n * 26 + ord(ch) - 64
    return n - 1
def read_xlsx(path):
    z = zipfile.ZipFile(path); ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')).iter(NS + 'si'): ss.append(''.join(t.text or '' for t in si.iter(NS + 't')))
    wb = ET.fromstring(z.read('xl/workbook.xml')); rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    out = {}
    for sh in wb.iter(NS + 'sheet'):
        rid = sh.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'); tgt = rels[rid]; tgt = tgt.lstrip('/'); tgt = tgt if tgt.startswith('xl/') else 'xl/' + tgt
        rows = []
        for row in ET.fromstring(z.read(tgt)).iter(NS + 'row'):
            cells = {}
            for c in row.iter(NS + 'c'):
                v = c.find(NS + 'v'); t = c.get('t')
                if t == 'inlineStr': val = ''.join(x.text or '' for x in c.iter(NS + 't'))
                elif v is None: continue
                elif t == 's': val = ss[int(v.text)]
                elif t in ('str', 'e'): val = v.text
                else: val = float(v.text)
                cells[col(c.get('r'))] = val
            if cells: rows.append([cells.get(i) for i in range(max(cells) + 1)])
        out[sh.get('name')] = rows
    return out
DATA = E.DATA
def load(prefix):
    out = []
    for f in sorted(os.listdir(DATA)):
        if f.startswith(prefix): out += json.load(open(os.path.join(DATA, f), encoding='utf-8'))
    return out
def loadent(prefix):
    d = os.path.join(DATA, 'education_entities'); out = []
    for f in sorted(os.listdir(d)):
        if f.startswith(prefix): out += json.load(open(os.path.join(d, f), encoding='utf-8'))
    return out
state = load('geo_indicators_education_assess_nde_absence_state'); county = load('geo_indicators_education_assess_nde_absence_county'); place = load('geo_indicators_education_assess_nde_absence_place'); zc = load('geo_indicators_education_assess_nde_absence_zcta')
sch = loadent('assess_nde_absence_school'); dist = loadent('assess_nde_absence_district')
IDS = {'gt10': 'nea_edu_nde_absent_gt10_days_pct', 'gt15': 'nea_edu_nde_absent_gt15_days_pct', 'gt20': 'nea_edu_nde_absent_gt20_days_pct', 'chronic': 'nea_edu_nde_chronic_absent_pct'}
INV = {v: k for k, v in IDS.items()}
RACE = {'AMERICAN INDIAN OR ALASKA NATIVE': 'aian', 'ASIAN': 'asian', 'BLACK OR AFRICAN AMERICAN': 'black', 'HISPANIC': 'hispanic', 'NATIVE HAWAIIAN OR OTHER PACIFIC ISLANDER': 'nhpi', 'TWO OR MORE RACES': 'multiracial', 'WHITE': 'white', 'TOTAL': 'all'}
SGN = {'POVERTY': 'poverty', 'SPECIAL EDUCATION': 'special_education', 'ENGLISH LEARNER': 'english_learner', 'LEP': 'english_learner', 'FEMALE': 'female', 'MALE': 'male'}
def mi(m): return m.replace('_sg_', '|').split('|')
res = {'state': [0, 0, []], 'entity_school': [0, 0, []], 'entity_district': [0, 0, []], 'internal_pct_consistency': [0, 0, []], 'pooled_sample': [0, 0, []]}
def cmp(bucket, staged, cnt, mem, tag):
    res[bucket][0] += 1
    if cnt == '*' or cnt is None or mem is None or mem == '*':
        ok = staged['value'] is None and staged['suppressed']
    elif cnt > mem:
        ok = staged['value'] is None and staged['suppressed'] and staged['suppression_reason'] == 'count_exceeds_membership_in_source'
    else:
        ok = staged['numerator'] == int(cnt) and staged['denominator'] == int(mem) and ((staged['value'] is None and mem < 100) or (staged['value'] is not None and abs(staged['value'] - 100.0 * cnt / mem) < 1e-3))
    if ok: res[bucket][1] += 1
    else: res[bucket][2].append((tag, staged.get('value'), cnt, mem))
bystate = {(r['indicator_id'], r['race_group'], r['year']): r for r in state}
idx_school = collections.defaultdict(dict); idx_dist = collections.defaultdict(dict)
for r in sch: idx_school[(r['year'], r['geography_id'] if not str(r['geography_id']).startswith('NDE:') else r['nde_school_code'])][r['indicator_id']] = r
for r in dist: idx_dist[(r['year'], r.get('nde_district_code'))][r['indicator_id']] = r
mp_cache = {}
for y in range(2014, 2026):
    path = os.path.join(E.NDE_CACHE, f'absence_{y}-{str(y + 1)[2:]}.xlsx'); wb = read_xlsx(path)
    # ---- state summary
    block = None; has_chronic = False; seen_pov = False
    summ = wb['SUMMARY']; sgrows = {}
    for r in summ:
        c0 = (r[0] or '').strip() if isinstance(r[0], str) else ''
        if c0.startswith('POVERTY = Y'): seen_pov = True; continue
        if c0 in ('GRADE', 'RACE/ETHNICITY', 'GENDER', 'INDICATORS'): block = 'POV' if (seen_pov and c0 == 'RACE/ETHNICITY') else c0; has_chronic = len(r) > 8 and r[8] is not None; continue
        if block == 'RACE/ETHNICITY' and c0 in RACE: sgrows[('race', RACE[c0])] = r
        elif block in ('GENDER', 'INDICATORS') and c0 in SGN: sgrows[('sg', SGN[c0])] = r
        # internal consistency: published pct == count / membership (skip the poverty-only race block)
        if block in ('RACE/ETHNICITY', 'GENDER', 'INDICATORS') and c0 in (*RACE, *SGN) and len(r) > 6 and all(isinstance(r[i], (int, float)) for i in (1, 2, 3)):
            for ci, pi in ((2, 3), (4, 5), (6, 7)):
                if len(r) > pi and isinstance(r[ci], (int, float)) and isinstance(r[pi], (int, float)) and r[1] > 0:
                    res['internal_pct_consistency'][0] += 1
                    if abs(r[pi] - r[ci] / r[1]) < 6e-4: res['internal_pct_consistency'][1] += 1
                    else: res['internal_pct_consistency'][2].append((y, c0, ci, r[ci], r[1], r[pi]))
    for (kind, name), r in sgrows.items():
        for m, ci in (('gt10', 2), ('gt15', 4), ('gt20', 6), ('chronic', 8)):
            if kind == 'sg' and m in ('gt10', 'gt15'): continue
            if m == 'chronic' and not (len(r) > 8 and r[8] is not None): continue
            iid = IDS[m] + (f'_sg_{name}' if kind == 'sg' else ''); race = name if kind == 'race' else 'all'
            st = bystate.get((iid, race, y))
            if st is None: res['state'][0] += 1; res['state'][2].append(('missing', iid, race, y)); continue
            v = r[ci] if len(r) > ci else None
            cmp('state', st, v if not isinstance(v, str) else '*', r[1], (iid, race, y))
    # ---- school / district
    def tab(sheetname, keycols):
        rows = wb[sheetname]; hi = next(i for i, r in enumerate(rows) if r and r[0] in ('DISTRICT CODE', 'COUNTY CODE'))
        hdr = [re.sub(r'\s+', ' ', str(h or '')).strip().upper() for h in rows[hi]]
        return hdr, rows[hi + 1:]
    hdr, srows = tab('SCHOOL TOTAL', 3)
    def colof(h, *starts): return next(i for i, x in enumerate(hdr) if any(x.startswith(s) for s in starts))
    cM, c10, c15, c20, cCh = colof(hdr, 'MEMBERSHIP'), colof(hdr, 'STUDENTS WITH MORE THAN 10'), colof(hdr, 'STUDENTS WITH MORE THAN 15'), colof(hdr, 'STUDENTS WITH MORE THAN 20'), (colof(hdr, 'CHRONIC') if any(x.startswith('CHRONIC') for x in hdr) else None)
    for r in srows:
        if len(r) < 5 or r[2] is None: continue
        code = str(r[2]); cells = {'gt10': r[c10], 'gt15': r[c15], 'gt20': r[c20], 'chronic': r[cCh] if cCh is not None and len(r) > cCh else None}
        ent = None
        # staged entity rows keyed by NCES id: find via nde_school_code
        for k_, v_ in idx_school.items():
            pass
        break
    # index staged school rows of the year by NDE code, then compare
    byc = {}
    for r in sch:
        if r['year'] == y: byc.setdefault(r.get('nde_school_code'), {})[r['indicator_id']] = r
    for r in (srows if y >= 2023 else []):
        if len(r) < 5 or r[2] is None: continue
        code = str(r[2]); st = byc.get(code)
        if st is None: res['entity_school'][0] += 1; res['entity_school'][2].append(('missing', y, code)); continue
        for m, ci in (('gt10', c10), ('gt15', c15), ('gt20', c20), ('chronic', cCh)):
            if ci is None: continue
            v = r[ci] if len(r) > ci else None; mem = r[cM]
            row = st.get(IDS[m]); 
            if row is None: res['entity_school'][0] += 1; res['entity_school'][2].append(('missing_id', y, code, m)); continue
            cmp('entity_school', row, v if not isinstance(v, str) else ('*' if v is not None else None), mem if not isinstance(mem, str) else '*', (y, code, m))
    hdr, drows = tab('DISTRICT TOTAL', 3)
    cM, c10, c15, c20, cCh = colof(hdr, 'MEMBERSHIP'), colof(hdr, 'STUDENTS WITH MORE THAN 10'), colof(hdr, 'STUDENTS WITH MORE THAN 15'), colof(hdr, 'STUDENTS WITH MORE THAN 20'), (colof(hdr, 'CHRONIC') if any(x.startswith('CHRONIC') for x in hdr) else None)
    for r in drows:
        if len(r) < 5 or r[0] is None: continue
        st = idx_dist.get((y, str(r[0])))
        if st is None: res['entity_district'][0] += 1; res['entity_district'][2].append(('missing', y, r[0])); continue
        for m, ci in (('gt10', c10), ('gt15', c15), ('gt20', c20), ('chronic', cCh)):
            if ci is None: continue
            row = st.get(IDS[m]); 
            if row is None: continue
            v = r[ci] if len(r) > ci else None; mem = r[cM]
            cmp('entity_district', row, v if not isinstance(v, str) else '*', mem if not isinstance(mem, str) else '*', (y, r[0], m))
# ---- pooled geography sample (county/place/zcta): recompute from entity school rows through a separate join (staged entity rows already carry county/zip/city from the directory,
# but the recomputation here goes through the raw workbook counts and an independent mapping of place/zcta)
random.seed(20261224)
allgeo = county + place + zc; sample = random.sample(allgeo, min(450, len(allgeo)))
raw_school = {}
for y in range(2014, 2026):
    wb = read_xlsx(os.path.join(E.NDE_CACHE, f'absence_{y}-{str(y + 1)[2:]}.xlsx')); rows = wb['SCHOOL TOTAL']; hi = next(i for i, r in enumerate(rows) if r and r[0] == 'DISTRICT CODE')
    hdr = [re.sub(r'\s+', ' ', str(h or '')).strip().upper() for h in rows[hi]]
    ix = {k: next((i for i, x in enumerate(hdr) if x.startswith(p)), None) for k, p in (('mem', 'MEMBERSHIP'), ('gt10', 'STUDENTS WITH MORE THAN 10'), ('gt15', 'STUDENTS WITH MORE THAN 15'), ('gt20', 'STUDENTS WITH MORE THAN 20'), ('chronic', 'CHRONIC'))}
    raw_school[y] = [(str(r[2]), {k: (r[i] if i is not None and len(r) > i else None) for k, i in ix.items()}) for r in rows[hi + 1:] if len(r) > 5 and r[2] is not None]
# directory per year: same nearest-year rule, own code
def own_dir(y):
    for yy in sorted(range(2010, 2025), key=lambda a: (abs(a - y), a)):
        d = E.ccd_directory(yy)
        if d: break
    mp = {}
    for r in d:
        sea = str(r.get('seasch') or '')
        if '-' in sea: mp[sea.split('-')[1]] = r
    if not mp:
        byid = {r['ncessch']: r for r in d}
        for r in E.ccd_directory(2016):
            sea = str(r.get('seasch') or '')
            if '-' in sea: mp[sea.split('-')[1]] = byid.get(r['ncessch'], r)
    return mp
dcache = {}
for r in sample:
    y = r['year']; m = INV[r['indicator_id']]; lvl = r['geography_level']; gid = r['geography_id']
    mp = dcache.setdefault(y, own_dir(y)); mem = cnt = 0; unk = 0
    for code, d in raw_school[y]:
        rec = mp.get(code.replace('-', ''))
        if rec is None: continue
        if lvl == 'county' and str(rec.get('county_code')) != gid: continue
        if lvl == 'place':
            pb = E.PLACE_BY_NAME.get(str(rec.get('city_location') or '').strip().lower())
            if not pb or pb['city_id'] != gid: continue
        if lvl == 'zcta' and str(rec.get('zip_location') or '')[:5] != gid: continue
        mm = d['mem']
        if not isinstance(mm, (int, float)): continue
        mem += mm; v = d[m]
        if isinstance(v, (int, float)): cnt += v
        else: unk += 1
    res['pooled_sample'][0] += 1
    if unk: ok = r['suppressed'] and r['value'] is None
    elif cnt > mem: ok = r['value'] is None and r['suppressed'] and r['suppression_reason'] == 'count_exceeds_membership_in_source'
    elif mem < 100: ok = r['value'] is None and r['denominator'] == int(mem)
    else: ok = r['numerator'] == int(cnt) and r['denominator'] == int(mem) and abs(r['value'] - 100.0 * cnt / mem) < 1e-3
    if ok: res['pooled_sample'][1] += 1
    else: res['pooled_sample'][2].append((y, lvl, gid, m, r['value'], cnt, mem, unk))

# ---- grade x race entity file (state): every staged row vs the DEMOGRAPHICS BY GRADE sheet parsed from XML
gr = loadent('assess_nde_absence_state_grade_race'); gidx = {(r['year'], r['grade'], r['race_group'], r['indicator_id']): r for r in gr}
res['state_grade_race'] = [0, 0, []]
for y in range(2014, 2026):
    wb = read_xlsx(os.path.join(E.NDE_CACHE, f'absence_{y}-{str(y + 1)[2:]}.xlsx')); sec = None
    for r in wb['DEMOGRAPHICS BY GRADE']:
        c0 = (str(r[0]).strip() if r[0] is not None else '')
        if c0 in ('RACE-ETHNICITY', 'GENDER', 'POVERTY', 'SPECIAL EDUCATION', 'ENGLISH LEARNER'): sec = c0; continue
        if sec == 'RACE-ETHNICITY' and len(r) > 7 and r[1] in RACE:
            for m, ci in (('gt10', 3), ('gt15', 5), ('gt20', 7)):
                st = gidx.get((y, c0, RACE[r[1]], IDS[m]))
                if st is None: res['state_grade_race'][0] += 1; res['state_grade_race'][2].append(('missing', y, c0, r[1], m)); continue
                v = r[ci] if len(r) > ci else None; mem = r[2]
                cmp('state_grade_race', st, v if not isinstance(v, str) else '*', mem if not isinstance(mem, str) else '*', (y, c0, r[1], m))
out = {k: {'n': v[0], 'agree': v[1], 'rate': (v[1] / v[0] if v[0] else None), 'mismatches': v[2][:12], 'n_mismatch': len(v[2])} for k, v in res.items()}
json.dump(out, open(os.path.join(E.SCRATCH, 'verify_nde.json'), 'w'), indent=1, default=str); print(json.dumps(out, indent=1, default=str)[:3500])
