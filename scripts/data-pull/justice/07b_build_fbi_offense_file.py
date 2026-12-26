"""Build geo_indicators_criminal_justice_fbi_cde_offense_state_2025.json from the cached offense x race x year pull (12_fbi_offense_state.py).
Offense groups = sums of mutually exclusive FBI offense IDs (mapping documented in 12_fbi_offense_state.py).  Counts and per-100k rates are SEPARATE indicator_ids.
"""
import sys, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *

PULLED = now_iso(); BY = 'data-gap-justice'
RLAB = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'),
        'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'other': ('08', 'Other')}
RDEF = {'all': 'all_races_reported_incl_unknown', 'white': 'white_alone_incl_hispanic', 'black': 'black_alone_incl_hispanic', 'aian': 'aian_alone_incl_hispanic', 'asian': 'asian_alone_incl_hispanic',
        'nhpi': 'nhpi_alone_incl_hispanic', 'other': 'unknown_race_not_reported'}
CAT = {'White': 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', 'Asian': 'asian',
       'Native Hawaiian or Other Pacific Islander': 'nhpi', 'Unknown': 'other'}
off = json.loads((CACHE / 'fbi_offense_state.json').read_text(encoding='utf8')); data = off['data']
fbs = json.loads((CACHE / 'fbi_state.json').read_text(encoding='utf8'))['years']
pep = json.loads((CACHE / 'pep_denominators.json').read_text(encoding='utf8'))['state']

# disambiguate 60 vs 90 (burglary vs motor vehicle theft) using 2019 'Offense Category' totals from the all-offense call
cat19 = fbs['2019']['offense_category']
s60 = sum(data['60']['2019'].values()); s90 = sum(data['90']['2019'].values())
near = lambda a, b: abs(a - b) <= max(2, 0.01 * b)          # race-sum vs category total can differ by 1 (rounding in FBI aggregation)
burg, mvt = (60, 90) if (near(s60, cat19['Burglary']) and near(s90, cat19['Motor Vehicle Theft'])) else ((90, 60) if (near(s90, cat19['Burglary']) and near(s60, cat19['Motor Vehicle Theft'])) else (None, None))
assert burg, f'cannot disambiguate burglary/MVT: id60={s60} id90={s90} vs {cat19.get("Burglary")},{cat19.get("Motor Vehicle Theft")}'
print('burglary id', burg, 'mvt id', mvt)
GROUPS = {
    'homicide': ('Homicide (murder + negligent manslaughter)', [11, 12]), 'rape_legacy_definition': ('Rape (legacy definition)', [20]),
    'robbery': ('Robbery', [30]), 'aggravated_assault': ('Aggravated assault', [50]), 'simple_assault': ('Simple assault', [55]),
    'burglary': ('Burglary', [burg]), 'larceny_theft': ('Larceny-theft', [70]), 'motor_vehicle_theft': ('Motor vehicle theft', [mvt]), 'arson': ('Arson', [110]),
    'stolen_property': ('Stolen property', [210]), 'vandalism': ('Vandalism', [220]), 'weapons': ('Weapon law violations', [230]),
    'drug_possession_marijuana': ('Drug possession - marijuana', [158]), 'drug_possession_other': ('Drug possession - other', [157, 159, 160]),
    'drug_sale_manufacturing': ('Drug sale/manufacturing', [152, 153, 154, 155]), 'drug_all': ('All drug arrests', [150, 152, 153, 154, 155, 157, 158, 159, 160]),
    'dui': ('Driving under the influence', [260]), 'liquor_law': ('Liquor law violations', [270]), 'disorderly_conduct': ('Disorderly conduct', [290]),
    'vagrancy': ('Vagrancy', [300]), 'family_offenses': ('Offenses against family and children', [250]), 'fraud': ('Fraud', [190]), 'all_other': ('All other offenses', [310]),
    'forgery_counterfeiting': ('Forgery and counterfeiting', [180]), 'embezzlement': ('Embezzlement', [200]), 'sex_offenses_nonforcible': ('Sex offenses (non-forcible)', [240]),
    'human_trafficking': ('Human trafficking', [101]),   # id 101 alone equals the CDE named 'Human Trafficking' total (1 in 2019, 2 in 2022, 10 in 2025); ids 141-143 are other offenses that matched by coincidence of totals (stat-apidata 2026-12-23: served 28/8/20 summed unrelated ids)
}
SRC = 'FBI Crime Data Explorer /arrest/state/NE/{offense_id} (api.data.gov)'
rows = []; REG = {}
def mk(ind, lab, unit, race, y, val, num=None, den=None, sup=False, flag=None, meas=''):
    code, rl = RLAB[race]
    e = REG.setdefault(ind, {'label': lab, 'domain': 'criminal_justice', 'unit': unit, 'measure': meas, 'source': SRC, 'pulled_at': PULLED, 'race_definitions': {}})
    e['race_definitions'][race] = RDEF[race]
    r = {'indicator_id': ind, 'domain': 'criminal_justice', 'geo_type': 'state', 'geography_id': '31', 'geo_code_long': '31', 'geography_name': 'Nebraska',
         'indicator': lab, 'geography_level': 'state', 'race_group': race, 'raceth': code, 'raceth_label': ('Unknown' if race == 'other' else rl), 'year': y, 'period': str(y), 'value': None if sup else val, 'unit': unit,
         'numerator': num, 'denominator': den, 'suppressed': bool(sup), 'quality_flag': flag, 'source': 'FBI CDE arrests by offense', 'vintage': str(y), 'pulled_by': BY}
    return {k: v for k, v in r.items() if v is not None or k in ('value', 'suppressed')}
