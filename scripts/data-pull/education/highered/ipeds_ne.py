"""IPEDS (NCES complete data files) -> Nebraska higher-education series, aggregated from INSTITUTION level to state / county / place / ZIP (ZCTA),
plus institution-level entity files.

Source: https://nces.ed.gov/ipeds/datacenter/DataFiles.aspx  (open complete data files; cached under C:\\Users\\meeha\\gate-scratch\\source-cache\\ipeds).
Method: every Nebraska Title IV institution (HD STABBR == NE in that file year) is placed in its county (HD COUNTYCD), place (HD CITY matched to
geo_place_bridge by exact name) and ZIP (HD ZIP5 when a current NE ZCTA); counts are SUMMED, rates are POOLED FROM COUNTS (sum numerators / sum
denominators), never averaged.  The figures describe students / awards / cohorts of institutions LOCATED in the unit, not residents of the unit.
Race basis (IPEDS 2010 onward): White, Black or African American, Asian, American Indian or Alaska Native, Native Hawaiian or Other Pacific Islander,
Two or more races are NON-Hispanic; Hispanic/Latino is any race; nonresident alien and race-unknown are separate categories (not canonical groups, carried
as separate 'all'-race ids).  Race groups are mutually exclusive and sum (with nonresident + unknown) to the total.
Suppression: any share or rate with a denominator below 100 is suppressed (value null, suppression_reason low_n); counts are exact administrative counts.
Year convention: fall enrollment, retention, admissions, tuition: the fall year of the academic year (EF2023A -> 2023, period 2023-24).  Academic-year files
(12-month enrollment, completions, graduation rates, outcome measures, financial aid): the START year of the academic year (C2023_A = awards July 2022-June
2023 -> 2022, period 2022-23), matching the CCD fall-year convention.  Cohort measures carry cohort_year.
Usage: python -I ipeds_ne.py [family,family...]     (families: EF,EFFY,C,GR,GR200,OM,EFD,ADM,IC,SFA,STAFF,HDDIR)
"""
import sys, os, json, time, math, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ipeds_common as ic
import psutil

STAGE = os.path.join(ic.ROOT, 'scripts', 'data-pull', '.cache', 'education', 'highered', 'stage')   # intermediate (gitignored)
DRY = os.environ.get('NEA_DRY') == '1'
OUT_PUB = os.path.join(STAGE, 'dry') if DRY else ic.PUB
ENT_DIR = os.path.join(OUT_PUB, 'education_entities')
os.makedirs(STAGE, exist_ok=True); os.makedirs(ENT_DIR, exist_ok=True)
SRC = 'NCES IPEDS complete data files'
PULLED = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
MINDEN = 100

RACES = [  # slug, label (project LETTERS labels), IPEDS code stem
    ('white', 'White', 'WHIT'), ('black', 'Black', 'BKAA'), ('hispanic', 'Latino', 'HISP'), ('asian', 'Asian American', 'ASIA'),
    ('aian', 'Native American', 'AIAN'), ('nhpi', 'Pacific Islander', 'NHPI'), ('multiracial', 'Mixed/other', '2MOR')]
RLABEL = {r[0]: r[1] for r in RACES}; RLABEL['all'] = 'All'
IMPUTED = set('JKLNP')

# ---------------- geography lookups ----------------
def jload(p):
    return json.loads(open(p, encoding='utf-8-sig').read())
bridge = jload(os.path.join(ic.PUB, 'geo_place_bridge.json'))
PLACE = {b['name'].strip().lower(): b for b in bridge}
ZIPS = {z['zip'] for z in jload(os.path.join(ic.PUB, 'geo_zip_crosswalk.json'))['zips'] if z['status'] == 'zcta_current'}
CNAME = {r['geography_id']: str(r['name']).replace(', NE', ', Nebraska') for r in jload(os.path.join(ic.PUB, 'geo_crosswalk.json')) if r['geography_type'] == 'county'}

HD = ic.load_hd(range(2009, 2025))
def attrs(u, y):
    for yy in [y] + list(range(2024, 2008, -1)):
        a = HD.get(yy, {}).get(u)
        if a:
            return a
    return None

def geos_of(u, y):
    """list of (level, id, name, extra) the institution contributes to in file-year y"""
    a = attrs(u, y)
    if not a:
        return []
    g = [('state', '31', 'Nebraska', {})]
    if a['county'] and a['county'].startswith('31'):
        g.append(('county', a['county'], CNAME.get(a['county'], a['county']), {}))
    pb = PLACE.get((a['city'] or '').strip().lower())
    if pb:
        g.append(('place', pb['city_id'], pb['name'], {'place_fips': pb['place_fips']}))
    if a['zip'] in ZIPS:
        g.append(('zcta', a['zip'], None, {}))
    return g

# ---------------- measure registry ----------------
MEAS = {}   # id -> dict(label, unit, kind, decimals, direction, definition, race_basis, reliability_note, vintage, cmp, first, last, ...)
def reg(mid, **kw):
    MEAS[mid] = kw

# component store: C[mid][(year, race)][unitid] = (num, den, flag, cohort_year)
C = collections.defaultdict(lambda: collections.defaultdict(dict))
def put(mid, year, race, u, num, den=None, flag=None, cohort=None):
    if num is None:
        return
    C[mid][(year, race)][u] = (num, den, flag, cohort)

def per(y, ay=False):
    return f'{y}-{str(y + 1)[2:]}'

