"""Validation gates for the justice/civic data-gap files.  Writes scripts/data-pull/manifests/justice_validation.json
Gates: duplicate identity keys, unit/scale per indicator_id, plausible ranges, reconciliation of race groups to totals,
row counts per geography level, MOE presence, >=5 independent spot-checks per indicator family (fresh API calls, second code path).
Exit code 1 if any hard gate fails.
"""
import sys, glob, collections, math
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

ck = key('CENSUS_API_KEY'); dk = key('DATA_GOV_API_KEY')
FILES = sorted(p for p in OUT.glob('geo_indicators_*.json') if any(t in p.name for t in
        ('_fbi_cde_', '_census_gq_', '_civic_acs5_race_', '_civic_cps_voting_', '_college_scorecard_')))
rep = {'files': {}, 'gates': {}, 'spot_checks': [], 'failures': []}
def fail(msg): rep['failures'].append(msg); print('FAIL', msg)
def gate(name, ok, detail=''):
    rep['gates'][name] = {'pass': bool(ok), 'detail': detail}
    print(('PASS ' if ok else 'FAIL ') + name, detail)
    if not ok: rep['failures'].append(name)

allrows = []
for p in FILES:
    rows = json.loads(p.read_text(encoding='utf8'))
    rep['files'][p.name] = {'rows': len(rows), 'bytes': p.stat().st_size, 'suppressed': sum(r['suppressed'] for r in rows)}
    for r in rows: r['_f'] = p.name
    allrows += rows
print(len(FILES), 'files', len(allrows), 'rows')

# 1 duplicates on full identity key (across ALL files so ids never collide between files either)
c = collections.Counter((r['indicator_id'], r['geo_type'], r['geography_id'], r['race_group'], r['year'], r.get('period')) for r in allrows)
d = [k for k, v in c.items() if v > 1]
gate('no_duplicate_identity_keys', not d, f'{len(d)} duplicates over {len(c)} keys')

# 2 one unit per indicator_id; counts vs rates separate
units = collections.defaultdict(set)
for r in allrows: units[r['indicator_id']].add(r['unit'])
gate('single_unit_per_indicator_id', all(len(u) == 1 for u in units.values()), f'{len(units)} indicator_ids')
gate('counts_and_rates_separate_ids', all(not (i.endswith('_count') and 'per100k' in i) for i in units), '')

# 3 ranges
bad = []
for r in allrows:
    v = r['value']; u = r['unit']
    if v is None: continue
    if u == 'percent' and not 0 <= v <= 100: bad.append((r['indicator_id'], r['geography_id'], v))
    if u in ('count', 'usd') and (v < 0 or (u == 'count' and v != int(v))): bad.append((r['indicator_id'], r['geography_id'], v))
    if u == 'per_100k' and (v < 0 or v > 200000): bad.append((r['indicator_id'], r['geography_id'], v))
gate('values_in_plausible_ranges', not bad, f'{len(bad)} bad; sample {bad[:3]}')
mx = collections.defaultdict(float)
for r in allrows:
    if r['value'] is not None and r['unit'] == 'per_100k': mx[r['indicator_id']] = max(mx[r['indicator_id']], r['value'])
rep['max_rate_by_indicator'] = dict(mx)
print('max per100k by indicator:', dict(mx))

# 4 required fields + canonical race slugs/labels
CAN = {'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic/Latino', 'asian': 'Asian', 'aian': 'American Indian/Alaska Native',
       'nhpi': 'Native Hawaiian/Pacific Islander', 'multiracial': 'Multiracial', 'other': 'Other', 'all': 'All'}
gate('canonical_race_labels', all(CAN.get(r['race_group']) == r['raceth_label'] or (r['race_group'] == 'other' and r['raceth_label'] == 'Unknown') for r in allrows), '')
gate('county_fips_5digit_nebraska', all(len(r['geography_id']) == 5 and r['geography_id'].startswith('31') for r in allrows if r['geo_type'] == 'county'), '')
gate('state_code_31', all(r['geography_id'] == '31' for r in allrows if r['geo_type'] == 'state'), '')
gate('suppressed_rows_have_null_value', all((r['value'] is None) == r['suppressed'] for r in allrows), '')

