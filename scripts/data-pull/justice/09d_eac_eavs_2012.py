"""[2012 variant of 09b: NVRA xlsx + Election Day Survey xls sections]  EAC Election Administration and Voting Survey (EAVS) public-release files 2016-2024 -> Nebraska counties (+ state sum).
Source: https://www.eac.gov/research-and-data/datasets-codebooks-and-surveys (bulk CSV downloads, keyless; cached under .cache/justice/eac/).
Variables (codebook-verified for 2018/2020/2024; 2016/2022 by consistent magnitudes): A1a total registered; F1a total participating voters; C1a mail ballots transmitted; C1b mail ballots returned; E1a provisional ballots cast.
EAVS is a jurisdiction survey with NO race dimension -> race_group 'all' only (no race cut exists in the source; CPS covers race at state level).
Negative codes (-88 not available, -99/-999999 etc.) -> suppressed (api_no_estimate), never zero-filled. Turnout = F1a / A1a (registered, not CVAP).
Output: geo_indicators_civic_eac_eavs_county_2016_2024.json"""
import sys, csv, glob, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
PULLED = now_iso(); EAC = CACHE / 'eac'
import openpyxl, xlrd
FILES = {2012: None}
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')
def num(x):
    try: v = float(str(x).strip())
    except Exception: return None
    return None if v < 0 else v                      # EAVS negative codes = not available / not applicable
data = {}
MAP = {'QA1a': 'A1a', 'QF1a': 'F1a', 'QC1a': 'C1a', 'QC1b': 'C1b', 'QE1a': 'E1a'}
Y12 = EAC / 'y2012'
def rows_xls(path):
    ws = xlrd.open_workbook(str(path), on_demand=True).sheet_by_index(0); h = [str(c) for c in ws.row_values(0)]
    for r in range(1, ws.nrows): yield dict(zip(h, ws.row_values(r)))
def rows_xlsx(path):
    it = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0].iter_rows(values_only=True); h = [str(c) for c in next(it)]
    for r in it: yield dict(zip(h, r))
for rows_, cols in ((rows_xlsx(Y12 / 'nvra.xlsx'), ('QA1a',)), (rows_xls(Y12 / 'eds2' / 'Section F.xls'), ('QF1a',)), (rows_xls(Y12 / 'eds1' / 'Section C.xls'), ('QC1a', 'QC1b')), (rows_xls(Y12 / 'eds1' / 'Section E.xls'), ('QE1a',))):
    for d in rows_:
        if str(d.get('State')).upper() != 'NE': continue
        g = '31' + str(d['FIPSCode'])[2:5]
        tgt = data.setdefault((2012, g), {})
        for c in cols: tgt[MAP[c]] = num(d.get(c))
IND = {  # id: (label, unit, direction note, fn)
    'nea_civ_eac_registered_voters_count': ('Registered voters (EAC EAVS, all races)', 'count'),
    'nea_civ_eac_voters_count': ('Voters who participated in the November general election (EAC EAVS, all races)', 'count'),
    'nea_civ_eac_turnout_of_registered_pct': ('Turnout: participating voters as a share of registered voters (EAC EAVS, all races)', 'percent'),
    'nea_civ_eac_mail_ballots_returned_pct': ('Mail ballots returned as a share of mail ballots sent (EAC EAVS, all races)', 'percent'),
    'nea_civ_eac_provisional_ballots_count': ('Provisional ballots cast (EAC EAVS, all races)', 'count')}
def vals(d):
    if d is None: return {k: (None, None) for k in IND}
    a, f, c1a, c1b, e = d['A1a'], d['F1a'], d['C1a'], d['C1b'], d['E1a']
    t = (round(f / a * 100, 2) if a and f is not None and f <= a else None); t_why = None if t is not None or not a or f is None else 'high_moe'
    m = (round(c1b / c1a * 100, 2) if c1a and c1b is not None and c1b <= c1a else None)
    return {'nea_civ_eac_registered_voters_count': (a, None), 'nea_civ_eac_voters_count': (f, None), 'nea_civ_eac_turnout_of_registered_pct': (t, t_why),
            'nea_civ_eac_mail_ballots_returned_pct': (m, None), 'nea_civ_eac_provisional_ballots_count': (e, None)}