def rc(row, stem, prefix):
    """race cell: returns (value,flag)"""
    return ic.num(row.get(prefix + stem + 'T')), row.get('X' + prefix + stem + 'T', '')

timings = []
class Stage:
    def __init__(self, name):
        self.name = name
    def __enter__(self):
        self.p = psutil.Process(); self.t0 = time.time(); self.c0 = time.process_time(); self.r0 = self.p.memory_info().rss; self.peak = self.r0; return self
    def __exit__(self, *a):
        rss = self.p.memory_info().rss
        timings.append(dict(stage=self.name, wall_s=round(time.time() - self.t0, 2), cpu_s=round(time.process_time() - self.c0, 2), rss_mb=round(max(rss, self.peak) / 1e6, 1)))
        print('STAGE', timings[-1], flush=True)

NE = ic.ne_unitids(range(2009, 2025))

# ======================= families =======================
EF_LEVELS = [('all', '1', 'all students', 'All students'), ('undergraduate', '2', 'undergraduate students', 'Undergraduate students'),
             ('graduate', '12', 'graduate students', 'Graduate students'),
             ('first_time_ft', '24', 'full-time first-time degree-seeking undergraduates', 'Full-time first-time degree- or certificate-seeking undergraduates'),
             ('full_time', '21', 'full-time students', 'Full-time students'), ('part_time', '41', 'part-time students', 'Part-time students')]
def fam_EF():
    for lvid, code, lbl, _ in EF_LEVELS:
        reg(f'nea_edu_ipeds_fall_enrollment_{lvid}_students', label=f'Fall enrollment, {lbl}, by race (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
            definition=f'Fall headcount enrollment of {lbl} at degree-granting and Title IV postsecondary institutions located in the unit (IPEDS Fall Enrollment, EF part A, EFALEVEL {code}), by race and ethnicity. Counts are summed over institutions. Describes students enrolled at institutions located in the unit, not residents of the unit.',
            vintage='IPEDS Fall Enrollment EF<year>A', period_kind='fall')
        reg(f'nea_edu_ipeds_fall_enrollment_{lvid}_share', label=f'Share of fall enrollment, {lbl}, by race (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='neutral', cmp=True,
            definition=f'Share of fall headcount enrollment of {lbl} at institutions located in the unit that is of each race or ethnicity; numerator = students of the group, denominator = all {lbl} including nonresident alien and race-unknown students. Pooled from counts.',
            vintage='IPEDS Fall Enrollment EF<year>A', period_kind='fall')
    reg('nea_edu_ipeds_fall_enrollment_nonresident_alien_students', label='Fall enrollment, nonresident alien students (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
        definition='Fall headcount of all students who are nonresident aliens (race not reported by IPEDS for this group) at institutions located in the unit. Not a race group; carried as race_group all.', vintage='IPEDS Fall Enrollment EF<year>A', period_kind='fall')
    reg('nea_edu_ipeds_fall_enrollment_race_unknown_students', label='Fall enrollment, students of unknown race and ethnicity (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
        definition='Fall headcount of all students whose race and ethnicity is unknown at institutions located in the unit. Not a race group; carried as race_group all.', vintage='IPEDS Fall Enrollment EF<year>A', period_kind='fall')
    for y in range(2010, 2024):
        rows = [r for r in ic.rows(f'EF{y}A', NE) if r.get('EFALEVEL', '').strip() in {c for _, c, _, _ in EF_LEVELS}]
        for r in rows:
            u = r['UNITID']; code = r['EFALEVEL'].strip()
            lvid = next(l for l, c, _, _ in EF_LEVELS if c == code)
            tot, tf = rc(r, 'TOTL', 'EF')
            if tot is None:
                continue
            put(f'nea_edu_ipeds_fall_enrollment_{lvid}_students', y, 'all', u, tot, flag=tf)
            put(f'nea_edu_ipeds_fall_enrollment_{lvid}_share', y, 'all', u, tot, tot, tf)
            for slug, _, stem in RACES:
                v, f = rc(r, stem, 'EF')
                if v is None:
                    continue
                put(f'nea_edu_ipeds_fall_enrollment_{lvid}_students', y, slug, u, v, flag=f)
                put(f'nea_edu_ipeds_fall_enrollment_{lvid}_share', y, slug, u, v, tot, f)
            if lvid == 'all':
                v, f = rc(r, 'NRAL', 'EF'); put('nea_edu_ipeds_fall_enrollment_nonresident_alien_students', y, 'all', u, v, flag=f)
                v, f = rc(r, 'UNKN', 'EF'); put('nea_edu_ipeds_fall_enrollment_race_unknown_students', y, 'all', u, v, flag=f)

