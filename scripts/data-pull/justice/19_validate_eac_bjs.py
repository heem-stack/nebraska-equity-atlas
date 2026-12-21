"""Spot-checks for the EAC EAVS and BJS files: values re-read from the raw downloaded files with a separate parse (regex / pandas-free), plus a fresh Census PEP call for BJS rate denominators."""
import sys, re, glob, csv, json, random
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
random.seed(11); out = {'checks': [], 'fail': 0}
def rec(name, ok, **k):
    out['checks'].append({'check': name, 'ok': bool(ok), **k}); out['fail'] += (not ok); print(('ok  ' if ok else 'FAIL'), name, k)
eac = json.loads((OUT / 'geo_indicators_civic_eac_eavs_county_2016_2024.json').read_text(encoding='utf8'))
idx = {(r['indicator_id'], r['geography_id'], r['year']): r for r in eac}
files = {2016: 'y2016/x', 2018: 'y2018', 2020: 'y2020/x', 2022: 'y2022/x', 2024: 'y2024/x'}
for y, d in files.items():
    fp = glob.glob(str(CACHE / 'eac' / d / '*.csv'))[0]
    txt = open(fp, encoding='latin-1').read().splitlines()
    hdr = next(csv.reader([txt[0]])); iA = hdr.index('A1a'); iF = hdr.index('F1a')
    iS = hdr.index('State_Abbr') if 'State_Abbr' in hdr else hdr.index('State')
    ne = [r for r in csv.reader(txt[1:]) if len(r) == len(hdr) and r[iS].strip().upper() == 'NE']
    for r in random.sample(ne, 5):
        g = '31' + r[0][2:5]; a, f = float(r[iA]), float(r[iF])
        got = idx[('nea_civ_eac_turnout_of_registered_pct', g, y)]['value']
        rec('eac_turnout', abs(got - round(f / a * 100, 2)) < 0.011, year=y, county=g, file=got, raw=round(f / a * 100, 2))
    tot_f = sum(float(r[iF]) for r in ne); tot_a = sum(float(r[iA]) for r in ne)
    rec('eac_state_sum', abs(idx[('nea_civ_eac_voters_count', '31', y)]['value'] - tot_f) < 1 and abs(idx[('nea_civ_eac_registered_voters_count', '31', y)]['value'] - tot_a) < 1, year=y, voters=tot_f, registered=tot_a, counties=len(ne))
bjs = json.loads((OUT / 'geo_indicators_criminal_justice_bjs_state_2018_2024.json').read_text(encoding='utf8'))
bi = {(r['indicator_id'], r['race_group'], r['raceth_label'], r['year']): r for r in bjs}
def raw_ne(path):
    for l in open(path, encoding='latin-1'):
        if re.match(r'^,?"?Nebraska', l): return [x.replace(',', '') for x in re.findall(r'"([^"]*)"|([^,]*)(?:,|$)', l) and [a or b for a, b in re.findall(r'"([^"]*)"|([^,]*)(?:,|$)', l)]]
for y, f, ib, ii in [(2023, 'p23st/p23stat01.csv', 2, 2), (2022, 'p22/p22stat01.csv', 2, 2), (2020, 'p20/p20stat02.csv', 2, 2)]:
    row = raw_ne(CACHE / 'bjs' / f); nums = [x for x in row if re.fullmatch(r'\d+', x)]
    rec('bjs_prisoners_total_and_black', int(nums[0]) == bi[('nea_cj_bjs_prisoners_count', 'all', 'All', y)]['value'] and int(nums[2]) == bi[('nea_cj_bjs_prisoners_count', 'black', 'Black', y)]['value'], year=y, raw_total=nums[0], raw_black=nums[2])
for y, f, lab in [(2023, 'ppus23/ppus23at10.csv', 'probation'), (2023, 'ppus23/ppus23at13.csv', 'parole'), (2022, 'ppus22/ppus22at09.csv', 'probation'), (2021, 'ppus21/ppus21at13.csv', 'parole')]:
    row = raw_ne(CACHE / 'bjs' / f); nums = [x for x in row if re.fullmatch(r'\d+', x)]
    v = bi[(f'nea_cj_bjs_{lab}_count', 'black', 'Black', y)]['value']
    rec('bjs_' + lab + '_black', str(v) in nums, year=y, file=v, raw_row=nums[:9])
# fresh PEP denominator for Black NH 2023 and 2019 -> rate
ck = key('CENSUS_API_KEY')
r = get('https://api.census.gov/data/2025/pep/charv', params={'get': 'POP', 'YEAR': '2023', 'MONTH': '7', 'AGE': '0000', 'SEX': '0', 'HISP': '1', 'POPGROUP': '004', 'for': 'state:31'}, secret_param=('key', ck), cache=False, timeout=60)
pop = int(r[1][0]); got = bi[('nea_cj_bjs_prisoners_rate_per100k', 'black', 'Black', 2023)]['value']
rec('bjs_rate_black_2023', abs(got - round(1695 / pop * 1e5, 1)) < 0.11, file=got, fresh_pop=pop)
r = get('https://api.census.gov/data/2019/pep/charagegroups', params={'get': 'POP', 'HISP': '1', 'AGEGROUP': '0', 'RACE': '2', 'DATE_CODE': '12', 'for': 'state:31'}, secret_param=('key', ck), cache=False, timeout=60)
pop = int(r[1][0]); got = bi[('nea_cj_bjs_prisoners_rate_per100k', 'black', 'Black', 2019)]['value']
rec('bjs_rate_black_2019', abs(got - round(1559 / pop * 1e5, 1)) < 0.11, file=got, fresh_pop=pop)
(MANIFEST_DIR / 'justice_validation_eac_bjs.json').write_text(json.dumps(out, indent=1), encoding='utf8')
print('total', len(out['checks']), 'fail', out['fail'])