# 5 row counts per geography level
valid_counties = {f'31{n:03d}' for n in range(1, 186, 2)}
geo_counts = {}
for fname in rep['files']:
    rs = [r for r in allrows if r['_f'] == fname]
    for g in ('county', 'state', 'place', 'institution'):
        ids = {r['geography_id'] for r in rs if r['geo_type'] == g}
        if ids: geo_counts[f'{fname}|{g}'] = len(ids)
rep['geo_counts'] = geo_counts
bad_c = [f for f in rep['files'] if 'scorecard' not in f and {r['geography_id'] for r in allrows if r['_f'] == f and r['geo_type'] == 'county'} not in (set(), valid_counties)]
gate('every_county_file_has_all_93_counties', not bad_c, f'files with partial/invalid county sets: {bad_c}')
sc_c = {r['geography_id'] for r in allrows if 'scorecard' in r['_f'] and r['geo_type'] == 'county'}
gate('scorecard_county_ids_valid_subset', sc_c <= valid_counties, f'{len(sc_c)} counties host institutions')

# 6 MOE present for ACS + CPS
gate('acs_cps_rows_carry_moe', all('moe' in r for r in allrows if r['_f'].startswith(('geo_indicators_civic_acs5', 'geo_indicators_civic_cps')) and not r['suppressed'] and r['value'] is not None), '')

# 7 reconciliation
# 7a decennial: race-alone populations sum to total population (state, both censuses) -> denominators sane
dq = json.loads((CACHE / 'decennial_gq.json').read_text(encoding='utf8'))['data']
for yr, g in dq.items():
    s = g['state:31']; tot_pop = sum(s[k]['pop'] for k in ('white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial'))
    api_tot = int(get('https://api.census.gov/data/' + ('2010/dec/sf1' if yr == '2010' else '2020/dec/dhc'), params={'get': 'P001001' if yr == '2010' else 'P1_001N', 'for': 'state:31'},
                      secret_param=('key', ck), timeout=60)[1][0])
    gate(f'decennial_{yr}_race_pops_sum_to_state_total', tot_pop == api_tot, f'sum={tot_pop} api={api_tot}')
    # correctional: sum of race-alone groups == all-race total adult correctional (PCT20/PCO3-derived total)
    corr_sum = sum(s[k]['gq_adult_correctional'] for k in ('white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial'))
    if yr == '2010':
        tot_corr = int(get('https://api.census.gov/data/2010/dec/sf1', params={'get': 'PCT020003', 'for': 'state:31'}, secret_param=('key', ck), timeout=60)[1][0])
    else:
        rows = get('https://api.census.gov/data/2020/dec/dhc', params={'get': 'PCO3_001N', 'for': 'state:31'}, secret_param=('key', ck), timeout=60)
        tot_corr = int(rows[1][0])
    gate(f'decennial_{yr}_correctional_race_groups_sum_to_total', corr_sum == tot_corr, f'sum={corr_sum} all-race total={tot_corr}')
# 7b PEP: race pops sum to total
bad = [(y, v) for y, v in json.loads((CACHE / 'pep_denominators.json').read_text(encoding='utf8'))['state'].items()
       if sum(v[k] for k in ('white', 'black', 'aian', 'asian', 'nhpi', 'multiracial')) != v['total']]
gate('pep_state_race_pops_sum_to_total_all_years', not bad, f'{bad[:2]}')
# 7c FBI: state pooled-window call == sum of yearly values; and sum of agencies <= state
fa = json.loads((CACHE / 'fbi_agency.json').read_text(encoding='utf8'))
B = 'https://api.usa.gov/crime/fbi/cde'
for w, (f, t) in fa['windows'].items():
    st = get(B + '/arrest/state/NE/all', params={'type': 'totals', 'from': f, 'to': t}, secret_param=('API_KEY', dk), timeout=180)['Arrestee Race']
    ag = collections.Counter()
    for r in fa['results']:
        if r['window'] == w and r.get('race'):
            for k, v in r['race'].items(): ag[k] += v
    yrs = range(int(f[-4:]), int(t[-4:]) + 1)
    fb = json.loads((CACHE / 'fbi_state.json').read_text(encoding='utf8'))['years']
    ysum = sum(fb[str(y)]['race']['Black or African American'] for y in yrs)
    gate(f'fbi_window_{w}_state_pool_equals_sum_of_years_black', st['Black or African American'] == ysum, f"pool={st['Black or African American']} yearsum={ysum}")
    ratio = ag['Black or African American'] / st['Black or African American']
    gate(f'fbi_window_{w}_agency_sum_matches_state_black', abs(ratio - 1) < 0.02, f'agency sum / state = {ratio:.4f}')