EFFY_LEVELS = [('all', '1', 'all students'), ('undergraduate', '2', 'undergraduate students'), ('graduate', '4', 'graduate students')]
def fam_EFFY():
    for lvid, code, lbl in EFFY_LEVELS:
        reg(f'nea_edu_ipeds_enrollment_12month_{lvid}_students', label=f'12-month unduplicated headcount, {lbl}, by race (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
            definition=f'Unduplicated headcount of {lbl} enrolled at any time during the 12-month academic year (July 1 to June 30) at institutions located in the unit (IPEDS 12-Month Enrollment, EFFYLEV {code}), by race and ethnicity. Summed over institutions.', vintage='IPEDS 12-Month Enrollment EFFY<file year>', period_kind='ay')
        reg(f'nea_edu_ipeds_enrollment_12month_{lvid}_share', label=f'Share of 12-month unduplicated headcount, {lbl}, by race (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='neutral', cmp=True,
            definition=f'Share of the 12-month unduplicated headcount of {lbl} at institutions located in the unit that is of each race or ethnicity (denominator includes nonresident alien and race-unknown students). Pooled from counts.', vintage='IPEDS 12-Month Enrollment EFFY<file year>', period_kind='ay')
    for fy in range(2011, 2025):
        y = fy - 1
        for r in ic.rows(f'EFFY{fy}', NE):
            code = (r.get('EFFYLEV') or '').strip()
            if code not in {c for _, c, _ in EFFY_LEVELS}:
                continue
            lvid = next(l for l, c, _ in EFFY_LEVELS if c == code); u = r['UNITID']
            tot = ic.num(r.get('EFYTOTLT'))
            if tot is None:
                continue
            fl = r.get('XEYTOTLT', '')
            put(f'nea_edu_ipeds_enrollment_12month_{lvid}_students', y, 'all', u, tot, flag=fl)
            put(f'nea_edu_ipeds_enrollment_12month_{lvid}_share', y, 'all', u, tot, tot, fl)
            for slug, _, stem in RACES:
                col = {'WHIT': 'EFYWHITT', 'BKAA': 'EFYBKAAT', 'HISP': 'EFYHISPT', 'ASIA': 'EFYASIAT', 'AIAN': 'EFYAIANT', 'NHPI': 'EFYNHPIT', '2MOR': 'EFY2MORT'}[stem]
                v = ic.num(r.get(col))
                if v is None:
                    continue
                put(f'nea_edu_ipeds_enrollment_12month_{lvid}_students', y, slug, u, v)
                put(f'nea_edu_ipeds_enrollment_12month_{lvid}_share', y, slug, u, v, tot)

AW_GROUPS = [('certificates_under_4yr', 'certificates and awards of less than four years', {1, 2, 4, 20, 21}),
             ('associates', "associate's degrees", {3}), ('bachelors', "bachelor's degrees", {5}),
             ('postbaccalaureate_certificates', "postbaccalaureate and post-master's certificates", {6, 8}),
             ('masters', "master's degrees", {7}), ('doctoral', "doctoral degrees (research, professional practice and other)", {17, 18, 19}),
             ('all', 'all degrees and awards', {1, 2, 3, 4, 5, 6, 7, 8, 17, 18, 19, 20, 21})]
def fam_C():
    for gid, gl, _ in AW_GROUPS:
        reg(f'nea_edu_ipeds_completions_{gid}_awards', label=f'{gl[0].upper() + gl[1:]} conferred, by race of recipient (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
            definition=f'Number of {gl} conferred during the academic year (July 1 to June 30) by institutions located in the unit (IPEDS Completions, all CIP fields combined, first major only so a graduate with two majors counts once), by race and ethnicity of the recipient. Summed over institutions.', vintage='IPEDS Completions C<file year>_A', period_kind='ay')
        reg(f'nea_edu_ipeds_completions_{gid}_share', label=f'Share of {gl} conferred, by race of recipient (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='neutral', cmp=True,
            definition=f'Share of the {gl} conferred by institutions located in the unit (first major only) that went to recipients of each race or ethnicity (denominator includes nonresident alien and race-unknown recipients). Pooled from counts.', vintage='IPEDS Completions C<file year>_A', period_kind='ay')
    cols = {'white': 'CWHITT', 'black': 'CBKAAT', 'hispanic': 'CHISPT', 'asian': 'CASIAT', 'aian': 'CAIANT', 'nhpi': 'CNHPIT', 'multiracial': 'C2MORT'}
    for fy in range(2011, 2025):
        y = fy - 1
        acc = collections.defaultdict(lambda: collections.defaultdict(int))   # (u, gid) -> race -> n
        seen = collections.defaultdict(set)
        for r in ic.rows(f'C{fy}_A', NE):
            if r.get('CIPCODE') != '99' or r.get('MAJORNUM') != '1':
                continue
            try:
                lv = int(r['AWLEVEL'])
            except ValueError:
                continue
            u = r['UNITID']
            tot = ic.num(r.get('CTOTALT'))
            if tot is None:
                continue
            for gid, _, lvs in AW_GROUPS:
                if lv in lvs:
                    acc[(u, gid)]['all'] += tot; seen[(u, gid)].add(lv)
                    for slug, col in cols.items():
                        acc[(u, gid)][slug] += ic.num(r.get(col)) or 0
        for (u, gid), d in acc.items():
            tot = d['all']
            put(f'nea_edu_ipeds_completions_{gid}_awards', y, 'all', u, tot)
            put(f'nea_edu_ipeds_completions_{gid}_share', y, 'all', u, tot, tot)
            for slug in cols:
                put(f'nea_edu_ipeds_completions_{gid}_awards', y, slug, u, d[slug])
                put(f'nea_edu_ipeds_completions_{gid}_share', y, slug, u, d[slug], tot)

