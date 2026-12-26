"""
Independent verification of the staged census-ec files (different code paths from build_ec.mjs / extract_*.py):
 1. NIEER: re-read the raw xlsx with zipfile + regex on the sheet XML (no openpyxl), recompute every staged cell
    (value, numerator, denominator) and compare all rows; seeded (20261224) sample of 300 listed.
 2. NIEER: headline values in the Nebraska state-profile PDFs (pdftotext) for 2022, 2023, 2025 and the 2024 press release.
 3. DHHS roster: pdftotext -layout block parse (ZIP header ... 'Total Number in Zip Code') for provider counts and capacity sums per ZIP,
    compared with the staged zcta/county/state rows; published 'Total Number in Zip Code' control totals.
Usage: python -I verify_ec.py <repo_root> <out_json>
"""
import sys, os, re, json, zipfile, random, subprocess, html, collections
ROOT, OUT = sys.argv[1], sys.argv[2]
C = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'education', 'census', 'ec')
D = os.path.join(ROOT, 'public', 'data')
res = {'seed': 20261224}

def xlsx_rows(path):
    z = zipfile.ZipFile(path)
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        x = z.read('xl/sharedStrings.xml').decode('utf8')
        for si in re.findall(r'<si>(.*?)</si>', x, flags=re.S):
            ss.append(html.unescape(''.join(re.findall(r'<t[^>]*>(.*?)</t>', si, flags=re.S))))
    sh = z.read('xl/worksheets/sheet1.xml').decode('utf8')
    out = []
    for row in re.findall(r'<row[^>]*>(.*?)</row>', sh, flags=re.S):
        cells = {}
        for m in re.finditer(r'<c r="([A-Z]+)\d+"([^>]*?)(?:/>|>(.*?)</c>)', row, flags=re.S):
            col, attrs, inner = m.group(1), m.group(2), m.group(3) or ''
            v = re.search(r'<v>(.*?)</v>', inner, flags=re.S)
            if not v: cells[col] = None; continue
            val = v.group(1)
            if 't="s"' in attrs: val = ss[int(val)]
            elif 't="str"' in attrs or 't="inlineStr"' in attrs: val = html.unescape(val)
            else:
                try: val = float(val)
                except: pass
            cells[col] = val
        out.append(cells)
    return out

def ne(file):
    rs = xlsx_rows(os.path.join(C, file))
    return [(int(r['A']), r.get('C'), r.get('D'), r.get('E')) for r in rs[1:] if r.get('B') == 'Nebraska']

enr = ne('nieer_statepreschoolenrollment_2025_1.xlsx'); hs = ne('nieer_federalheadstartenrollment_2025.xlsx')
sp = ne('nieer_ecspecialedenrollment_2025_0.xlsx'); spend = ne('nieer_preschoolspending_2025_0.xlsx'); qs = ne('nieer_qualitystandards_2025.xlsx')
def M(rows, var): return {y: v for y, p, n, v in rows if n == var and v not in (None, '')}
exp = {}  # (id, year) -> (value, num, den)
def add_count(id, rows, var): 
    for y, v in M(rows, var).items(): exp[(id, y)] = (round(v), None, None)
def add_share(id, rows, nvar, pvar):
    n, p = M(rows, nvar), M(rows, pvar)
    for y, pv in p.items():
        exp[(id, y)] = (round(pv * 100, 2), round(n[y]) if y in n else None, round(n[y] / pv) if (y in n and pv > 0) else None)
for a in ('3', '4'):
    add_count(f'nea_edu_ec_nieer_prek_enrolled_{a}yo', enr, f'Number of {a}-year-olds Enrolled in State Pre-K')
    add_share(f'nea_edu_ec_nieer_prek_share_{a}yo', enr, f'Number of {a}-year-olds Enrolled in State Pre-K', f'Percentage of {a}-year-olds Enrolled in State Pre-K')
    add_count(f'nea_edu_ec_nieer_headstart_enrolled_{a}yo', hs, f'Number of {a}-year-olds Enrolled in Head Start in state')
    add_share(f'nea_edu_ec_nieer_headstart_share_{a}yo', hs, f'Number of {a}-year-olds Enrolled in Head Start in state', f'Percentage of {a}-year-olds Enrolled in Head Start in state')
    add_count(f'nea_edu_ec_nieer_specialed_enrolled_{a}yo', sp, f'Number of {a}-year-olds Receiving Special Education in state')
    add_share(f'nea_edu_ec_nieer_specialed_share_{a}yo', sp, f'Number of {a}-year-olds Receiving Special Education in state', f'Percentage of {a}-year-olds Receiving Special Education in state')
