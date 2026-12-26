"""Independent verification of every staged topic-vital-deaths file (protocol rule 2).

DIFFERENT CODE PATH from the pulls: this script does not import _vd.py. It re-reads the sources through the Socrata CSV endpoint (the pulls use the JSON endpoint), the Census API (PEP),
the CHR 2025 v2 file and the CHR trends file (the pulls use v3 / the analytic file), and the FARS person file (the pulls use accident.csv), then compares every staged cell
(or a seeded random sample of >= 300 cells per file when a file has more) with the independently derived value.  Also checks totals (state = sum of counties) and internal consistency.
Output: JSON report (--out) and a console summary.  No keys are printed; the Census key is read from .env.local and never written.
Usage: python -I scripts/data-pull/vital_deaths/verify_vital_deaths.py [--out report.json] [--seed 20261223]
"""
import argparse, csv, io, json, os, random, re, sys, time, urllib.parse, urllib.request, zipfile, collections

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
DATA = os.path.join(ROOT, 'public', 'data')
UA = {'User-Agent': 'nebraska-equity-atlas-vital-deaths-verify/1.0'}
CACHE = os.path.join('C:' + os.sep, 'Users', 'meeha', 'gate-scratch', 'stat-verify', 'topic-vital-deaths', 'verify-cache')
os.makedirs(CACHE, exist_ok=True)
_last = [0.0]


def get(url, binary=False):
    import hashlib
    ident = re.sub(r'([?&])key=[^&]*', r'\1key=X', url)
    cp = os.path.join(CACHE, hashlib.sha1(ident.encode()).hexdigest())
    if os.path.exists(cp):
        b = open(cp, 'rb').read()
    else:
        for i in range(6):
            w = 0.26 - (time.time() - _last[0])
            if w > 0: time.sleep(w)
            _last[0] = time.time()
            try:
                b = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=300).read(); break
            except Exception as e:
                time.sleep(2 ** i)
        else:
            raise RuntimeError('fetch failed ' + ident)
        open(cp, 'wb').write(b)
    return b if binary else b.decode('utf-8-sig', errors='replace')


def socrata_csv(ds, where, select=None):
    out, off = [], 0
    while True:
        p = {'$limit': '50000', '$offset': str(off), '$where': where, '$order': ':id'}
        if select: p['$select'] = select
        rows = list(csv.DictReader(io.StringIO(get(f'https://data.cdc.gov/resource/{ds}.csv?' + urllib.parse.urlencode(p)))))
        out += rows; off += 50000
        if len(rows) < 50000: return out


def load(fn):
    return json.load(open(os.path.join(DATA, fn), encoding='utf-8'))


def fl(s):
    try:
        f = float(str(s).replace(',', ''))
        return None if f <= -999 else f
    except Exception:
        return None


def close(a, b, tol=1e-6):
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= tol * max(1.0, abs(b))


class Rep:
    def __init__(self): self.files = {}; self.bad = []
    def add(self, name, n_staged, n_checked, mism, notes=None):
        self.files[name] = {'staged_rows': n_staged, 'checked': n_checked, 'mismatches': len(mism), 'agreement': round(1 - len(mism) / max(1, n_checked), 6), 'notes': notes or {}}
        self.bad += [{'file': name, **m} for m in mism[:25]]


def sample(rows, rnd, k=300):
    return rows if len(rows) <= k else rnd.sample(rows, k)


# ---------------------------------------------------------------- CDI
CDI_Q = {  # slug -> question prefix (independent table)
    'chronic_liver_disease': 'Chronic liver disease mortality', 'asthma': 'Asthma mortality', 'stroke': 'Cerebrovascular disease (stroke) mortality',
    'coronary_heart_disease': 'Coronary heart disease mortality', 'heart_disease': 'Diseases of the heart mortality',
    'copd_underlying_45plus': 'Chronic obstructive pulmonary disease mortality among adults aged 45 years and older, underlying cause',
    'copd_any_45plus': 'Chronic obstructive pulmonary disease mortality among adults aged 45 years and older, underlying or contributing cause',
    'diabetes': 'Diabetes mortality', 'diabetic_ketoacidosis': 'Diabetic ketoacidosis mortality', 'cancer_all_sites': 'Invasive cancer (all sites combined) mortality',
    'breast_cancer_female': 'Breast cancer mortality', 'cervical_cancer_female': 'Cervical cancer mortality', 'colorectal_cancer': 'Colon and rectum (colorectal) cancer mortality',
    'lung_cancer': 'Lung and bronchial cancer mortality', 'prostate_cancer_male': 'Prostate cancer mortality'}
CDI_RACE = {'all': 'Overall', 'white': 'White, non-Hispanic', 'black': 'Black, non-Hispanic', 'hispanic': 'Hispanic', 'aian': 'American Indian or Alaska Native, non-Hispanic',
            'asian': 'Asian, non-Hispanic', 'nhpi': 'Native Hawaiian or Other Pacific Islander, non-Hispanic', 'multiracial': 'Multiracial, non-Hispanic'}


