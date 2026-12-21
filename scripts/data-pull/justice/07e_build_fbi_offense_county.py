"""geo_indicators_criminal_justice_fbi_cde_offense_county_2025.json: FBI arrests by OFFENSE x RACE for the 93 counties, two pooled 5-year windows (2016-2020, 2021-2025).
Inputs: cache fbi_agency.json (agency -> county map, windows) + fbi_agency_offense.json (22_fbi_agency_offense.py: per agency x window x offense id race counts).
Single-county agencies are summed to the county of the ARRESTING agency (same method/limits as the all-offense county file).  Rate = pooled arrests / sum of annual PEP race-alone populations (Hispanics included) x 100,000.
Complete grid: every county x offense group x race x window x {count, rate}; counties without a mapped reporting agency, or with an incomplete agency pull, are SUPPRESSED (api_no_estimate), never zero-filled.
Douglas County 2021-2025 is suppressed (Omaha PD not reporting 2021-Jul 2023), raw kept.   Run AFTER 22_fbi_agency_offense.py has finished (errors = 0)."""
import sys, collections, os
sys.path.insert(0, os.path.dirname(__file__))
from _jcommon import *
PULLED = now_iso(); BY = 'data-gap-justice'
fa = json.loads((CACHE / 'fbi_agency.json').read_text(encoding='utf8')); meta = fa['agencies']; WIN = {'2016-2020': range(2016, 2021), '2021-2025': range(2021, 2026)}
off = json.loads((CACHE / 'fbi_agency_offense.json').read_text(encoding='utf8')); data = off['data']
assert not off['errors'], f"agency offense pull has {len(off['errors'])} errors: finish/retry it first"
pep = json.loads((CACHE / 'pep_denominators.json').read_text(encoding='utf8'))
GROUPS = {'homicide': ('Homicide (murder + negligent manslaughter)', [11, 12]), 'robbery': ('Robbery', [30]), 'aggravated_assault': ('Aggravated assault', [50]), 'simple_assault': ('Simple assault', [55]),
          'burglary': ('Burglary', [60]), 'larceny_theft': ('Larceny-theft', [70]), 'motor_vehicle_theft': ('Motor vehicle theft', [90]), 'vandalism': ('Vandalism', [220]), 'weapons': ('Weapon law violations', [230]),
          'drug_possession_marijuana': ('Drug possession - marijuana', [158]), 'drug_possession_other': ('Drug possession - other', [157, 159, 160]), 'drug_sale_manufacturing': ('Drug sale/manufacturing', [152, 153, 154, 155]),
          'drug_all': ('All drug arrests', [150, 152, 153, 154, 155, 157, 158, 159, 160]), 'dui': ('Driving under the influence', [260]), 'disorderly_conduct': ('Disorderly conduct', [290])}
CAT = {'White': 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', 'Asian': 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', 'Unknown': 'unknown'}
RLAB = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'), 'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'unknown': ('08', 'Unknown')}
RATE_RACES = ('all', 'white', 'black', 'aian', 'asian', 'nhpi')
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')
# which (ori, window) have arrests (and so were pulled): agencies with zero arrests were not pulled -> contribute 0
nonzero = {(r['ori'], r['window']) for r in fa['results'] if r.get('race') and sum(r['race'].values()) > 0 and meta[r['ori']].get('fips')}
agg = collections.defaultdict(collections.Counter)         # (window, fips, group) -> Counter(race -> n)
missing = collections.defaultdict(set)                     # (window, fips) -> groups with an incomplete pull
nag = collections.defaultdict(set)
for ori, w in nonzero:
    f = meta[ori]['fips']; nag[(w, f)].add(ori)
    for g, (_, ids) in GROUPS.items():
        tot = collections.Counter(); ok = True
        for i in ids:
            rr = (data.get(ori, {}).get(w, {}) or {}).get(str(i))
            if rr is None: ok = False; break
            for k, v in rr.items():
                if k in CAT: tot[CAT[k]] += v or 0
        if not ok: missing[(w, f)].add(g); continue
        for k, v in tot.items(): agg[(w, f, g)][k] += v
rows = []; REG = {}
def mk(iid, lab, unit, f, race, w, end, v, num=None, den=None, sup=False, reason=None, flag=None, raw=None):
    code, rl = RLAB[race]
    REG[iid] = {'label': lab, 'domain': 'criminal_justice', 'unit': unit, 'source': 'FBI Crime Data Explorer /arrest/agency/{ORI}/{offenseId} aggregated to county', 'pulled_at': PULLED, 'race_definitions': {}}
    r = {'indicator_id': iid, 'indicator': lab, 'domain': 'criminal_justice', 'geo_type': 'county', 'geography_level': 'county', 'geography_id': f, 'geography_name': county_names[f], 'race_group': race, 'raceth_label': rl,
         'year': end, 'period': w, 'value': None if sup else v, 'unit': unit, 'numerator': num, 'denominator': den, 'suppressed': bool(sup), 'quality_flag': flag, 'source': 'FBI CDE', 'pulled_by': BY}
    if sup: r['suppression_reason'] = reason or 'api_no_estimate'
    if raw is not None: r['raw_value_suppressed'] = raw
    rows.append({k: x for k, x in r.items() if x is not None or k in ('value', 'suppressed')})
