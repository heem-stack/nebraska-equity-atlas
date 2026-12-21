"""geo_indicators_criminal_justice_fbi_cde_shr_state_2025.json from the cached SHR pull (17_fbi_shr_state.py).
Homicide VICTIMS by race (counts 1991-2025; rate per 100k race-alone population 2010-2025) and KNOWN OFFENDERS by race (counts; offender race is unknown for uncleared cases).
Race = race alone INCLUDING Hispanic (SHR carries ethnicity separately; Hispanic victims/offenders are emitted as race_group hispanic counts only).
Omaha PD did not report 2021 - Jul 2023: those years are suppressed (agency_not_reporting), raw values kept."""
import sys, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
PULLED = now_iso(); BY = 'data-gap-justice'
RLAB = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'),
        'aian': ('05', 'American Indian/Alaska Native'), 'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'), 'other': ('08', 'Other')}
CAT = {'White': 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', 'Asian': 'asian',
       'Native Hawaiian or Other Pacific Islander': 'nhpi', 'Multiple': 'multiracial', 'Unknown': 'other'}
d = json.loads((CACHE / 'fbi_shr_state.json').read_text(encoding='utf8'))['data']
pep = json.loads((CACHE / 'pep_denominators.json').read_text(encoding='utf8'))['state']
SRC = 'FBI Crime Data Explorer SHR (cde.ucr.cjis.gov /shr/state/NE type=totals)'
rows = []; REG = {}
def mk(ind, lab, unit, race, y, val, num=None, den=None, flag=None, meas='', rdef=''):
    code, rl = RLAB[race]
    if race == 'other': rl = 'Unknown'
    REG.setdefault(ind, {'label': lab, 'domain': 'criminal_justice', 'unit': unit, 'measure': meas, 'source': SRC, 'pulled_at': PULLED, 'race_definitions': {}})['race_definitions'][race] = rdef
    r = {'indicator_id': ind, 'indicator': lab, 'domain': 'criminal_justice', 'geo_type': 'state', 'geography_level': 'state', 'geography_id': '31', 'geography_name': 'Nebraska',
         'race_group': race, 'raceth_label': rl, 'year': y, 'value': val, 'unit': unit, 'numerator': num, 'denominator': den, 'suppressed': False,
         'quality_flag': flag, 'source': 'FBI CDE SHR', 'pulled_by': BY}
    return {k: v for k, v in r.items() if v is not None or k in ('value', 'suppressed')}
for ys, x in sorted(d.items()):
    y = int(ys)
    hist = 'shr_participation_incomplete_historical' if y < 2010 else None
    for side, nm, lab in (('victim', 'victims', 'Homicide victims (FBI SHR/NIBRS), Nebraska'), ('offender', 'offenders', 'Known homicide offenders (FBI SHR/NIBRS), Nebraska')):
        race = x[f'{side}_race']; eth = x[f'{side}_ethnicity']
        tot = sum(race.values())
        fl0 = '; '.join(f for f in [hist, 'offender_race_known_only_for_cleared_cases' if side == 'offender' else None] if f) or None
        cnt = {'all': tot}
        for k, slug in CAT.items():
            if k in race: cnt[slug] = race[k]
        if eth.get('Hispanic or Latino') is not None: cnt['hispanic'] = eth['Hispanic or Latino']
        for slug, n in cnt.items():
            if slug in ('asian', 'nhpi', 'multiracial') and not n: continue
            if slug == 'other' and not n: continue
            fl = '; '.join(f for f in [fl0, 'small_count_lt20_unstable' if n < 20 and slug != 'all' else None] if f) or None
            rows.append(mk(f'nea_cj_fbi_shr_homicide_{nm}_count', f'{lab} - count', 'count', slug, y, n, flag=fl, meas=f'homicide_{nm}_count',
                           rdef='hispanic_ethnicity_any_race' if slug == 'hispanic' else 'all_races_reported_incl_unknown' if slug == 'all' else f'{slug}_alone_incl_hispanic' if slug != 'other' else 'unknown_race'))
            if side == 'victim' and y >= 2010 and slug in ('all', 'white', 'black', 'aian', 'asian', 'nhpi') and not (slug in ('asian', 'nhpi') and y < 2013 and not n):
                pop = pep[ys]['total' if slug == 'all' else slug]
                rows.append(mk('nea_cj_fbi_shr_homicide_victim_rate_per100k', 'Homicide victims per 100,000 residents of the same race (FBI SHR/NIBRS)', 'per_100k', slug, y, round(n / pop * 1e5, 2),
                               num=n, den=pop, flag=fl, meas='homicide_victim_rate_per_100k_race_pop', rdef='all_persons' if slug == 'all' else f'{slug}_alone_incl_hispanic'))
for r in rows:
    if r['year'] in (2021, 2022, 2023):
        r['quality_flag'] = '; '.join(f for f in [r.get('quality_flag'), 'omaha_pd_not_reporting_2021_to_jul2023_state_totals_incomplete'] if f)
        suppress_keep_raw(r, 'agency_not_reporting')
c = collections.Counter((r['indicator_id'], r['race_group'], r['year']) for r in rows); assert not [k for k, v in c.items() if v > 1]
write_json('geo_indicators_criminal_justice_fbi_cde_shr_state_2025.json', rows)
mp = MANIFEST_DIR / 'justice.json'
m = json.loads(mp.read_text(encoding='utf8')); reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['fbi_cde_shr_state'] = {'source': SRC, 'pulled_at': PULLED, 'files': ['geo_indicators_criminal_justice_fbi_cde_shr_state_2025.json'], 'script': '17_fbi_shr_state.py, 17b_build_fbi_shr_file.py',
    'known_limits': ['api.usa.gov gateway returns 503 for /shr; keyless cde.ucr.cjis.gov/LATEST works.', 'SHR participation was incomplete before ~2010 (flagged); rates start 2010.',
                     'Omaha PD gap 2021-Jul 2023 -> those years suppressed.', 'Offender race known only for cleared cases; offender rates are NOT published.', 'Race includes Hispanics; Hispanic ethnicity emitted as counts only.']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
print(len(rows), 'rows', len(REG), 'ids')