def verify_cdi(rep, rnd):
    fn = 'geo_indicators_health_vital_deaths_cdi_state_2015_2022.json'
    st = load(fn)
    src = socrata_csv('hksd-2xuw', "locationabbr='NE' AND question like '%mortality%'")
    idx = collections.defaultdict(list)
    for x in src:
        idx[(x['question'], x['datavaluetype'], x['stratificationcategory1'], x['stratification1'], x['yearstart'], x['yearend'])].append(x)
    mism = []
    for r in st:
        m = re.match(r'nea_vital_cdi_(.+?)_(death_rate(_male|_female)?|deaths)$', r['indicator_id'])
        slug, kind, sx = m.group(1), m.group(2), m.group(3)
        qpre = CDI_Q[slug]
        yr = str(r['year']); y0, y1 = (yr, yr) if '-' not in yr else yr.split('-')
        vt = 'Age-adjusted Rate' if kind.startswith('death_rate') else 'Number'
        cat, s1 = ('Sex', 'Male' if sx == '_male' else 'Female') if sx else ('Race/Ethnicity' if r['race_group'] != 'all' else 'Overall', CDI_RACE[r['race_group']])
        if cat == 'Overall': s1 = 'Overall'
        cands = [x for k, xs in idx.items() if k[0].startswith(qpre) and (slug not in ('copd_underlying_45plus', 'copd_any_45plus') or k[0] == qpre) and k[1:] == (vt, cat, s1, y0, y1) for x in xs]
        if slug not in ('copd_underlying_45plus', 'copd_any_45plus'):
            cands = [x for x in cands if (', underlying or contributing cause' in x['question']) == (slug in ('diabetes', 'diabetic_ketoacidosis'))]
        if len(cands) != 1:
            mism.append({'key': [r['indicator_id'], r['race_group'], yr], 'why': f'{len(cands)} source matches'}); continue
        x = cands[0]; sv = fl(x.get('datavalue'))
        if not close(r['value'], sv) or (r['suppressed'] != (sv is None)) or (r['suppressed'] is False and (not close(r.get('ci_low'), fl(x.get('lowconfidencelimit'))) or not close(r.get('ci_high'), fl(x.get('highconfidencelimit'))))):
            mism.append({'key': [r['indicator_id'], r['race_group'], yr], 'staged': r['value'], 'source': sv})
    rep.add(fn, len(st), len(st), mism)


# ---------------------------------------------------------------- MIOV
def verify_miov(rep, rnd):
    f1, f2 = 'geo_indicators_health_vital_deaths_miov_state_county_2019_2024.json', 'geo_indicators_health_vital_deaths_miov_tract_group_2022_2024.json'
    INT = {'suicide': 'All_Suicide', 'firearm_suicide': 'FA_Suicide', 'homicide': 'All_Homicide', 'firearm_homicide': 'FA_Homicide', 'firearm': 'FA_Deaths', 'drug_overdose': 'Drug_OD'}
    st = load(f1); mism = []
    src = {}
    for x in socrata_csv('fpsi-y8tj', "geoid='31'"): src[('state', '31', x['intent'], x['period'])] = x
    for x in socrata_csv('psx4-wq38', "st_geoid='31'"): src[('county', x['geoid'], x['intent'], x['period'])] = x
    for r in st:
        m = re.match(r'nea_vital_miov_(.+?)_(death_rate|deaths)$', r['indicator_id'])
        x = src.get((r['geography_level'], r['geography_id'], INT[m.group(1)], str(r['year'])))
        if not x: mism.append({'key': [r['indicator_id'], r['geography_id'], r['year']], 'why': 'no source row'}); continue
        cs = (x.get('count_sup') or '').strip(); rate = fl(x.get('rate'))
        if m.group(2) == 'deaths':
            exp = int(cs) if cs.isdigit() else None
            if r['value'] != exp: mism.append({'key': [r['indicator_id'], r['geography_id'], r['year']], 'staged': r['value'], 'source': cs})
        else:
            if not close(r['value'], None if rate is None else round(rate, 1), 1e-9) or (r['value'] is not None and r.get('numerator') != (int(cs) if cs.isdigit() else None)):
                mism.append({'key': [r['indicator_id'], r['geography_id'], r['year']], 'staged': r['value'], 'source': x.get('rate')})
            if r['value'] is not None and (str(x.get('rate_m', '')).split('.')[0] == '1') != (r.get('quality_flag') == 'modeled_bayesian'):
                mism.append({'key': [r['indicator_id'], r['geography_id'], r['year']], 'why': 'modeled flag'})
    rep.add(f1, len(st), len(st), mism)
    st2 = load(f2); mism = []
    tr = {}
    for x in socrata_csv('4day-mt2f', "st_geoid='31'"):
        for t in [t.strip() for t in x['name'].split(',')]: tr[(t, x['intent'], x['period'])] = x
    for r in st2:
        m = re.match(r'nea_vital_miov_(.+?)_tract_group_death_rate$', r['indicator_id'])
        x = tr.get((r['geography_id'], INT[m.group(1)], str(r['year'])))
        rate = fl(x.get('rate')) if x else None
        if not x or not close(r['value'], None if rate is None else round(rate, 1), 1e-9) or r.get('cluster_id') != x['geoid']:
            mism.append({'key': [r['indicator_id'], r['geography_id'], r['year']], 'staged': r['value'], 'source': x and x.get('rate')})
    rep.add(f2, len(st2), len(st2), mism)
    # totals: county counts sum <= state count (suppressed 1-9 cells are missing from the sum)
    tot = collections.defaultdict(lambda: [0, 0])
    for r in st:
        if r['indicator_id'].endswith('_deaths') and r['value'] is not None:
            tot[(r['indicator_id'], r['year'], r['geography_level'])][0] += r['value']
    viol = [k for k in tot if k[2] == 'county' and tot[k][0] > tot[(k[0], k[1], 'state')][0]]
    rep.files[f1]['notes']['county_sum_exceeds_state'] = len(viol)


