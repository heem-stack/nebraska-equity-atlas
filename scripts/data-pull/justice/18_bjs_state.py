"""BJS (public-domain federal statistics) Nebraska state-level corrections counts by race/Hispanic origin:
  * NPS prisoners under state jurisdiction, Dec 31 of 2018, 2019, 2020, 2022, 2023  (Prisoners in 20XX statistical tables, appendix race table) -- 2021 table not in the downloadable bundles, 2024 not yet published
  * Probation and parole populations by race, Dec 31 of 2021, 2022, 2023, 2024      (Probation and Parole in the United States, appendix 'selected characteristics')
Race: White/Black/Asian/AIAN/NHPI/2+ races = NON-Hispanic; Hispanic = any race; BJS probation/parole 'Other' = Asian+AIAN+NHPI+2+ combined (not divisible); Unknown is its own label.
Rates per 100,000 residents of the same race/ethnicity = count / Census PEP resident population (non-Hispanic race alone, ALL AGES; BJS's own rates use adults).  Counts and rates are separate ids.
'/' '~' '..' (not reported / not known) -> suppressed api_no_estimate; '<10' -> suppressed low_n.  Output: geo_indicators_criminal_justice_bjs_state_2018_2024.json"""
import sys, csv, re, collections, glob
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
import openpyxl
BJS = CACHE / 'bjs'; PULLED = now_iso(); ck = key('CENSUS_API_KEY')
def read(path):
    if str(path).endswith('.xlsx'):
        ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
        return [[('' if c is None else str(c)) for c in r] for r in ws.iter_rows(values_only=True)]
    return list(csv.reader(open(path, encoding='latin-1')))
def num(s):
    s = str(s).strip().replace(',', '')
    if re.fullmatch(r'-?\d+(\.0+)?', s): return int(float(s)), None
    if s.startswith('<'): return None, 'low_n'
    return None, 'api_no_estimate'             # '/', '~', '..', '' = not reported / not known
def ne_row(rows):
    hi = next(k for k, r in enumerate(rows) if any(c.strip() in ('Jurisdiction', 'State/federal') for c in r))
    ne = next(r for r in rows if any(c.strip().startswith('Nebraska') for c in r[:3]))
    return rows[hi], ne
PRIS = {2018: 'p18/p18at02.csv', 2019: 'p19/p19at02.csv', 2020: 'p20/p20stat02.csv', 2022: 'p22/p22stat01.csv', 2023: 'p23st/p23stat01.csv'}
PRN = {'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic', 'aian': 'American Indian', 'asian': 'Asian', 'nhpi': 'Native Hawaiian', 'multiracial': 'Two or more', 'other': 'Other', 'unknown': 'Unknown'}
data = {}   # (indicator_kind, year) -> {slug: (val, reason)}
for y, f in PRIS.items():
    h, ne = ne_row(read(BJS / f)); d = {}
    ti = next(i for i, c in enumerate(h) if c.strip() == 'Total'); d['all'] = num(ne[ti])
    for slug, nm in PRN.items():
        i = next(i for i, c in enumerate(h) if c.strip().startswith(nm)); d[slug] = num(ne[i])
    data[('prisoners', y)] = d
for kind, tmpl in (('probation', {2021: 'ppus21/ppus21at09.csv', 2022: 'ppus22/ppus22at09.csv', 2023: 'ppus23/ppus23at10.csv', 2024: 'ppus24/ppus24/ppus24at10.xlsx'}),
                   ('parole', {2021: 'ppus21/ppus21at13.csv', 2022: 'ppus22/ppus22at13.csv', 2023: 'ppus23/ppus23at13.csv', 2024: 'ppus24/ppus24/ppus24at13.xlsx'})):
    for y, f in tmpl.items():
        rows = read(BJS / f); h, ne = ne_row(rows); d = {}
        ti = next(i for i, c in enumerate(h) if 'population' in c.lower()); d['all'] = num(ne[ti])
        ri = {n: next(i for i, c in enumerate(h) if c.strip().startswith(n)) for n in ('White', 'Black', 'Hispanic', 'Other')}
        ui = next(i for i, c in enumerate(h) if i > ri['Other'] and c.strip().startswith('Unknown'))
        for slug, n in (('white', 'White'), ('black', 'Black'), ('hispanic', 'Hispanic'), ('other', 'Other')): d[slug] = num(ne[ri[n]])
        d['unknown'] = num(ne[ui]); data[(kind, y)] = d
# denominators: Census PEP non-Hispanic race alone + Hispanic any race, Nebraska, all ages
den = {}
R19 = {'1': 'white', '2': 'black', '3': 'aian', '4': 'asian', '5': 'nhpi', '6': 'multiracial'}
for hisp, tag in (('1', 'nh'), ('2', 'hisp')):
    rows = get('https://api.census.gov/data/2019/pep/charagegroups', params={'get': 'POP,RACE,DATE_CODE', 'HISP': hisp, 'AGEGROUP': '0', 'for': 'state:31'}, secret_param=('key', ck), timeout=120)
    ix = {h: i for i, h in enumerate(rows[0])}
    for r in rows[1:]:
        dc = int(r[ix['DATE_CODE']]); yr = 2007 + dc
        if yr not in (2018, 2019): continue
        if tag == 'nh' and r[ix['RACE']] in R19: den.setdefault(yr, {})[R19[r[ix['RACE']]]] = int(r[ix['POP']])
        if tag == 'hisp' and r[ix['RACE']] == '0': den.setdefault(yr, {})['hispanic'] = int(r[ix['POP']])
        if tag == 'nh' and r[ix['RACE']] == '0': den.setdefault(yr, {})['_nh_total'] = int(r[ix['POP']])