GR_SPECS = [  # id suffix, label, numerator GRTYPE, denominator GRTYPE, cohort offset, definition
    ('150_all', 'Graduation rate within 150% of normal time, first-time full-time degree- or certificate-seeking students, by race (colleges located here, IPEDS)', 3, 2, None,
     'Share of the adjusted cohort of first-time, full-time degree- or certificate-seeking undergraduates (all programs combined: bachelor-seeking cohort entering six years before, two-year cohort three years before) who completed a program within 150% of normal time (IPEDS Graduation Rates, GRTYPE 3 over GRTYPE 2), by race and ethnicity. Pooled from counts across institutions located in the unit.'),
    ('150_bachelors', "Six-year bachelor's degree completion rate, first-time full-time bachelor's-seeking students, by race (colleges located here, IPEDS)", 12, 8, 6,
     "Share of the adjusted cohort of first-time, full-time bachelor's-degree-seeking students who completed a bachelor's degree within 150% of normal time (six years) (IPEDS Graduation Rates, GRTYPE 12 over GRTYPE 8), by race and ethnicity. Pooled from counts across institutions located in the unit."),
    ('100_bachelors', "Four-year bachelor's degree completion rate, first-time full-time bachelor's-seeking students, by race (colleges located here, IPEDS)", 13, 8, 4,
     "Share of the adjusted cohort of first-time, full-time bachelor's-degree-seeking students who completed a bachelor's degree within 100% of normal time (four years) (IPEDS Graduation Rates, GRTYPE 13 over GRTYPE 8), by race and ethnicity. Pooled from counts."),
    ('transfer_out', 'Transfer-out rate, first-time full-time degree- or certificate-seeking students, by race (colleges located here, IPEDS)', 4, 2, None,
     'Share of the adjusted cohort of first-time, full-time degree- or certificate-seeking undergraduates who transferred out to another institution within 150% of normal time (IPEDS Graduation Rates, GRTYPE 4 over GRTYPE 2; reported only by institutions whose mission includes transfer preparation), by race and ethnicity. Pooled from counts.')]
def fam_GR():
    for sfx, lbl, _, _, co, dfn in GR_SPECS:
        reg(f'nea_edu_ipeds_grad_rate_{sfx}', label=lbl, unit='percent_0_100', kind='percent', decimals=1, direction='neutral' if sfx == 'transfer_out' else 'higher_better', cmp=True,
            definition=dfn, vintage='IPEDS Graduation Rates GR<file year>', period_kind='ay', cohort_offset=co)
    cols = {'white': 'GRWHITT', 'black': 'GRBKAAT', 'hispanic': 'GRHISPT', 'asian': 'GRASIAT', 'aian': 'GRAIANT', 'nhpi': 'GRNHPIT', 'multiracial': 'GR2MORT', 'all': 'GRTOTLT'}
    for fy in range(2011, 2024):
        y = fy - 1
        byu = collections.defaultdict(dict)
        for r in ic.rows(f'GR{fy}', NE):
            byu[r['UNITID']][r['GRTYPE'].strip()] = r
        for u, d in byu.items():
            for sfx, _, ng, dg, co, _ in GR_SPECS:
                rn, rd = d.get(str(ng)), d.get(str(dg))
                if rn is None or rd is None:
                    continue
                for slug, col in cols.items():
                    n, dn = ic.num(rn.get(col)), ic.num(rd.get(col))
                    if n is None or dn is None or dn == 0:
                        continue
                    put(f'nea_edu_ipeds_grad_rate_{sfx}', y, slug, u, n, dn, rd.get('X' + col, ''), (fy - co) if co else None)

def fam_GR200():
    for sfx, lbl, dfn in [('bachelors', "Eight-year bachelor's-seeking cohort completion rate (200% of normal time) (colleges located here, IPEDS)", "Share of the adjusted cohort of first-time, full-time bachelor's-seeking students who completed any award within 200% of normal time (eight years) (IPEDS Graduation Rates 200% file, BANC200 over BAAC200). All races combined: the 200% file is not published by race. Pooled from counts."),
                          ('less_than_4yr', 'Completion rate within 200% of normal time, first-time full-time students in programs of less than four years (colleges located here, IPEDS)', 'Share of the adjusted cohort of first-time, full-time students in programs of less than four years who completed within 200% of normal time (IPEDS Graduation Rates 200% file, L4NC200 over L4AC200). All races combined: not published by race. Pooled from counts.')]:
        reg(f'nea_edu_ipeds_grad_rate_200_{sfx}', label=lbl, unit='percent_0_100', kind='percent', decimals=1, direction='higher_better', cmp=True, definition=dfn, vintage='IPEDS Graduation Rates 200% GR200_<yy>', period_kind='ay', cohort_offset=8 if sfx == 'bachelors' else 6)
    for fy in range(2011, 2024):
        y = fy - 1
        for r in ic.rows(f'GR200_{str(fy)[2:]}', NE):
            u = r['UNITID']
            for sfx, pre, co in (('bachelors', 'BA', 8), ('less_than_4yr', 'L4', 6)):
                n, d = ic.num(r.get(pre + 'NC200')), ic.num(r.get(pre + 'AC200'))
                if n is None or d is None or d == 0:
                    continue
                put(f'nea_edu_ipeds_grad_rate_200_{sfx}', y, 'all', u, n, d, r.get('X' + pre + 'NC200', ''), fy - co)