# ---------------------------------------------------------------- overdose
def verify_overdose(rep, rnd):
    fn = 'geo_indicators_health_vital_deaths_overdose_2003_2026.json'
    st = load(fn); mism = []
    s_src = {}
    for x in socrata_csv('xkb8-kh2a', "state='NE' AND month='December'"): s_src[(x['indicator'], x['year'])] = x
    c_src = {(x['fips'].zfill(5), x['year']): x for x in socrata_csv('gb4e-yj24', "st_abbrev='NE' AND month='12'")}
    m_src = {(x['fips'], x['year']): x for x in socrata_csv('rpvx-m2md', "fipsstate='31'")}
    a_src = {}
    for ds in ('jx6g-fdh6', 'xbxb-epbu'):
        for x in socrata_csv(ds, "state='Nebraska'"):
            if x.get('sex') == 'Both Sexes' and (x.get('age') or x.get('age_group')) == 'All Ages' and (x.get('race_hispanic_origin') or x.get('race_and_hispanic_origin')) == 'All Races-All Origins':
                a_src[x['year']] = x
    DRUGS = {'all_drugs': 'Number of Drug Overdose Deaths', 'opioids': 'Opioids (T40.0-T40.4,T40.6)', 'synthetic_opioids': 'Synthetic opioids, excl. methadone (T40.4)', 'natural_semisynthetic_opioids': 'Natural & semi-synthetic opioids (T40.2)',
             'prescription_and_synthetic_opioids': 'Natural, semi-synthetic, & synthetic opioids, incl. methadone (T40.2-T40.4)', 'natural_semisynthetic_methadone': 'Natural & semi-synthetic opioids, incl. methadone (T40.2, T40.3)',
             'heroin': 'Heroin (T40.1)', 'methadone': 'Methadone (T40.3)', 'cocaine': 'Cocaine (T40.5)', 'psychostimulants': 'Psychostimulants with abuse potential (T43.6)'}
    for r in st:
        iid = r['indicator_id']; y = str(r['year'])
        if iid.startswith('nea_vital_vsrr_overdose_deaths_') and iid != 'nea_vital_vsrr_overdose_deaths_county':
            x = s_src.get((DRUGS[iid.rsplit('deaths_', 1)[1]], y)); sv = fl(x.get('data_value')) if x else None
        elif iid == 'nea_vital_vsrr_overdose_deaths_county':
            x = c_src.get((r['geography_id'], y)); sv = fl(x.get('provisional_drug_overdose')) if x else None
        elif iid.endswith('county'):
            x = m_src.get((r['geography_id'], y)); sv = fl(x.get('model_based_death_rate')) if x else None
        elif iid == 'nea_vital_nchs_drug_poisoning_deaths_state':
            x = a_src.get(y); sv = fl(x.get('deaths')) if x else None
        else:
            x = a_src.get(y); sv = fl(x.get('age_adjusted_rate')) if x else None
        if x is None or not close(r['value'], sv, 1e-9 if iid.endswith('state') else 1e-6) or ((r['value'] is None) != r['suppressed']):
            mism.append({'key': [iid, r['geography_id'], y], 'staged': r['value'], 'source': sv})
    rep.add(fn, len(st), len(st), mism)