PG = {'002': 'white', '004': 'black', '006': 'aian', '012': 'asian', '050': 'nhpi', '102': 'multiracial'}
for yr in range(2020, 2025):
    for hisp in ('1', '2'):
        rows = get('https://api.census.gov/data/2025/pep/charv', params={'get': 'POP,POPGROUP,MONTH', 'YEAR': str(yr), 'AGE': '0000', 'SEX': '0', 'HISP': hisp, 'for': 'state:31'}, secret_param=('key', ck), timeout=120)
        ix = {h: i for i, h in enumerate(rows[0])}
        for r in rows[1:]:
            if r[ix['MONTH']] != '7': continue
            if hisp == '1' and r[ix['POPGROUP']] in PG: den.setdefault(yr, {})[PG[r[ix['POPGROUP']]]] = int(r[ix['POP']])
            if hisp == '2' and r[ix['POPGROUP']] == '001': den.setdefault(yr, {})['hispanic'] = int(r[ix['POP']])
            if hisp == '1' and r[ix['POPGROUP']] == '001': den.setdefault(yr, {})['_nh_total'] = int(r[ix['POP']])
for y in den: den[y]['all'] = den[y].get('_nh_total', 0) + den[y].get('hispanic', 0)
RL = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'),
      'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'), 'other': ('08', 'Other'), 'unknown': ('08', 'Unknown')}
KIND = {'prisoners': ('nea_cj_bjs_prisoners', 'Prisoners under state jurisdiction (BJS NPS), Dec 31'), 'probation': ('nea_cj_bjs_probation', 'Adults on probation (BJS APS), Dec 31'), 'parole': ('nea_cj_bjs_parole', 'Adults on parole (BJS APS), Dec 31')}
rows_out = []; REG = {}
def mk(ind, lab, unit, slug, y, v, reason, num_=None, den_=None, flag=None):
    code, rl = RL[slug]
    REG[ind] = {'label': lab, 'domain': 'criminal_justice', 'unit': unit, 'source': 'BJS statistical tables (NPS / Annual Probation and Parole Surveys)', 'pulled_at': PULLED, 'race_definitions': {}}
    r = {'indicator_id': ind, 'indicator': lab, 'domain': 'criminal_justice', 'geo_type': 'state', 'geography_level': 'state', 'geography_id': '31', 'geography_name': 'Nebraska',
         'race_group': 'other' if slug == 'unknown' else slug, 'raceth_label': rl, 'year': y, 'value': v, 'unit': unit, 'suppressed': v is None, 'source': 'BJS'}
    if num_ is not None: r['numerator'] = num_
    if den_ is not None: r['denominator'] = den_
    if flag: r['quality_flag'] = flag
    if v is None: r['suppression_reason'] = reason or 'api_no_estimate'
    rows_out.append(r)
for (kind, y), d in sorted(data.items()):
    pre, lab = KIND[kind]
    for slug, (v, why) in d.items():
        flag = 'race_non_hispanic_except_hispanic_group' + ('; other_includes_asian_aian_nhpi_multiracial_combined' if kind != 'prisoners' and slug == 'other' else '')
        mk(pre + '_count', lab + ' - count', 'count', slug, y, v, why, flag=flag)
        if slug in den.get(y, {}) and slug not in ('other', 'unknown') and y in den:
            pop = den[y][slug]
            rv = None if v is None else round(v / pop * 1e5, 1)
            mk(pre + '_rate_per100k', lab.replace(' (BJS', ' per 100,000 residents of the same race (BJS') , 'per_100k', slug, y, rv, why, num_=v, den_=pop,
               flag=flag + '; all_ages_denominator_not_adult_pop' + ('; small_count_lt20_unstable' if v is not None and v < 20 else ''))
c = collections.Counter((r['indicator_id'], r['race_group'], r['raceth_label'], r['year']) for r in rows_out); assert not [k for k, v in c.items() if v > 1], [k for k, v in c.items() if v > 1][:3]
write_json('geo_indicators_criminal_justice_bjs_state_2018_2024.json', rows_out)
print(len(rows_out), 'rows;', collections.Counter(r.get('suppression_reason') for r in rows_out))
print({(r['race_group'], r['year']): r['value'] for r in rows_out if r['indicator_id'] == 'nea_cj_bjs_prisoners_rate_per100k' and r['year'] in (2023,)})
mp = MANIFEST_DIR / 'justice.json'; m = json.loads(mp.read_text(encoding='utf8'))
reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['bjs_state'] = {'source': 'BJS Prisoners in 2018/2019/2020/2022/2023 appendix race tables; Probation and Parole in the US 2021-2024 selected characteristics', 'urls': ['https://bjs.ojp.gov/library/publications/prisoners-2023-statistical-tables', 'https://bjs.ojp.gov/library/publications/probation-and-parole-united-states-2023', 'https://bjs.ojp.gov/library/publications/probation-and-parole-united-states-2024'],
    'pulled_at': PULLED, 'files': ['geo_indicators_criminal_justice_bjs_state_2018_2024.json'], 'script': '18_bjs_state.py',
    'known_limits': ['State level only (no county/ZIP geography in BJS public tables).', 'Prisoners 2021 table is not in the published downloadable bundle; Prisoners in 2024 not yet published.', 'Probation/parole race groups are White/Black/Hispanic/Other(+Unknown) only.',
                     'Rates use all-age Census PEP populations; BJS official rates use adult populations.', 'Jail populations by race: BJS publishes only national tables; county ASJ/COJ microdata require a free NACJD/ICPSR login (see gap ledger).']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