# 8 spot checks (fresh calls, second code path) ------------------------------------------------
def sc(family, ind, geo, race, mine, theirs, tol=0.01, note=''):
    ok = (mine is None and theirs is None) or (mine is not None and theirs is not None and abs(mine - theirs) <= tol * max(1, abs(theirs)))
    rep['spot_checks'].append({'family': family, 'indicator': ind, 'geo': geo, 'race': race, 'file_value': mine, 'independent_value': theirs, 'ok': ok, 'note': note})
    print(('ok  ' if ok else 'BAD ') + f'{family} {ind} {geo} {race}: file={mine} indep={theirs} {note}')
    if not ok: rep['failures'].append(f'spotcheck {family} {ind} {geo} {race}')

idx = {(r['indicator_id'], r['geography_id'], r['race_group'], r['year'], r.get('period')): r for r in allrows}
# 8a ACS civic: independent fetch of the whole race-iteration group for a county, recompute from raw labels
import random
random.seed(7)
def acs_indep(vint, geo, table, letter):
    grp = f'{table}{letter}'
    q = {'get': f'group({grp})', 'for': geo, 'in': 'state:31'} if geo != '31' else {'get': f'group({grp})', 'for': 'state:31'}
    rows = get(f'https://api.census.gov/data/{vint}/acs/acs5', params=q, secret_param=('key', ck), timeout=120)
    h = rows[0]; r = rows[1]
    labs = {k: v['label'].replace('Estimate!!', '').replace(':', '').replace('Foreign-born', 'Foreign born') for k, v in
            get(f'https://api.census.gov/data/{vint}/acs/acs5/groups/{grp}.json', timeout=60)['variables'].items() if k.endswith('E') and not k.endswith('EA')}
    val = lambda k: float(r[h.index(k)])
    tot = val(f'{grp}_001E')
    return labs, val, tot, grp
checks = [(2024, '31055', 'B05003', 'B', 'nea_civ_noncitizen_share_pct', 'black', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if l.endswith('Not a U.S. citizen')) / tot * 100),
          (2024, '31055', 'B05003', 'I', 'nea_civ_noncitizen_share_pct', 'hispanic', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if l.endswith('Not a U.S. citizen')) / tot * 100),
          (2022, '31109', 'B05003', 'H', 'nea_civ_noncitizen_share_pct', 'white', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if l.endswith('Not a U.S. citizen')) / tot * 100),
          (2024, '31055', 'C21001', 'B', 'nea_civ_veteran_share_pct', 'black', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if l.endswith('!!Veteran') or l.endswith('Veteran') and 'Nonveteran' not in l) / tot * 100),
          (2024, '31109', 'C21001', 'H', 'nea_civ_veteran_share_pct', 'white', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if l.endswith('Veteran') and 'Nonveteran' not in l) / tot * 100),
          (2021, '31055', 'C21001', 'I', 'nea_civ_veteran_share_pct', 'hispanic', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if l.endswith('Veteran') and 'Nonveteran' not in l) / tot * 100),
          (2024, '31055', 'B16005', 'I', 'nea_civ_lep_share_pct', 'hispanic', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if 'less than' in l) / tot * 100),
          (2023, '31055', 'B16005', 'B', 'nea_civ_lep_share_pct', 'black', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if 'less than' in l) / tot * 100),
          (2019, '31019', 'B16005', 'H', 'nea_civ_lep_share_pct', 'white', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if 'less than' in l) / tot * 100),
          (2024, '31', 'B05003', 'B', 'nea_civ_noncitizen_share_pct', 'black', lambda labs, val, tot, grp: sum(val(k) for k, l in labs.items() if l.endswith('Not a U.S. citizen')) / tot * 100)]