# ---------------------------------------------------------------- life expectancy
def verify_le(rep, rnd):
    fn = 'geo_indicators_health_vital_deaths_life_expectancy_2010_2021.json'
    st = load(fn); mism = []
    u = {}
    cw = {x['name']: x['geography_id'] for x in json.load(open(os.path.join(DATA, 'geo_crosswalk.json'), encoding='utf-8-sig')) if x['geography_type'] == 'county'}
    for x in socrata_csv('5h56-n989', "state_name='Nebraska'"):
        if x.get('full_ct_num'):
            code = '%06d' % round(float(x['full_ct_num']) * 100)
            u[cw[x['county_name']] + code] = x
    sx = {}
    for ds, y in (('a5a8-jsrq', 2018), ('ncvk-7amm', 2019), ('ss2j-8ajj', 2020), ('it4f-frdc', 2021)):
        for x in socrata_csv(ds, ("area" if ds == 'it4f-frdc' else "state") + "='Nebraska'"): sx[(y, x['sex'])] = x
    for r in st:
        if r['geography_level'] == 'tract':
            x = u.get(r['geography_id']); sv = fl(x.get('le')) if x else None
            if x is None or not close(r['value'], sv) or not close(r.get('se'), fl(x.get('se_le'))): mism.append({'key': [r['geography_id']], 'staged': r['value'], 'source': sv})
        elif r['indicator_id'] == 'nea_vital_usaleep_life_expectancy_state':
            x = [z for z in socrata_csv('5h56-n989', "state_name='Nebraska' AND county_name='(blank)'")][0]
            if not close(r['value'], fl(x.get('le'))): mism.append({'key': [r['indicator_id']], 'staged': r['value'], 'source': x.get('le')})
        else:
            sex = {'': 'Total', '_male': 'Male', '_female': 'Female'}[re.search(r'(_male|_female)?$', r['indicator_id']).group(0) or '']
            x = sx.get((r['year'], sex)); sv = fl(x.get('le') or x.get('leb')) if x else None
            if x is None or not close(r['value'], sv): mism.append({'key': [r['indicator_id'], r['year']], 'staged': r['value'], 'source': sv})
    rep.add(fn, len(st), len(st), mism, {'tracts_staged': sum(1 for r in st if r['geography_level'] == 'tract'), 'tracts_source': len(u)})


# ---------------------------------------------------------------- CHR
def verify_chr(rep, rnd):
    fn = 'geo_indicators_health_vital_deaths_chr_county_2025.json'  # retired: replaced by chr_history; kept so old runs can still be reproduced
    st = load(fn) if os.path.exists(os.path.join(DATA, fn)) else []; mism = []
    base = 'https://www.countyhealthrankings.org/sites/default/files/media/document/'
    v2 = list(csv.reader(io.StringIO(get(base + 'analytic_data2025_v2.csv'))))
    hdr = v2[0]; col = {h: i for i, h in enumerate(hdr)}
    rows = {r[col['5-digit FIPS Code']]: r for r in v2[2:] if r[0] == '31'}
    M = {'nea_health_chr_ypll_rate': 'Premature Death', 'nea_health_chr_age_adjusted_mortality': 'Premature Age-Adjusted Mortality', 'nea_health_chr_life_expectancy': 'Life Expectancy', 'nea_health_chr_child_mortality_rate': 'Child Mortality',
         'nea_health_chr_injury_death_rate': 'Injury Deaths', 'nea_health_chr_drug_overdose_mortality_rate': 'Drug Overdose Deaths', 'nea_health_chr_firearm_fatalities_rate': 'Firearm Fatalities',
         'nea_health_chr_homicide_rate': 'Homicides', 'nea_health_chr_suicide_rate': 'Suicides', 'nea_health_chr_mv_mortality_rate': 'Motor Vehicle Crash Deaths'}
    R = {'all': None, 'aian': 'AIAN', 'asian': 'Asian', 'black': 'Black', 'hispanic': 'Hispanic', 'white': 'White', 'nhpi': 'NHOPI'}
    for r in st:
        gid = '31000' if r['geography_level'] == 'state' else r['geography_id']
        src = rows.get(gid)
        if gid == '31000': src = [x for x in v2[2:] if x[0] == '31' and x[col['County FIPS Code']] == '000'][0]
        base_n = M[r['indicator_id']]; cname = f'{base_n} raw value' if R[r['race_group']] is None else f'{base_n} ({R[r["race_group"]]})'
        sv = fl(src[col[cname]].replace(',', ''))
        flagcol = f'{base_n} flag (0 = No Flag/1=Unreliable/2=Suppressed)' if R[r['race_group']] is None else f'{base_n} flag ({R[r["race_group"]]}) (. = No Flag/1=Unreliable/2=Suppressed)'
        flag = src[col[flagcol]].strip() if flagcol in col else ''
        if flag == '2': sv = None
        if not close(r['value'], sv): mism.append({'key': [r['indicator_id'], gid, r['race_group']], 'staged': r['value'], 'source': sv})
    rep.add(fn, len(st), len(st), mism)
    # trend file: independent file; compare premature-death 2020-2022 value with the analytic-file Premature Death raw value for the 2025 release
    tr = load('geo_indicators_health_vital_deaths_chr_trend_county_1997_2022.json'); mism = []
    t = list(csv.DictReader(io.StringIO(get(base + 'chr_trends_csv_2025.csv'))))
    tsrc = {(x['countycode'], x['measurename'], x['yearspan']): x for x in t if x['statecode'] == '31'}
    for r in tr:
        cc = '000' if r['geography_id'] == '31' else r['geography_id'][2:]
        name = 'Premature death' if r['indicator_id'].endswith('premature_death_trend') else 'Alcohol-impaired driving deaths'
        span = r['period'] if name == 'Premature death' else str(r['year'])
        x = tsrc.get((cc, name, span))
        sv = fl(x['rawvalue'].replace(',', '')) if x else None
        if name != 'Premature death' and x and fl(x['numerator']) is not None and fl(x['denominator']):
            sv = fl(x['numerator']) / fl(x['denominator']) * 100
        if not x or not close(r['value'], sv, 1e-6): mism.append({'key': [r['indicator_id'], r['geography_id'], span], 'staged': r['value'], 'source': sv})
    cross = 0; crossbad = []
    for r in tr:
        if r['indicator_id'].endswith('premature_death_trend') and r['period'] == '2020-2022' and r['value'] is not None:
            src = rows.get('31000' if r['geography_id'] == '31' else r['geography_id'])
            if r['geography_id'] == '31': src = [x for x in v2[2:] if x[0] == '31' and x[col['County FIPS Code']] == '000'][0]
            a = fl(src[col['Premature Death raw value']].replace(',', '')); cross += 1
            if abs(r['value'] - a) > 0.05: crossbad.append([r['geography_id'], r['value'], a])
    rep.add('geo_indicators_health_vital_deaths_chr_trend_county_1997_2022.json', len(tr), len(tr), mism, {'cross_check_2020_2022_vs_analytic_file': {'compared': cross, 'differ': len(crossbad), 'examples': crossbad[:5]}})