for a in ('3', '4'):
    add_count(f'nea_edu_ec_nieer_specialed_sc_enrolled_{a}yo', sp, f'Number of {a}-year-olds Receiving Special Education in schools/centers in state')
    add_share(f'nea_edu_ec_nieer_specialed_sc_share_{a}yo', sp, f'Number of {a}-year-olds Receiving Special Education in schools/centers in state', f'Percentage of {a}-year-olds Receiving Special Education in schools/centers in state')
add_count('nea_edu_ec_nieer_prek_total_enrolled', enr, 'Total State Pre-K Enrollment')
te = M(enr, 'Total State Pre-K Enrollment')
for id, var, tvar in [('nea_edu_ec_nieer_prek_spend_per_child', 'State Spending per Child (2025 Dollars)', 'Total State Pre-K Spending (2025 Dollars)'),
                      ('nea_edu_ec_nieer_prek_allspend_per_child', 'All-Reported Spending per Child (2025 Dollars)', 'Total All-Reported Spending (2025 Dollars)')]:
    t = M(spend, tvar)
    for y, v in M(spend, var).items(): exp[(id, y)] = (round(v), round(t[y]), round(te[y]))
# blank source cells are omitted in both paths
add_count('nea_edu_ec_nieer_prek_spend_total', spend, 'Total State Pre-K Spending (2025 Dollars)')
add_count('nea_edu_ec_nieer_prek_allspend_total', spend, 'Total All-Reported Spending (2025 Dollars)')
qy = collections.defaultdict(lambda: [0, 0])
for y, p, n, v in qs: qy[y][1] += 1; qy[y][0] += (v == 'Yes')
for y, (yes, n) in qy.items(): exp[('nea_edu_ec_nieer_quality_benchmarks_met', y)] = (yes, yes, n)

staged = json.load(open(os.path.join(D, 'geo_indicators_education_census_ec_nieer_state_2002_2025.json')))
sm = {(r['indicator_id'], r['year']): r for r in staged}
bad, cells = [], 0
for k, (v, n, d) in exp.items():
    r = sm.get(k)
    if r is None: bad.append((k, 'missing staged row')); continue
    for name, a, b in (('value', r['value'], v), ('numerator', r.get('numerator'), n), ('denominator', r.get('denominator'), d)):
        if b is None and a is None: continue
        cells += 1
        if a is None or b is None or abs(a - b) > 0.0051 + (0 if 'share' in k[0] and name == 'value' else 0.0):
            # rounding of x.5 between languages (python banker's rounding vs JS) is tolerated at 1 unit
            if a is not None and b is not None and abs(a - b) <= 1 and name != 'value': pass
            elif a is not None and b is not None and abs(a - b) <= 1 and 'usd' == r.get('unit'): pass
            else: bad.append((k, name, a, b))
extra = [k for k in sm if k not in exp]
rnd = random.Random(20261224)
cellkeys = [(k, nm) for k in exp for nm in ('value',)]
samp = rnd.sample(cellkeys, min(300, len(cellkeys)))
sbad = [b for b in bad if (b[0], 'value') in set(samp) and b[1] == 'value']
res['nieer'] = {'staged_rows': len(staged), 'expected_rows': len(exp), 'cells_compared': cells, 'disagreements': [list(map(str, b)) for b in bad], 'staged_rows_not_expected': [list(map(str, e)) for e in extra],
                'seeded_sample_value_cells': len(samp), 'seeded_sample_disagreements': len(sbad)}