for w, yrs in WIN.items():
    end = max(yrs)
    for f in county_names:
        mapped = bool(nag.get((w, f)))
        late = [m['name'] for m in meta.values() if m['fips'] == f and m.get('nibrs_start_date') and '2021-01-01' < m['nibrs_start_date'] <= '2025-12-31'] if w == '2021-2025' else []
        omaha = (f == '31055' and w == '2021-2025')
        fl = '; '.join(x for x in [('agency_nibrs_start_after_2021_possible_gap: ' + ', '.join(late)) if late else None, 'omaha_pd_not_reporting_2021_to_jul2023_county_values_suppressed' if omaha else None] if x) or None
        for g, (lab, _) in GROUPS.items():
            incomplete = (not mapped) or (g in missing.get((w, f), set()))
            cnt = agg.get((w, f, g), collections.Counter())
            cnt = dict(cnt); cnt['all'] = sum(v for k, v in cnt.items() if k != 'all')
            for race in ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'unknown']:
                n = cnt.get(race, 0)
                ic = f'nea_cj_fbi_arrests_{g}_count_pooled5yr'
                if incomplete: mk(ic, f'Arrests for {lab} reported by agencies in the county, 5-year pooled - count', 'count', f, race, w, end, None, sup=True, reason='api_no_estimate', flag='no_mapped_agency_or_incomplete_agency_pull')
                elif omaha: mk(ic, f'Arrests for {lab} reported by agencies in the county, 5-year pooled - count', 'count', f, race, w, end, None, sup=True, reason='agency_not_reporting', flag=fl, raw=n)
                else: mk(ic, f'Arrests for {lab} reported by agencies in the county, 5-year pooled - count', 'count', f, race, w, end, n, flag=fl)
                if race in RATE_RACES:
                    ir = f'nea_cj_fbi_arrests_{g}_rate_per100k_pooled5yr'
                    key_ = 'total' if race == 'all' else race
                    pops = [pep['county'][f][str(y)][key_] for y in yrs if str(y) in pep['county'].get(f, {}) and key_ in pep['county'][f][str(y)]]
                    py = sum(pops); avg = py / len(yrs) if py else 0
                    lr = f'Average annual arrests for {lab} per 100,000 residents of the same race, 5-year pooled'
                    if incomplete or not py: mk(ir, lr, 'per_100k', f, race, w, end, None, sup=True, reason='api_no_estimate', flag='no_mapped_agency_or_incomplete_agency_pull' if incomplete else 'no_population')
                    elif omaha: mk(ir, lr, 'per_100k', f, race, w, end, None, num=n, den=round(py), sup=True, reason='agency_not_reporting', flag=fl, raw=round(n / py * 1e5, 1))
                    elif avg < 100: mk(ir, lr, 'per_100k', f, race, w, end, None, num=n, den=round(py), sup=True, reason='low_n', flag=fl, raw=round(n / py * 1e5, 1))
                    else: mk(ir, lr, 'per_100k', f, race, w, end, round(n / py * 1e5, 1), num=n, den=round(py), flag=fl)
c = collections.Counter((r['indicator_id'], r['geography_id'], r['race_group'], r['year']) for r in rows); assert not [k for k, v in c.items() if v > 1]
write_json('geo_indicators_criminal_justice_fbi_cde_offense_county_2025.json', rows)
print(len(rows), 'rows;', len(REG), 'ids;', collections.Counter(r.get('suppression_reason') for r in rows))
mp = MANIFEST_DIR / 'justice.json'; m = json.loads(mp.read_text(encoding='utf8')); reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['fbi_cde_offense_county'] = {'source': 'FBI CDE /arrest/agency/{ORI}/{offenseId} (keyless cde.ucr.cjis.gov/LATEST)', 'pulled_at': PULLED, 'files': ['geo_indicators_criminal_justice_fbi_cde_offense_county_2025.json'], 'script': '22_fbi_agency_offense.py, 07e_build_fbi_offense_county.py',
    'known_limits': ['Same limits as fbi_cde_county (county of the arresting agency; Omaha gap; late-NIBRS flags; White includes Hispanic).', '15 offense groups (the offense ids pulled); other offense ids not pulled at agency level.', 'Agencies with zero total arrests in a window were not queried (contribute 0).']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