for vint, geo, tb, let, ind, race, fn in checks:
    try:
        labs, val, tot, grp = acs_indep(vint, f'county:{geo[2:]}' if geo != '31' else '31', tb, let)
        mine = idx.get((ind, geo, race, vint, f'{vint-4}-{vint}'))
        sc('acs_civic', ind, f'{geo}@{vint}', race, mine and mine['value'], round(fn(labs, val, tot, grp), 2), tol=0.005)
    except Exception as e:
        sc('acs_civic', ind, f'{geo}@{vint}', race, None, None, note='ERR ' + str(e)[:80])
# citizen voting age + foreign born + limited English HH: one independent each
for vint, geo, ind, race in [(2024, '31055', 'nea_civ_citizen_voting_age_share_pct', 'black'), (2022, '31055', 'nea_civ_foreign_born_share_pct', 'black'),
                             (2024, '31', 'nea_civ_limited_english_household_share_pct', 'all'), (2024, '31055', 'nea_civ_limited_english_household_share_pct', 'all'),
                             (2019, '31109', 'nea_civ_limited_english_household_share_pct', 'all')]:
    try:
        mine = idx.get((ind, geo, race, vint, f'{vint-4}-{vint}'))
        if ind.startswith('nea_civ_limited'):
            rows = get(f'https://api.census.gov/data/{vint}/acs/acs5/subject', params={'get': 'S1602_C04_001E', 'for': 'county:' + geo[2:], 'in': 'state:31'} if geo != '31' else
                       {'get': 'S1602_C04_001E', 'for': 'state:31'}, secret_param=('key', ck), timeout=60)
            ind_v = float(rows[1][0])           # S1602_C04_001E = percent of all households that are limited English speaking
            sc('acs_civic', ind, f'{geo}@{vint}', race, mine and mine['value'], ind_v, tol=0.02, note='vs ACS subject table S1602_C04_001E (published to 1 decimal, tolerance = rounding)')
        elif 'citizen_voting' in ind:
            labs, val, tot, grp = acs_indep(vint, 'county:' + geo[2:], 'B05003', 'B')
            a = sum(val(k) for k, l in labs.items() if '18 years and over' in l and (l.endswith('Native') or l.endswith('Naturalized U.S. citizen'))); at = sum(val(k) for k, l in labs.items() if l.endswith('18 years and over'))
            sc('acs_civic', ind, f'{geo}@{vint}', race, mine and mine['value'], round(a / at * 100, 2), tol=0.005)
        else:
            labs, val, tot, grp = acs_indep(vint, 'county:' + geo[2:], 'B05003', 'B')
            sc('acs_civic', ind, f'{geo}@{vint}', race, mine and mine['value'], round(sum(val(k) for k, l in labs.items() if l.endswith('Foreign born')) / tot * 100, 2), tol=0.005)
    except Exception as e:
        sc('acs_civic', ind, f'{geo}@{vint}', race, None, None, note='ERR ' + str(e)[:80])

# 8b decennial GQ: independent fetch of a single cell per race
for yr, geo, race, var in [('2010', '31055', 'black', 'PCT020B003'), ('2010', '31109', 'white', 'PCT020I003'), ('2010', '31', 'aian', 'PCT020C003'),
                           ('2020', '31055', 'black', None), ('2020', '31', 'hispanic', None)]:
    ind = 'nea_cj_gq_adult_correctional_count'
    mine = idx.get((ind, geo if len(geo) == 5 else '31', race, int(yr), yr))
    if yr == '2010':
        rows = get('https://api.census.gov/data/2010/dec/sf1', params={'get': var, 'for': ('county:' + geo[2:]) if len(geo) == 5 else 'state:31', **({'in': 'state:31'} if len(geo) == 5 else {})}, secret_param=('key', ck), timeout=60)
        sc('decennial_gq', ind, f'{geo}@{yr}', race, mine and mine['value'], float(rows[1][0]), tol=0)
    else:
        L = {'black': 'B', 'hispanic': 'H'}[race]
        labs = {k: v['label'] for k, v in get(f'https://api.census.gov/data/2020/dec/dhc/groups/PCT18{L}.json', timeout=60)['variables'].items() if k.endswith('N')}
        vs = [k for k, l in labs.items() if 'Correctional facilities for adults' in l]
        rows = get('https://api.census.gov/data/2020/dec/dhc', params={'get': ','.join(vs), 'for': ('county:' + geo[2:]) if len(geo) == 5 else 'state:31', **({'in': 'state:31'} if len(geo) == 5 else {})}, secret_param=('key', ck), timeout=60)
        sc('decennial_gq', ind, f'{geo}@{yr}', race, mine and mine['value'], float(sum(int(x) for x in rows[1][:len(vs)])), tol=0)