for g, (lab, ids) in GROUPS.items():
    for y in range(2010, 2026):
        ys = str(y); tot = collections.Counter(); ok = True
        for i in ids:
            rr = (data.get(str(i)) or {}).get(ys)
            if rr is None: ok = False; break
            for k, v in rr.items():
                if k in CAT: tot[CAT[k]] += v or 0
                elif k.startswith('Asian,') and v: tot['asian_nhpi_combined'] += v
        if not ok: continue
        cov = fbs[ys].get('coverage_pct_mean')
        cf_ = None if cov is None or cov >= 99 else ('low_agency_coverage_lt80pct' if cov < 80 else 'agency_coverage_80_90pct' if cov < 90 else 'agency_coverage_90_99pct_rate_understated')
        fl = f'{cf_} ({cov}% pop coverage)' if cf_ else None
        tot['all'] = sum(v for k_, v in tot.items() if k_ != 'all')            # every race category reported (incl. Unknown and the combined Asian-NHPI era)
        for race in ('all', 'white', 'black', 'aian', 'asian', 'nhpi', 'other'):
            if race in ('asian', 'nhpi') and y < 2013: continue
            n = tot.get(race, 0)
            rows.append(mk(f'nea_cj_fbi_arrests_{g}_count', f'Arrests for {lab} - count', 'count', race, y, n, flag=fl, meas='arrest_count'))
            if race != 'other':
                pop = pep[ys]['total' if race == 'all' else race]
                rows.append(mk(f'nea_cj_fbi_arrests_{g}_rate_per100k', f'Arrests for {lab} per 100,000 residents of the same race', 'per_100k', race, y,
                               round(n / pop * 1e5, 1), num=n, den=pop, sup=(cov is not None and cov < 80), flag=fl, meas='arrest_rate_per_100k_race_pop'))
OMAHA_GAP = {2021, 2022, 2023}
for r in rows:
    if r['year'] in OMAHA_GAP:
        r['quality_flag'] = '; '.join(x for x in [r.get('quality_flag'), 'omaha_pd_not_reporting_2021_to_jul2023_state_totals_incomplete'] if x)
        suppress_keep_raw(r, 'agency_not_reporting')
c = collections.Counter((r['indicator_id'], r['race_group'], r['year']) for r in rows); assert not [k for k, v in c.items() if v > 1]
# reconcile: sum of offense groups cannot exceed all-offense race total (mutually exclusive groups) - report the share captured
chk = []
SUBS = ('drug_possession_marijuana', 'drug_possession_other', 'drug_sale_manufacturing')        # components of drug_all: exclude to avoid double counting
st_all = {(r['year'], r['race_group']): r['value'] for r in json.loads((OUT / 'geo_indicators_criminal_justice_fbi_cde_state_2025.json').read_text(encoding='utf8'))
          if r['indicator_id'] == 'nea_cj_fbi_arrests_count'}
st_all = {k: (v if v is not None else 0) for k, v in st_all.items()}
for y in (2013, 2019, 2025):
    for race in ('black', 'white', 'aian'):
        parts = sum((r['value'] if r['value'] is not None else r.get('raw_value_suppressed') or 0) for r in rows if r['year'] == y and r['race_group'] == race and r['indicator_id'].endswith('_count')
                    and not any(r['indicator_id'] == f'nea_cj_fbi_arrests_{x}_count' for x in SUBS))
        chk.append((y, race, parts, st_all[(y, race)], round(parts / st_all[(y, race)], 3) if st_all[(y, race)] else None))
print('offense-sum vs all-offense total (should be ~1.0; remainder = offense IDs not mapped e.g. prostitution/gambling/sex-nonforcible):', chk)
write_json('geo_indicators_criminal_justice_fbi_cde_offense_state_2025.json', rows)
mp = MANIFEST_DIR / 'justice.json'
m = json.loads(mp.read_text(encoding='utf8')); reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['fbi_cde_offense_state'] = {'source': 'FBI CDE arrests by numeric offense id', 'script': '10_fbi_offense_ids.py, 12_fbi_offense_state.py, 07b_build_fbi_offense_file.py', 'pulled_at': PULLED,
    'files': ['geo_indicators_criminal_justice_fbi_cde_offense_state_2025.json'], 'offense_groups': {g: v[1] for g, v in GROUPS.items()},
    'known_limits': ['Same limits as fbi_cde_state (no Hispanic, coverage, race completeness); offenses not mapped: prostitution, gambling, non-forcible sex offenses, runaway/curfew/suspicion/drunkenness (0 or immaterial in NE).']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
print(len(rows), 'rows;', len(REG), 'indicator ids')