OM_COH = [('all', '50', 'all entering students'), ('pell', '51', 'Pell Grant recipients'), ('nonpell', '52', 'students who did not receive a Pell Grant')]
def fam_OM():
    for cid, code, cl in OM_COH:
        for w in (4, 6, 8):
            reg(f'nea_edu_ipeds_om_award_rate_{w}yr_{cid}', label=f'Award rate within {w} years of entry, {cl} (colleges located here, IPEDS Outcome Measures)', unit='percent_0_100', kind='percent', decimals=1, direction='higher_better', cmp=True,
                definition=f'Share of the adjusted Outcome Measures cohort of {cl} (full-time and part-time, first-time and non-first-time entering students combined, IPEDS OMCHRT {code}) who received any award (certificate, associate or bachelor degree) within {w} years of entry (IPEDS Outcome Measures, OMAWDN{w} over OMACHRT). All races combined: Outcome Measures is published by Pell status and entry type, not by race. The 2014 and 2015 status years (OM2015, OM2016) were collected in an earlier layout with four entry cohorts, no Pell split and no 4-year window: only the all-entering-students 6- and 8-year rates exist for those two years (the four cohorts are summed). Pooled from counts.', vintage='IPEDS Outcome Measures OM<file year>', period_kind='ay', cohort_offset=8)
    for fy in (2015, 2016):   # original layout: four entry cohorts (OMCHRT 1-4), 6- and 8-year windows only (OMACHT6/OMACHT8), no Pell split, no 4-year window
        y = fy - 1; acc = collections.defaultdict(lambda: [0, 0, 0, 0, 0])
        for r in ic.rows(f'OM{fy}', NE):
            if r.get('OMCHRT', '').strip() not in ('1', '2', '3', '4'):
                continue
            a = acc[r['UNITID']]
            for i, c in enumerate(('OMAWDN6', 'OMACHT6', 'OMAWDN8', 'OMACHT8')):
                v = ic.num(r.get(c))
                a[i] += v or 0
            a[4] += 1
        for u, (n6, d6, n8, d8, k) in acc.items():
            for w, n, d in ((6, n6, d6), (8, n8, d8)):
                if d > 0:
                    put(f'nea_edu_ipeds_om_award_rate_{w}yr_all', y, 'all', u, n, d, None, fy - 8)
    for fy in range(2017, 2024):
        y = fy - 1
        for r in ic.rows(f'OM{fy}', NE):
            code = r['OMCHRT'].strip()
            cid = next((c for c, k, _ in OM_COH if k == code), None)
            if not cid:
                continue
            d = ic.num(r.get('OMACHRT'))
            if d is None or d == 0:
                continue
            for w in (4, 6, 8):
                n = ic.num(r.get(f'OMAWDN{w}'))
                put(f'nea_edu_ipeds_om_award_rate_{w}yr_{cid}', y, 'all', r['UNITID'], n, d, r.get(f'XOMAWDN{w}', ''), fy - 8)

def fam_EFD():
    reg('nea_edu_ipeds_retention_rate_full_time', label='First-to-second-year retention rate, full-time first-time degree-seeking undergraduates (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='higher_better', cmp=True,
        definition='Share of the adjusted fall cohort of full-time, first-time degree- or certificate-seeking undergraduates who returned (or completed) the following fall (IPEDS Fall Enrollment part D, RET_NMF over RRFTCTA). All races combined: not published by race. Pooled from counts.', vintage='IPEDS Fall Enrollment EF<year>D', period_kind='fall', cohort_offset=1)
    reg('nea_edu_ipeds_retention_rate_part_time', label='First-to-second-year retention rate, part-time first-time degree-seeking undergraduates (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='higher_better', cmp=True,
        definition='Share of the adjusted fall cohort of part-time, first-time degree- or certificate-seeking undergraduates who returned (or completed) the following fall (IPEDS Fall Enrollment part D, RET_NMP over RRPTCTA). All races combined. Pooled from counts.', vintage='IPEDS Fall Enrollment EF<year>D', period_kind='fall', cohort_offset=1)
    for y in range(2010, 2024):
        for r in ic.rows(f'EF{y}D', NE):
            u = r['UNITID']
            for mid, nn, dd in (('full_time', 'RET_NMF', 'RRFTCTA'), ('part_time', 'RET_NMP', 'RRPTCTA')):
                n, d = ic.num(r.get(nn)), ic.num(r.get(dd))
                if n is None or d is None or d == 0:
                    continue
                put(f'nea_edu_ipeds_retention_rate_{mid}', y, 'all', u, n, d, r.get('X' + nn, ''), y - 1)

def fam_ADM():
    reg('nea_edu_ipeds_admissions_applicants', label='First-time undergraduate applicants (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
        definition='Number of applicants for first-time undergraduate admission at institutions located in the unit that report admissions data (IPEDS Admissions, APPLCN); open-admission institutions do not report. Summed. Not published by race.', vintage='IPEDS Admissions ADM<year>', period_kind='fall')
    reg('nea_edu_ipeds_admissions_admitted', label='First-time undergraduates admitted (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
        definition='Number of first-time undergraduate applicants admitted at institutions located in the unit that report admissions data (IPEDS Admissions, ADMSSN). Summed. Not published by race.', vintage='IPEDS Admissions ADM<year>', period_kind='fall')
    reg('nea_edu_ipeds_admissions_admit_rate', label='Admission rate, first-time undergraduate applicants (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='neutral', cmp=True,
        definition='Share of first-time undergraduate applicants who were admitted at institutions located in the unit that report admissions data (IPEDS Admissions, ADMSSN over APPLCN). Pooled from counts. Not published by race.', vintage='IPEDS Admissions ADM<year>', period_kind='fall')
    reg('nea_edu_ipeds_admissions_yield', label='Yield, admitted first-time undergraduates who enrolled (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='neutral', cmp=True,
        definition='Share of admitted first-time undergraduates who enrolled at institutions located in the unit (IPEDS Admissions, ENRLT over ADMSSN). Pooled from counts. Not published by race.', vintage='IPEDS Admissions ADM<year>', period_kind='fall')
    for y in range(2014, 2024):
        for r in ic.rows(f'ADM{y}', NE):
            u = r['UNITID']; a, ad, en = ic.num(r.get('APPLCN')), ic.num(r.get('ADMSSN')), ic.num(r.get('ENRLT'))
            if a is None or ad is None:
                continue
            put('nea_edu_ipeds_admissions_applicants', y, 'all', u, a, flag=r.get('XAPPLCN', ''))
            put('nea_edu_ipeds_admissions_admitted', y, 'all', u, ad, flag=r.get('XADMSSN', ''))
            if a > 0:
                put('nea_edu_ipeds_admissions_admit_rate', y, 'all', u, ad, a, r.get('XADMSSN', ''))
            if ad > 0 and en is not None:
                put('nea_edu_ipeds_admissions_yield', y, 'all', u, en, ad, r.get('XENRLT', ''))