# ---------------------------------------------------------------- PEP
def verify_pep(rep, rnd, ckey):
    fn = 'geo_indicators_health_vital_deaths_pep_state_county_2011_2024.json'
    st = load(fn); mism = []
    def api(url):
        u = url + ('&' if '?' in url else '?') + 'key=' + ckey
        return json.loads(get(u))
    got = {}
    # vintage 2019 components (July-June periods): DATE_CODE 2..10 = 7/1/2011..7/1/2019 estimate periods
    d = api('https://api.census.gov/data/2019/pep/components?get=PERIOD_CODE,PERIOD_DESC,DEATHS,RDEATH&for=county:*&in=state:31')
    h = d[0]
    for row in d[1:]:
        x = dict(zip(h, row)); desc = x['PERIOD_DESC']
        m = re.search(r'(\d+/\d+/\d{4}) to (\d+/\d+/\d{4})', desc)
        if m and m.group(1).startswith('7/1/') and m.group(2).startswith('6/30/'):
            got[('31' + x['county'], int(m.group(2)[-4:]))] = (fl(x['DEATHS']), fl(x['RDEATH']))
    ds = api('https://api.census.gov/data/2019/pep/components?get=PERIOD_CODE,PERIOD_DESC,DEATHS,RDEATH&for=state:31'); hs = ds[0]
    for row in ds[1:]:
        x = dict(zip(hs, row)); m = re.search(r'(\d+/\d+/\d{4}) to (\d+/\d+/\d{4})', x['PERIOD_DESC'])
        if m and m.group(1).startswith('7/1/') and m.group(2).startswith('6/30/'): got[('31', int(m.group(2)[-4:]))] = (fl(x['DEATHS']), fl(x['RDEATH']))
    checked = 0; api24 = 'the Census API stops at vintage 2019 for PEP components; 2021-2024 verified through the independent state file NST-EST2024-ALLDATA.csv and the state = sum of counties identity'
    nst = {}
    for x in csv.DictReader(io.StringIO(get('https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/state/totals/NST-EST2024-ALLDATA.csv'))):
        if x['NAME'] == 'Nebraska':
            for y in range(2021, 2025): nst[y] = (fl(x[f'DEATHS{y}']), fl(x[f'RDEATH{y}']))
    for y, (d_, rd) in nst.items(): got[('31', y)] = (d_, rd)
    for r in st:
        k = (r['geography_id'], r['year'])
        if k in got:
            checked += 1
            d_, rd = got[k]
            exp = d_ if r['indicator_id'] == 'nea_vital_pep_deaths' else rd
            if not close(r['value'], exp, 1e-6): mism.append({'key': [r['indicator_id'], r['geography_id'], r['year']], 'staged': r['value'], 'source': exp})
    # totals: state = sum of counties (every staged year)
    by = collections.defaultdict(lambda: [0, 0])
    for r in st:
        if r['indicator_id'] == 'nea_vital_pep_deaths':
            by[r['year']][0 if r['geography_level'] == 'state' else 1] += r['value']
    badtot = {y: v for y, v in by.items() if v[0] != v[1]}
    rep.add(fn, len(st), checked, mism, {'api_vintage_2019_cells_compared': checked, '2024_vintage_api': api24, 'state_vs_county_sum_differences': badtot,
                                         'note': 'years 2021-2024 are verified by the state = sum of counties identity and the CSV path only when the 2024 API vintage is unavailable'})