rows = []; REG = {}
def emit(y, gid, name, level, v, why, ind, extra=None):
    lab, unit = IND[ind]
    REG[ind] = {'label': lab, 'domain': 'civic', 'unit': unit, 'source': 'EAC EAVS public release (bulk CSV)', 'pulled_at': PULLED, 'race_definitions': {'all': 'all_voters_no_race_dimension'}}
    r = {'indicator_id': ind, 'indicator': lab, 'domain': 'civic', 'geo_type': level, 'geography_level': level, 'geography_id': gid, 'geography_name': name,
         'race_group': 'all', 'raceth_label': 'All', 'year': y, 'value': v if unit == 'count' and v is not None else v, 'unit': unit, 'suppressed': v is None, 'source': 'EAC EAVS'}
    if v is None: r['suppression_reason'] = why or 'api_no_estimate'; r['value'] = None
    if extra: r.update(extra)
    rows.append(r)
for y in FILES:
    present = {g: data.get((y, g)) for g in county_names}
    for g, name in county_names.items():
        for ind, (v, why) in vals(present[g]).items(): emit(y, g, name, 'county', v, why, ind)
    # state = sum of counties; only when every county reported the needed numbers
    def ssum(k): 
        xs = [present[g][k] if present[g] else None for g in county_names]
        return sum(xs) if all(x is not None for x in xs) else None
    sa, sf, s1a, s1b, se = ssum('A1a'), ssum('F1a'), ssum('C1a'), ssum('C1b'), ssum('E1a')
    sd = {'A1a': sa, 'F1a': sf, 'C1a': s1a, 'C1b': s1b, 'E1a': se}
    for ind, (v, why) in vals(sd if all(x is not None for x in (sa, sf)) else {'A1a': sa, 'F1a': sf, 'C1a': s1a, 'C1b': s1b, 'E1a': se}).items():
        emit(y, '31', 'Nebraska', 'state', v, why, ind, {'quality_flag': 'state_is_sum_of_93_county_jurisdictions'} if v is not None else None)
c = collections.Counter((r['indicator_id'], r['geography_id'], r['year']) for r in rows); assert not [k for k, v in c.items() if v > 1]
write_json('geo_indicators_civic_eac_eavs_county_2012.json', rows)
print(len(rows), 'rows;', sum(1 for r in rows if r['suppressed']), 'suppressed;', collections.Counter(r.get('suppression_reason') for r in rows))
print([(r['year'], r['value']) for r in rows if r['geography_id'] == '31' and r['indicator_id'] == 'nea_civ_eac_turnout_of_registered_pct'])
mp = MANIFEST_DIR / 'justice.json'; m = json.loads(mp.read_text(encoding='utf8'))
reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['eac_eavs_2012'] = {'source': 'EAC EAVS public-release CSV (A1a, F1a, C1a, C1b, E1a)', 'url': 'https://www.eac.gov/research-and-data/datasets-codebooks-and-surveys', 'years': [2012],
    'pulled_at': PULLED, 'files': ['geo_indicators_civic_eac_eavs_county_2012.json'], 'script': '09d_eac_eavs_2012.py',
    'known_limits': ['No race dimension in EAVS: race_group all only.', 'Turnout denominator = registered voters (not citizen voting-age pop); Nebraska has no inactive-voter category.', 'EAVS 2016 and 2022 variable meaning not codebook-verified (codebook PDF / not published); magnitudes consistent with 2018/2020/2024.',
                     'Jurisdictions = 93 counties; no sub-county geography is published.', 'Odd-year/other elections not covered.']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