def fam_IC():
    reg('nea_edu_ipeds_tuition_fees_in_state_usd', label='Published tuition and required fees, full-time undergraduates, in-state (institution level, IPEDS)', unit='usd', kind='currency', decimals=0, direction='lower_better', cmp=True,
        definition='Published in-state tuition plus required fees for a full-time undergraduate for the academic year beginning in the fall of the year shown (IPEDS Institutional Characteristics, TUITION2 + FEE2). Institution level only: prices cannot be pooled across institutions without enrolment weights and are not aggregated to geographies.', vintage='IPEDS Institutional Characteristics IC<year>_AY', period_kind='fall')
    reg('nea_edu_ipeds_tuition_fees_out_of_state_usd', label='Published tuition and required fees, full-time undergraduates, out-of-state (institution level, IPEDS)', unit='usd', kind='currency', decimals=0, direction='lower_better', cmp=True,
        definition='Published out-of-state tuition plus required fees for a full-time undergraduate for the academic year beginning in the fall of the year shown (IPEDS Institutional Characteristics, TUITION3 + FEE3). Institution level only.', vintage='IPEDS Institutional Characteristics IC<year>_AY', period_kind='fall')
    for y in range(2010, 2024):
        for r in ic.rows(f'IC{y}_AY', NE):
            u = r['UNITID']
            for mid, t, f in (('in_state', 'TUITION2', 'FEE2'), ('out_of_state', 'TUITION3', 'FEE3')):
                tv, fv = ic.num(r.get(t)), ic.num(r.get(f))
                if tv is None:
                    continue
                put(f'nea_edu_ipeds_tuition_fees_{mid}_usd', y, 'all', u, tv + (fv or 0), flag=r.get('X' + t, ''))

def fam_SFA():
    reg('nea_edu_ipeds_pell_share_first_time', label='Share of full-time first-time undergraduates receiving a Pell Grant (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='neutral', cmp=True,
        definition='Share of full-time, first-time degree- or certificate-seeking undergraduates at institutions located in the unit who received a federal Pell Grant during the academic year (IPEDS Student Financial Aid, PGRNT_N over SCUGFFN). Pooled from counts. All races combined: not published by race.', vintage='IPEDS Student Financial Aid SFA<yyyy>', period_kind='ay')
    for fy in range(2011, 2024):
        y = fy - 1; name = f'SFA{str(fy - 1)[2:]}{str(fy)[2:]}'
        for r in ic.rows(name, NE):
            n, d = ic.num(r.get('PGRNT_N')), ic.num(r.get('SCUGFFN'))
            if n is None or d is None or d == 0:
                continue
            put('nea_edu_ipeds_pell_share_first_time', y, 'all', r['UNITID'], n, d, r.get('XPGRNT_N', ''))

STAFF_CATS = [('all_employees', '1100', 'All staff, full-time and part-time', 'all staff (full-time and part-time)'),
              ('instructional', '1210', 'Instructional staff, full-time and part-time', 'instructional staff (full-time and part-time)'),
              ('instructional_full_time', '2210', 'Full-time instructional staff', 'full-time instructional staff')]
def fam_STAFF():
    for sid, code, lbl, ld in STAFF_CATS:
        reg(f'nea_edu_ipeds_staff_{sid}_by_race_count', label=f'{lbl}, by race (colleges located here, IPEDS)', unit='count', kind='count', decimals=0, direction='neutral', cmp=False,
            definition=f'Headcount of {ld} at institutions located in the unit as of the fall snapshot date (IPEDS Human Resources, Occupational Category file, STAFFCAT {code}), by race and ethnicity. Summed over institutions. The Occupational Category file is published from fall 2012 only (2010-2011 staff files use a different layout).', vintage='IPEDS Human Resources S<year>_OC', period_kind='fall')
        reg(f'nea_edu_ipeds_staff_{sid}_by_race_share', label=f'Share of {ld}, by race (colleges located here, IPEDS)', unit='percent_0_100', kind='percent', decimals=1, direction='neutral', cmp=True,
            definition=f'Share of {ld} at institutions located in the unit of each race or ethnicity (denominator includes nonresident alien and race-unknown staff; IPEDS Human Resources, STAFFCAT {code}). Pooled from counts.', vintage='IPEDS Human Resources S<year>_OC', period_kind='fall')
    cols = {'white': 'HRWHITT', 'black': 'HRBKAAT', 'hispanic': 'HRHISPT', 'asian': 'HRASIAT', 'aian': 'HRAIANT', 'nhpi': 'HRNHPIT', 'multiracial': 'HR2MORT'}
    for y in range(2012, 2024):
        for r in ic.rows(f'S{y}_OC', NE):
            sc = r.get('STAFFCAT', '').strip()
            sid = next((i for i, c, _, _ in STAFF_CATS if c == sc), None)
            if not sid:
                continue
            tot = ic.num(r.get('HRTOTLT'))
            if tot is None:
                continue
            u = r['UNITID']
            put(f'nea_edu_ipeds_staff_{sid}_by_race_count', y, 'all', u, tot, flag=r.get('XHRTOTLT', ''))
            put(f'nea_edu_ipeds_staff_{sid}_by_race_share', y, 'all', u, tot, tot, r.get('XHRTOTLT', ''))
            for slug, col in cols.items():
                v = ic.num(r.get(col))
                if v is None:
                    continue
                put(f'nea_edu_ipeds_staff_{sid}_by_race_count', y, slug, u, v, flag=r.get('X' + col, ''))
                put(f'nea_edu_ipeds_staff_{sid}_by_race_share', y, slug, u, v, tot, r.get('X' + col, ''))