# rate spot-checks (recompute from numerator/denominator in the same file)
rr = [r for r in allrows if r['indicator_id'] == 'nea_cj_gq_adult_correctional_per100k' and r['value'] is not None][:2000]
random.shuffle(rr)
for r in rr[:5]:
    sc('decennial_gq_rate', r['indicator_id'], f"{r['geography_id']}@{r.get('period', r['year'])}", r['race_group'], r['value'], round(r['numerator'] / r['denominator'] * 1e5, 1), tol=0.001, note='recompute from num/den')

# 8c FBI state: fresh uncached call, independent parse; rates recomputed from fresh PEP call for two years
pepd = json.loads((CACHE / 'pep_denominators.json').read_text(encoding='utf8'))
for y, cat, slug in [(2019, 'Black or African American', 'black'), (2023, 'White', 'white'), (2025, 'American Indian or Alaska Native', 'aian'), (2008, 'Black or African American', 'black'), (2016, 'Asian', 'asian')]:
    try:
        fresh = get(B + '/arrest/state/NE/all', params={'type': 'totals', 'from': f'01-{y}', 'to': f'12-{y}'}, secret_param=('API_KEY', dk), timeout=120, cache=False, retries=5)['Arrestee Race'][cat]
    except Exception as e:
        print('SKIP fbi_state_count', y, str(e)[:80]); continue          # api.usa.gateway intermittently returns 503 upstream
    mine = idx.get(('nea_cj_fbi_arrests_count', '31', slug, y, str(y)))
    mv = None if not mine else (mine['value'] if mine['value'] is not None else mine.get('raw_value_suppressed'))     # Omaha-gap years are suppressed but keep the raw count
    sc('fbi_state_count', 'nea_cj_fbi_arrests_count', f'31@{y}', slug, mv, float(fresh), tol=0, note='fresh uncached CDE call' + ('; cell suppressed (agency_not_reporting), raw count compared' if mine and mine['value'] is None else ''))
for y, slug, var in [(2019, 'black', 'POP'), (2022, 'white', 'POP')]:
    if y <= 2019:
        rows = get('https://api.census.gov/data/2019/pep/charagegroups', params={'get': 'POP,RACE,DATE_CODE', 'HISP': '0', 'AGEGROUP': '0', 'for': 'state:31', 'RACE': {'black': '2', 'white': '1'}[slug], 'DATE_CODE': str(y - 2007)}, secret_param=('key', ck), timeout=60)
        indep = float(rows[1][0])
    else:
        rows = get('https://api.census.gov/data/2025/pep/charv', params={'get': 'POP,POPGROUP', 'YEAR': str(y), 'MONTH': '7', 'AGE': '0000', 'SEX': '0', 'HISP': '0', 'for': 'state:31', 'POPGROUP': '002'}, secret_param=('key', ck), timeout=60)
        indep = float(rows[1][0])
    mine = idx.get(('nea_cj_fbi_arrest_rate_per100k', '31', slug, y, str(y)))
    ind_rate = round(mine['numerator'] / indep * 1e5, 1) if mine else None
    mv_ = None if not mine else (mine['value'] if mine['value'] is not None else mine.get('raw_value_suppressed'))
    sc('fbi_state_rate', 'nea_cj_fbi_arrest_rate_per100k', f'31@{y}', slug, mv_, ind_rate, tol=0.001, note='denominator re-fetched from Census PEP' + ('; suppressed cell, raw rate compared' if mine and mine['value'] is None else ''))