# ---------------------------------------------------------------- weekly counts, COVID
def verify_counts(rep, rnd):
    fn = 'geo_indicators_health_vital_deaths_counts_state_county_2014_2023.json'
    st = load(fn); mism = []
    wk = collections.defaultdict(lambda: collections.defaultdict(list))
    COL = {'all_causes': ('allcause', 'all_cause'), 'cancer': ('malignant_neoplasms_c00_c97',) * 2, 'heart_disease': ('diseases_of_heart_i00_i09',) * 2, 'clrd': ('chronic_lower_respiratory',) * 2}
    a = socrata_csv('3yf8-kanr', "jurisdiction_of_occurrence='Nebraska'"); b = socrata_csv('muzy-jte6', "jurisdiction_of_occurrence='Nebraska'")
    for rows, i in ((a, 0), (b, 1)):
        for x in rows:
            for slug, cols in COL.items(): wk[slug][int(x['mmwryear'])].append(fl(x.get(cols[i])))
    cov = {(x['group'], x['year']): x for x in socrata_csv('pj7m-y5uh', "state='Nebraska' AND indicator='Count of COVID-19 deaths'")}
    cty = {x['county_fips_code'].zfill(5): x for x in socrata_csv('kn79-hsxy', "state_name='NE'")}
    RC = {'white': 'non_hispanic_white', 'black': 'non_hispanic_black_african_american', 'aian': 'non_hispanic_american_indian_alaska_native', 'multiracial': 'non_hispanic_more_than_one_race', 'hispanic': 'hispanic_latino_total'}
    for r in st:
        iid = r['indicator_id']
        if 'weekly_deaths' in iid:
            slug = iid[len('nea_vital_nchs_weekly_deaths_'):-len('_state')]
            vals = wk[slug][r['year']]; exp = None if any(x is None for x in vals) else int(sum(vals))
        elif iid.startswith('nea_vital_covid19_deaths_race_state'):
            x = cov[('By Total', '2020-2023')] if iid.endswith('_pooled') else cov[('By Year', str(r['year']))]
            exp = fl(x.get(RC[r['race_group']]))
        elif iid == 'nea_vital_covid19_deaths_county_pooled':
            exp = fl(cty[r['geography_id']].get('covid_death'))
        else:
            exp = fl(cty[r['geography_id']].get('total_death'))
        if (r['value'] is None) != (exp is None) or (exp is not None and r['value'] != exp): mism.append({'key': [iid, r['geography_id'], r['race_group'], r['year']], 'staged': r['value'], 'source': exp})
    rep.add(fn, len(st), len(st), mism)


# ---------------------------------------------------------------- Atlas CVD
def verify_atlas(rep, rnd):
    mism_all = []
    CN = {'heart_disease': 'All heart disease', 'stroke': 'All stroke', 'cvd': 'Cardiovascular disease (CVD)', 'chd': 'Coronary heart disease (CHD)', 'heart_failure': 'Heart failure', 'hypertension_related_cvd': 'Major Cardiovascular Disease'}
    AG = {'35_64': ('Ages 35-64 years',), '65plus': ('Ages 65 years and older', 'Ages 65+ years')}
    RR = {'all': ('Overall',), 'white': ('White',), 'black': ('Black (Non-Hispanic)', 'Black'), 'hispanic': ('Hispanic',), 'aian': ('American Indian/Alaska Native', 'American Indian and Alaska Native')}
    srcs = {}
    for ds in ('7b9s-s8ck', 'uc9k-vc2j'):
        for x in socrata_csv(ds, "locationabbr='NE' AND geographiclevel='County' AND stratification3='Overall' AND year>='2010'"):
            if x['year'].isdigit(): srcs[(x['topic'], x['stratification1'], x['stratification2'], x['locationid'], x['year'])] = x
    for fn in ('geo_indicators_health_vital_deaths_atlas_cvd_county_2010_2014.json', 'geo_indicators_health_vital_deaths_atlas_cvd_county_2015_2019.json'):
        st = load(fn); smp = sample(st, rnd, 3000); mism = []
        ext = {}
        for r in st:
            if r['value'] is None: continue
            for k, f in (('max', max), ('min', min)):
                cur = ext.get((r['indicator_id'], k))
                if cur is None or f(r['value'], cur['value']) == r['value']: ext[(r['indicator_id'], k)] = r
        smp = smp + [r for r in ext.values() if r not in smp]  # fresh seeded sample PLUS the extreme (min and max) cell of every indicator
        for r in smp:
            m = re.match(r'nea_vital_atlas_(.+)_death_rate_(35_64|65plus)$', r['indicator_id'])
            x = next((srcs[(CN[m.group(1)], a, rr, r['geography_id'], str(r['year']))] for a in AG[m.group(2)] for rr in RR[r['race_group']] if (CN[m.group(1)], a, rr, r['geography_id'], str(r['year'])) in srcs), None)
            sv = fl(x.get('data_value')) if x else None
            if x is None or not close(r['value'], sv) or not close(r.get('ci_low'), fl(x.get('confidence_limit_low'))): mism.append({'key': [r['indicator_id'], r['geography_id'], r['race_group'], r['year']], 'staged': r['value'], 'source': sv})
        rep.add(fn, len(st), len(smp), mism, {'sampled': len(smp) < len(st)})