FAMS = dict(EF=fam_EF, EFFY=fam_EFFY, C=fam_C, GR=fam_GR, GR200=fam_GR200, OM=fam_OM, EFD=fam_EFD, ADM=fam_ADM, IC=fam_IC, SFA=fam_SFA, STAFF=fam_STAFF)
ENTITY_ONLY = {'nea_edu_ipeds_tuition_fees_in_state_usd', 'nea_edu_ipeds_tuition_fees_out_of_state_usd'}

# ---------------- output ----------------
def periodof(mid, y, cohort=None):
    return per(y)

def mkrow(mid, level, gid, gname, extra, year, race, num, den, flag, cohort, nin, ent_attrs=None):
    m = MEAS[mid]
    kind = m['kind']
    row = dict(indicator_id=mid, indicator=m['label'], domain='education', geography_id=gid, geography_level=level)
    if gname is not None:
        row['geography_name'] = gname
    row.update(extra)
    row.update(race_group=race, raceth_label=RLABEL[race], year=year, period=(f'{year - 2}-{str(year + 1)[2:]} (three collections pooled)' if m.get('pooled') else per(year)))
    if kind in ('count', 'currency'):
        row.update(value=num, unit=m['unit'], moe=None, suppressed=False)
        if den is not None and kind == 'currency':
            row['denominator'] = den
    else:
        if den is None or den == 0:
            return None
        sup = den < MINDEN
        val = None if sup else round(100.0 * num / den, 2)
        row.update(value=val, unit=m['unit'], numerator=num, denominator=den, moe=None, suppressed=sup)
        if sup:
            row['suppression_reason'] = 'low_n'
    if cohort is not None:
        row['cohort_year'] = cohort
    vint = m['vintage'].replace('<file year>', str(year + 1) if m['period_kind'] == 'ay' else str(year)).replace('<year>', str(year)).replace('<yy>', str(year + 1)[2:]).replace('<yyyy>', f'{str(year)[2:]}{str(year + 1)[2:]}')
    if level == 'institution':
        # entity (lookup) rows follow the crdc_ext_* precedent: no label/domain/pulled_at (resolved by indicator_id), flag verbatim from the IPEDS X-column
        for k in ('indicator', 'domain', 'raceth_label'):
            row.pop(k, None)
        row.update(source=vint)
        row['quality_flag'] = flag if flag else None
        row.update(ent_attrs or {})
    else:
        row.update(source=SRC, vintage=vint, pulled_at=PULLED)
        row['quality_flag'] = 'institutions_located_in_geography_not_residents' + (';includes_imputed_inputs' if flag else '')
        row['n_institutions'] = nin
    return row

def aggregate(mids):
    geo_rows = collections.defaultdict(list)    # level -> rows
    ent_rows = collections.defaultdict(list)    # mid-family -> rows
    for mid in mids:
        for (year, race), byu in sorted(C[mid].items()):
            # entity rows (pooled series are geography-only)
            for u, (num, den, flag, cohort) in ([] if MEAS[mid].get('pooled') else byu.items()):
                a = attrs(u, year + (1 if MEAS[mid]['period_kind'] == 'ay' else 0)) or {}
                ea = dict(county_fips=a.get('county'), city=a.get('city'), zip=a.get('zip'), locale=a.get('locale'), control=a.get('control'), iclevel=a.get('iclevel'), sector=a.get('sector'),
                          institution_name=a.get('name'))
                r = mkrow(mid, 'institution', u, a.get('name'), {}, year, race, num, den, flag, cohort, 1, ea)
                if r:
                    ent_rows[mid].append(r)
            if mid in ENTITY_ONLY:
                continue
            # geography rows
            acc = {}
            for u, (num, den, flag, cohort) in byu.items():
                for lv, gid, gname, extra in geos_of(u, year + (1 if MEAS[mid]['period_kind'] == 'ay' else 0)):
                    k = (lv, gid)
                    if k not in acc:
                        acc[k] = [gname, extra, 0, 0 if den is not None else None, 0, False, cohort]
                    a2 = acc[k]
                    a2[2] += num
                    if den is not None:
                        a2[3] = (a2[3] or 0) + den
                    if den is None or den > 0:
                        a2[4] += 1      # n_institutions = institutions with a reported cohort/denominator
                    if flag and flag[:1] in IMPUTED:
                        a2[5] = True
            for (lv, gid), (gname, extra, num, den, nin, imp, cohort) in acc.items():
                r = mkrow(mid, lv, gid, gname, extra, year, race, num, den, 'imputed' if imp else None, cohort, nin)
                if r:
                    geo_rows[lv].append(r)
    return geo_rows, ent_rows