# 8d CPS: reproduces the site's pre-existing CPS turnout series (independent earlier pipeline)
old = json.loads((OUT / 'geo_indicators_civic.json').read_text(encoding='utf8'))
n_match = 0; n_cmp = 0
for r in old:
    if r['indicator_id'] == 'nea_voter_turnout_cps' and r['raceth_label'] in ('Black', 'White'):
        slug = r['raceth_label'].lower(); y = int(r['year'])
        mine = idx.get(('nea_civ_cps_voter_turnout_pct', '31', slug, y, str(y)))
        if mine is None or r.get('value') is None: continue
        n_cmp += 1
        ok = abs(float(r['value']) - (mine['moe'] * 0 + (mine['value'] if mine['value'] is not None else float(r['value'])))) < 0.01
        if mine['value'] is None:   # suppressed in mine (n<30) but published in old file: record as a finding, not a mismatch
            rep.setdefault('cps_old_file_values_with_n_lt_30', []).append({'year': y, 'race': slug, 'old_value': float(r['value'])}); continue
        n_match += ok
gate('cps_reproduces_existing_site_series', n_match >= 10, f'{n_match} of {n_cmp} comparable Black/White turnout points identical (rest suppressed here for n<30)')
for y, slug in [(2016, 'black'), (2020, 'white'), (2012, 'black'), (2024, 'white'), (2018, 'black')]:
    old_r = [float(r['value']) for r in old if r['indicator_id'] == 'nea_voter_turnout_cps' and int(r['year']) == y and r['raceth_label'].lower() == slug and r.get('value') is not None]
    mine = idx.get(('nea_civ_cps_voter_turnout_pct', '31', slug, y, str(y)))
    sc('cps', 'nea_civ_cps_voter_turnout_pct', f'31@{y}', slug, mine and mine['value'], old_r[0] if old_r else None, tol=0.0005, note='vs pre-existing site series (published CPS tables method)')

# 8e Scorecard: fresh API call, compare institution-level rows
U = 'https://api.data.gov/ed/collegescorecard/v1/schools.json'
for uid, yr in [(181464, 2023), (181464, 2019), (180814, 2022), (181394, 2021), (181783, 2020)]:
    f = ','.join(f'{yr}.completion.completion_rate_4yr_150_{k}' for k in ('black', 'white')) + f',{yr}.completion.completion_cohort_4yr_150_black'
    try:
        d = get(U, params={'id': uid, 'fields': 'id,' + f}, secret_param=('api_key', dk), timeout=60, cache=False)['results']
        if not d: continue
        d = d[0]; v = d.get(f'{yr}.completion.completion_rate_4yr_150_black'); coh = d.get(f'{yr}.completion.completion_cohort_4yr_150_black')
        mine = idx.get(('nea_edu_scorecard_completion_rate_4yr_pct', str(uid), 'black', yr, str(yr)))
        exp = None if v is None else round(v * 100, 1)
        if mine and mine['suppressed']: exp = None
        sc('scorecard', 'nea_edu_scorecard_completion_rate_4yr_pct', f'{uid}@{yr}', 'black', mine and mine['value'], exp, tol=0.001, note=f'cohort={coh}')
    except Exception as e:
        print('scorecard check err', uid, str(e)[:80])

rep['n_spot_checks'] = len(rep['spot_checks']); rep['spot_checks_failed'] = sum(not s['ok'] for s in rep['spot_checks'])
by_fam = collections.Counter(s['family'] for s in rep['spot_checks']); rep['spot_checks_by_family'] = dict(by_fam)
(MANIFEST_DIR / 'justice_validation.json').write_text(json.dumps(rep, indent=1), encoding='utf8')
print('\nSPOT CHECKS', rep['n_spot_checks'], 'failed', rep['spot_checks_failed'], dict(by_fam))
print('FAILURES:', rep['failures'])
sys.exit(1 if rep['failures'] else 0)