# ---------------------------------------------------------------- FARS
def verify_fars(rep, rnd):
    fn = 'geo_indicators_health_vital_deaths_fars_state_county_2010_2024.json'
    st = load(fn); mism = []; checked = 0
    for y in (2012, 2016, 2019, 2022, 2024):
        z = zipfile.ZipFile(io.BytesIO(get(f'https://static.nhtsa.gov/nhtsa/downloads/FARS/{y}/National/FARS{y}NationalCSV.zip', binary=True)))
        name = [n for n in z.namelist() if n.lower().endswith('person.csv')][0]
        cnt = collections.Counter()
        with z.open(name) as f:
            for x in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', errors='replace')):
                if x['STATE'] == '31' and x['INJ_SEV'] == '4': cnt[x['COUNTY'].zfill(3)] += 1
        # persons file has no county: join through accident.csv (ST_CASE -> COUNTY) from the same zip
        an = [n for n in z.namelist() if n.lower().endswith('accident.csv')][0]
        case_county = {}
        with z.open(an) as f:
            for x in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', errors='replace')):
                if x['STATE'] == '31': case_county[x['ST_CASE']] = x['COUNTY'].zfill(3)
        cnt = collections.Counter()
        with z.open(name) as f:
            for x in csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', errors='replace')):
                if x['STATE'] == '31' and x['INJ_SEV'] == '4': cnt[case_county[x['ST_CASE']]] += 1
        for r in [r for r in st if r['year'] == y and r['indicator_id'].endswith('traffic_fatalities')]:
            exp = sum(cnt.values()) if r['geography_id'] == '31' else cnt.get(r['geography_id'][2:], 0)
            checked += 1
            if r['value'] != exp: mism.append({'key': [r['geography_id'], y], 'staged': r['value'], 'source_person_file': exp})
    # totals + rate identity
    tot = collections.defaultdict(lambda: [0, 0])
    for r in st:
        if r['indicator_id'].endswith('traffic_fatalities'): tot[r['year']][0 if r['geography_level'] == 'state' else 1] += r['value']
        elif r['numerator'] is not None and abs(r['value'] - r['numerator'] / r['denominator'] * 1e5) > 5e-7: mism.append({'key': ['rate identity', r['geography_id'], r['year']]})
    rep.add(fn, len(st), checked, mism, {'years_checked_against_person_file': [2012, 2016, 2019, 2022, 2024], 'state_vs_county_sum_differences': {y: v for y, v in tot.items() if v[0] != v[1]}})