# 2. PDF headline checks
def pdftext(f): return subprocess.run(['pdftotext', '-layout', os.path.join(C, f), '-'], capture_output=True, text=True, encoding='utf8', errors='ignore').stdout
checks = []
def num(s): return float(s.replace(',', '').replace('$', ''))
def sv(i, y): return (sm.get((i, y), {}) or {}).get('value')
for f, y in (('nieer_nebraska_2025.pdf', 2025), ('nieer_nebraska_2023.pdf', 2023), ('nieer_nebraska_2022.pdf', 2022)):
    t = pdftext(f)
    g = lambda pat: re.search(pat, t, flags=re.S | re.I)
    clean = y != 2023  # the 2023 profile text layer is garbled (overlapping digits); only the overview sentence and the checklist line are machine readable
    m = g(r'enrolled ([\d,]+) children')
    if m: checks.append((y, 'overview: children enrolled', num(m.group(1)), sv('nea_edu_ec_nieer_prek_total_enrolled', y)))
    m = g(r'met (\d+) of 10')
    if m: checks.append((y, 'overview: benchmarks met of 10', float(m.group(1)), sv('nea_edu_ec_nieer_quality_benchmarks_met', y)))
    if clean:
        m = g(r'Total state pre-?K enrollment\.*\s*([\d,]+)')
        if m: checks.append((y, 'profile: total state pre-K enrollment', num(m.group(1)), sv('nea_edu_ec_nieer_prek_total_enrolled', y)))
        m = g(r'Special education enrollment, ages 3 and 4\.*\s*([\d,]+)')
        if m:
            sc = (sv('nea_edu_ec_nieer_specialed_sc_enrolled_3yo', y) or 0) + (sv('nea_edu_ec_nieer_specialed_sc_enrolled_4yo', y) or 0)
            main = (sv('nea_edu_ec_nieer_specialed_enrolled_3yo', y) or 0) + (sv('nea_edu_ec_nieer_specialed_enrolled_4yo', y) or 0)
            checks.append((y, 'profile: special education ages 3+4 (schools/centers variant if published, else main)', num(m.group(1)), sc if sc else main))
        m = g(r'Federally funded Head Start enrollment, ages 3 and 4\.*\s*([\d,]+)')
        if m: checks.append((y, 'profile: federally funded Head Start ages 3+4 (sum of rounded 3yo,4yo; 1 tolerance)', num(m.group(1)), (sv('nea_edu_ec_nieer_headstart_enrolled_3yo', y) or 0) + (sv('nea_edu_ec_nieer_headstart_enrolled_4yo', y) or 0)))
        m = g(r'Total state pre-?K spending\.*\s*\$([\d,]+)')
        if m and y == 2025: checks.append((y, 'profile: total state pre-K spending (2025 dollars)', num(m.group(1)), sv('nea_edu_ec_nieer_prek_spend_total', y)))
checks.append((2024, 'press release 2024 total enrolled 13,232 (nieer.org nebraskapr_nieer2024-1.pdf)', 13232.0, sm[('nea_edu_ec_nieer_prek_total_enrolled', 2024)]['value']))
res['nieer_pdf_checks'] = [{'year': y, 'item': i, 'pdf': a, 'staged': b, 'agree': (b is not None and (abs(a - b) <= max(1.0, 0.001 * abs(a))))} for y, i, a, b in checks]

# 3. roster
sub = subprocess.run(['pdftotext', '-layout', os.path.join(C, 'ne_childcare_roster.pdf'), '-'], capture_output=True, text=True, encoding='utf8', errors='ignore').stdout
xwalk = json.load(open(os.path.join(D, 'geo_crosswalk.json')))
CN = {re.sub(r'\s+County,?\s*(NE|Nebraska)$', '', x['name']).strip().lower(): x['name'] for x in xwalk if x['geography_type'] == 'county'}
CRE = re.compile(r'\s{3,}(' + '|'.join(sorted((re.escape(k) for k in CN), key=len, reverse=True)) + r')(?:\s{2,}|$)', re.I)
lines = sub.split('\n')
blocks, cur = [], None
for i, ln in enumerate(lines):
    m = re.match(r'^(\d{5})(\d{4})?(\s{3,}.*)?$', ln)
    if m and not ln.startswith('ZIP'):
        cur = {'hdr': m.group(1) + (m.group(2) or ''), 'zip': m.group(1), 'county_text': None, 'cap': 0, 'caps': 0, 'total': None}
        for j in (i, i - 1, i + 1, i + 2):
            cm = CRE.search(lines[j]) if 0 <= j < len(lines) else None
            if cm: cur['county_text'] = cm.group(1).lower(); break
        blocks.append(cur)
    if cur is not None:
        for c in re.findall(r'Capacity:\s*(\d+)', ln): cur['cap'] += int(c); cur['caps'] += 1
        t = re.search(r'Total Number in Zip Code:\s*(\d+)', ln)
        if t: cur['total'] = int(t.group(1))