def pool3(mid):
    """rolling 3-collection pooled version of a rate measure: sum numerators and denominators over years y-2..y per institution, then aggregate."""
    base = C[mid]
    years = sorted({y for y, _ in base})
    pm = mid + '_pooled3yr'
    m = dict(MEAS[mid]); m['label'] = m['label'].replace(' (colleges located here', ', pooled over three collections (colleges located here')
    m['definition'] = m['definition'] + ' POOLED: numerators and denominators are summed over the three most recent collections ending in the year shown (rolling windows overlap), then divided; percentages are never averaged.'
    m['pooled'] = True; MEAS[pm] = m
    for y in years:
        if y - 2 not in years or y - 1 not in years:
            continue
        for race in {r for _, r in base}:
            units = collections.defaultdict(lambda: [0, 0, 0])
            for yy in (y - 2, y - 1, y):
                for u, (n, d, f, co) in base.get((yy, race), {}).items():
                    units[u][0] += n; units[u][1] += d; units[u][2] += 1
            for u, (n, d, k) in units.items():
                if k >= 1:
                    C[pm][(y, race)][u] = (n, d, None, None)
    return pm

def write_chunks(rows, prefix, years_txt, geo):
    """write rows as JSON arrays of <= ~22 MB each; atomic. returns [(file, nrows, bytes)]"""
    if not rows:
        return []
    out = []; chunk = []; size = 0; part = 1; pieces = []
    for r in rows:
        s = json.dumps(r, separators=(',', ':'), ensure_ascii=False)
        if size + len(s) > 22_000_000 and chunk:
            pieces.append(chunk); chunk = []; size = 0
        chunk.append(s); size += len(s) + 1
    pieces.append(chunk)
    for i, pc in enumerate(pieces):
        name = f'{prefix}_{years_txt}' + (f'_p{i + 1}' if len(pieces) > 1 else '') + '.json'
        path = os.path.join(geo, name)
        with open(path + '.tmp', 'w', encoding='utf-8') as f:
            f.write('[' + ','.join(pc) + ']')
        os.replace(path + '.tmp', path)
        out.append((name, len(pc), os.path.getsize(path)))
    return out

if __name__ == '__main__':
    fams = sys.argv[1].split(',') if len(sys.argv) > 1 else list(FAMS)
    for f in fams:
        with Stage('read+normalize ' + f):
            FAMS[f]()
    mids = [m for m in list(C) if m in MEAS]
    with Stage('pooled3'):
        for m in [x for x in list(C) if x.startswith('nea_edu_ipeds_grad_rate_') or x.startswith('nea_edu_ipeds_om_award_rate_8yr')]:
            pool3(m)
    mids = [m for m in list(C) if m in MEAS]
    with Stage('aggregate'):
        geo_rows, ent_rows = aggregate(mids)
    manifest = {}
    with Stage('write'):
        for lv, rows in geo_rows.items():
            yrs = sorted({r['year'] for r in rows})
            files = write_chunks(rows, f'geo_indicators_education_highered_ipeds_{lv}', f'{yrs[0]}_{yrs[-1]}', OUT_PUB)
            manifest[lv] = files
        for lv in ('institution',):
            allr = [r for rs in ent_rows.values() for r in rs]
            yrs = sorted({r['year'] for r in allr})
            manifest['institution'] = write_chunks(allr, 'highered_ipeds_institution', f'{yrs[0]}_{yrs[-1]}', ENT_DIR)
    with Stage('directory'):
        d = {}
        for y, yd in HD.items():
            for u, a in yd.items():
                e = d.setdefault(u, dict(unitid=u, years_in_hd=[], first_hd_year=y))
                e['years_in_hd'].append(y); e.update({k: v for k, v in a.items()}); e['last_hd_year'] = y
        for e in d.values():
            e['years_in_hd'].sort()
        dp = os.path.join(ENT_DIR, 'highered_ipeds_institution_directory_2009_2024.json')
        open(dp + '.tmp', 'w', encoding='utf-8').write(json.dumps(sorted(d.values(), key=lambda e: e['unitid']), separators=(',', ':')))
        os.replace(dp + '.tmp', dp); manifest['directory'] = [(os.path.basename(dp), len(d), os.path.getsize(dp))]
    # series coverage summary for ledger / metadata
    cov = collections.defaultdict(lambda: dict(years=set(), races=set()))
    for lv, rows in list(geo_rows.items()) + [('institution', [r for rs in ent_rows.values() for r in rs])]:
        for r in rows:
            c = cov[(r['indicator_id'], lv)]; c['years'].add(r['year']); c['races'].add(r['race_group'])
            c['n'] = c.get('n', 0) + 1; c['nsup'] = c.get('nsup', 0) + (1 if r.get('suppressed') else 0)
    summary = {f'{k[0]}|{k[1]}': dict(first=min(v['years']), last=max(v['years']), years=sorted(v['years']), races=sorted(v['races']), n=v['n'], nsup=v['nsup']) for k, v in cov.items()}
    json.dump(dict(files=manifest, coverage=summary, timings=timings, hd_fixes=ic.HD_FIXES, meas={k: {kk: vv for kk, vv in v.items()} for k, v in MEAS.items()}), open(os.path.join(STAGE, 'ipeds_run_' + '_'.join(fams)[:60] + '.json'), 'w'), indent=1, default=list)
    print(json.dumps(manifest, indent=1))
    print('rows', {lv: len(r) for lv, r in geo_rows.items()}, 'entity', sum(len(r) for r in ent_rows.values()))