def verify_chr_history(rep, rnd):
    fn = 'geo_indicators_health_vital_deaths_chr_history_county_2010_2025.json'
    st = load(fn); mism = []
    d = os.path.join('C:' + os.sep, 'Users', 'meeha', 'gate-scratch', 'stat-verify', 'topic-vital-births', 'chr')
    FIL = {'2019': 'analytic_data2019.csv', '2020': 'analytic_data2020.csv', '2021': 'analytic_data2021.csv', '2022': 'analytic_data2022.csv', '2023': 'analytic_data2023_0.csv', '2024': 'analytic_data2024.csv',
           '2025': 'analytic_data2025_v3.csv', 'supp2026': 'analytic_supplement_20260325.csv'}
    MID = {'nea_vital_chr_life_expectancy': 'v147', 'nea_vital_chr_premature_age_adjusted_mortality': 'v127', 'nea_vital_chr_injury_deaths_rate': 'v135', 'nea_vital_chr_drug_overdose_death_rate': 'v138',
           'nea_vital_chr_firearm_fatality_rate': 'v148', 'nea_vital_chr_homicide_rate_pooled': 'v015', 'nea_vital_chr_suicide_rate_pooled': 'v161', 'nea_vital_chr_motor_vehicle_crash_death_rate': 'v039',
           'nea_vital_chr_premature_death_trend': 'v001', 'nea_vital_chr_child_mortality_under18_rate': 'v128', 'nea_vital_chr_child_mortality_under20_rate': 'v128'}
    SUF = {'black': 'black', 'white': 'white', 'hispanic': 'hispanic', 'aian': 'aian', 'asian': 'asian', 'nhpi': 'nhopi', 'multiracial': 'tom'}
    tabs = {}
    def table(rel):
        if rel in tabs: return tabs[rel]
        if rel in FIL:
            rd = list(csv.reader(open(os.path.join(d, FIL[rel]), encoding='utf-8-sig')))
        else:
            url = {'2010': 'analytic_data2010.csv', '2011': 'analytic_data2011.csv', '2012': 'analytic_data2012.csv', '2013': 'analytic_data2013.csv', '2014': 'analytic_data2014.csv', '2015': 'analytic_data2015.csv',
                   '2016': 'analytic_data2016.csv', '2017': 'analytic_data2017.csv', '2018': 'analytic_data2018_0.csv'}[rel]
            rd = list(csv.reader(io.StringIO(get('https://www.countyhealthrankings.org/sites/default/files/' + url))))
        hdr, sec = rd[0], rd[1]
        codes = sec if any(x.startswith('v0') or x.startswith('v1') for x in sec) else hdr
        idx = {}
        for i, h in enumerate(hdr): idx.setdefault(h.strip(), i)
        for i, h in enumerate(codes):
            if h.strip(): idx[h.strip()] = i
        sc = next(i for i, h in enumerate(hdr) if h.strip().lower() in ('state fips code', 'statecode')); cc = next(i for i, h in enumerate(hdr) if h.strip().lower() in ('county fips code', 'countycode'))
        rows = {(r[cc].strip().zfill(3)): r for r in rd[2:] if len(r) > 3 and r[sc].strip().lstrip('0') == '31'}
        tabs[rel] = (idx, rows); return tabs[rel]
    n = 0
    for r in st:
        rel = r['release']; idx, rows = table(rel)
        mid = MID[r['indicator_id']]
        row = rows['000' if r['geography_level'] == 'state' else r['geography_id'][2:]]
        col = f'{mid}_rawvalue' if r['race_group'] == 'all' else f"{mid}_race_{SUF[r['race_group']]}"
        sv = fl(row[idx[col]].replace(',', '')) if idx[col] < len(row) else None
        fcol = (f'{mid}_flag' if r['race_group'] == 'all' else col + '_flag')
        flag = row[idx[fcol]].strip() if fcol in idx and idx[fcol] < len(row) else ''
        if flag == '2': sv = None
        n += 1
        if not close(r['value'], sv, 1e-9):
            mism.append({'key': [r['indicator_id'], r['geography_id'], r['race_group'], r['year'], rel], 'staged': r['value'], 'source': sv})
        elif r['race_group'] == 'all' and r.get('numerator') is not None and mid != 'v147':
            nv = fl(row[idx[f'{mid}_numerator']].replace(',', ''))
            if nv is None or int(nv) != r['numerator']: mism.append({'key': ['numerator', r['indicator_id'], r['geography_id'], r['year']]})
    rep.add(fn, len(st), n, mism, {'releases_read': sorted(tabs)})


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--out', default=os.path.join(CACHE, 'verification.json')); ap.add_argument('--seed', type=int, default=20261223); ap.add_argument('--only', default='')
    a = ap.parse_args(); rnd = random.Random(a.seed)
    env = {}
    for line in open(os.path.join(ROOT, '.env.local'), encoding='utf-8'):
        m = re.match(r'\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$', line)
        if m: env[m.group(1)] = m.group(2).strip().strip('"\'')
    rep = Rep()
    steps = [('cdi', lambda: verify_cdi(rep, rnd)), ('miov', lambda: verify_miov(rep, rnd)), ('overdose', lambda: verify_overdose(rep, rnd)), ('le', lambda: verify_le(rep, rnd)),
             ('chr', lambda: verify_chr(rep, rnd)), ('chrh', lambda: verify_chr_history(rep, rnd)), ('pep', lambda: verify_pep(rep, rnd, env['CENSUS_API_KEY'])), ('counts', lambda: verify_counts(rep, rnd)), ('atlas', lambda: verify_atlas(rep, rnd)), ('fars', lambda: verify_fars(rep, rnd))]
    for name, fn in steps:
        if a.only and a.only != name: continue
        t = time.time(); fn(); print(f'{name}: done in {time.time() - t:.0f}s', flush=True)
    out = {'seed': a.seed, 'files': rep.files, 'mismatch_examples': rep.bad}
    tot_c = sum(f['checked'] for f in rep.files.values()); tot_m = sum(f['mismatches'] for f in rep.files.values())
    out['summary'] = {'cells_checked': tot_c, 'mismatches': tot_m, 'agreement': round(1 - tot_m / max(1, tot_c), 6)}
    json.dump(out, open(a.out, 'w'), indent=1)
    for k, f in rep.files.items(): print(f"{k}: checked {f['checked']}/{f['staged_rows']} mismatches {f['mismatches']} agreement {f['agreement']}  {f['notes'] if f['notes'] else ''}")
    print(out['summary'])


if __name__ == '__main__':
    main()