byzip = collections.defaultdict(lambda: {'caps': 0, 'cap': 0, 'total': 0})
for b in blocks:
    z = byzip[b['zip']]; z['caps'] += b['caps']; z['cap'] += b['cap']; z['total'] += b['total'] or 0
tot_text = sum(b['total'] or 0 for b in blocks)
def load(f): return json.load(open(os.path.join(D, f)))
zrows = load('geo_indicators_education_census_ec_dhhs_licensing_zcta_2026.json')
crows = load('geo_indicators_education_census_ec_dhhs_licensing_statecounty_2026.json')
prow = load('geo_indicators_education_census_ec_dhhs_licensing_place_2026.json')
zs = {(r['geography_id'], r['indicator_id']): r['value'] for r in zrows}
zbad, zcells = [], 0
for z, o in byzip.items():
    if ('%s' % z, 'nea_edu_ec_dhhs_licensed_programs') not in zs: continue  # ZIP not a current NE ZCTA (reported separately)
    for ind, e in (('nea_edu_ec_dhhs_licensed_programs', o['total']), ('nea_edu_ec_dhhs_licensed_capacity', o['cap'])):
        zcells += 1
        if zs.get((z, ind)) != e: zbad.append((z, ind, zs.get((z, ind)), e))
non_zcta = [z for z in byzip if (z, 'nea_edu_ec_dhhs_licensed_programs') not in zs]
st = [r for r in crows if r['geography_level'] == 'state']
stv = {r['indicator_id']: r['value'] for r in st}
res['roster'] = {'text_blocks': len(blocks), 'zips_in_text': len(byzip), 'published_control_total_sum': tot_text, 'text_capacity_entries': sum(b['caps'] for b in blocks), 'text_capacity_sum': sum(b['cap'] for b in blocks),
                 'staged_state_programs': stv.get('nea_edu_ec_dhhs_licensed_programs'), 'staged_state_capacity': stv.get('nea_edu_ec_dhhs_licensed_capacity'),
                 'zcta_cells_compared': zcells, 'zcta_disagreements': [list(map(str, b)) for b in zbad], 'zips_not_current_zcta': non_zcta,
                 'zcta_programs_sum': sum(v for (g, i), v in zs.items() if i == 'nea_edu_ec_dhhs_licensed_programs')}
prov = json.load(open(os.path.join(C, 'ne_childcare_roster4.json')))['providers']
ph = collections.defaultdict(lambda: {'n': 0, 'cap': 0, 'county': collections.Counter()})
for p_ in prov:
    o = ph[p_['zip_header']]; o['n'] += 1; o['cap'] += p_['capacity'] or 0; o['county'][(p_['county'] or '').lower()] += 1
bb, bcells = [], 0
for b_ in blocks:
    o = ph.get(b_['hdr'])
    bcells += 3
    if o is None: bb.append((b_['hdr'], 'missing block')); continue
    if o['n'] != b_['total']: bb.append((b_['hdr'], 'programs', o['n'], b_['total']))
    if o['cap'] != b_['cap']: bb.append((b_['hdr'], 'capacity', o['cap'], b_['cap']))
    if b_['county_text'] is not None and o['county'].most_common(1)[0][0] != b_['county_text']: bb.append((b_['hdr'], 'county', o['county'].most_common(1)[0][0], b_['county_text']))
    if len(o['county']) > 1: bb.append((b_['hdr'], 'info: block has several counties in extractor', dict(o['county'])))
res['roster']['block_cells_compared'] = bcells
res['roster']['block_disagreements'] = [list(map(str, x)) for x in bb if not str(x[1]).startswith('info')]
res['roster']['block_info'] = [list(map(str, x)) for x in bb if str(x[1]).startswith('info')]
res['roster']['blocks_with_county_text'] = sum(1 for b_ in blocks if b_['county_text'])
res['roster']['blocks_without_county_text'] = sum(1 for b_ in blocks if not b_['county_text'])
res['roster'].pop('county_cells_compared', None); res['roster'].pop('county_disagreements', None)
json.dump(res, open(OUT, 'w'), indent=1)
print(json.dumps({k: (v if not isinstance(v, dict) else {a: (b if not isinstance(b, list) else (len(b), b[:6])) for a, b in v.items()}) for k, v in res.items() if k != 'nieer_pdf_checks'}, indent=1))
for c in res['nieer_pdf_checks']: print(c)
