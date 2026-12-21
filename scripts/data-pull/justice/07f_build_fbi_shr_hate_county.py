"""County-level FBI homicide (SHR) and hate-crime files from the per-agency pulls (23_fbi_agency_shr_hate.py):
  geo_indicators_criminal_justice_fbi_cde_shr_county_2025.json          homicide victims by race (counts + per-100k), known homicide offenders by race (counts)
  geo_indicators_criminal_justice_fbi_cde_hate_crime_county_2025.json   hate-crime incidents by TARGETED group (counts + per-100k of the targeted group), known hate-crime offenders by race (counts)
Same method, windows (2016-2020, 2021-2025) and limits as the all-offense county file: single-county agencies summed to the county of the reporting agency; Douglas 2021-2025 suppressed (Omaha PD gap); complete grid with suppression_reason."""
import sys, collections, os
sys.path.insert(0, os.path.dirname(__file__))
from _jcommon import *
PULLED = now_iso(); BY = 'data-gap-justice'
fa = json.loads((CACHE / 'fbi_agency.json').read_text(encoding='utf8')); meta = fa['agencies']; WIN = {'2016-2020': range(2016, 2021), '2021-2025': range(2021, 2026)}
pull = json.loads((CACHE / 'fbi_agency_shr_hate.json').read_text(encoding='utf8')); assert not pull['errors'], f"{len(pull['errors'])} pull errors"; data = pull['data']
pep = json.loads((CACHE / 'pep_denominators.json').read_text(encoding='utf8'))
CAT = {'White': 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', 'Asian': 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', 'Multiple': 'multiracial', 'Unknown': 'unknown'}
BIAS = {'Anti-White': 'white', 'Anti-Black or African American': 'black', 'Anti-American Indian or Alaska Native': 'aian', 'Anti-Asian': 'asian', 'Anti-Native Hawaiian or Other Pacific Islander': 'nhpi', 'Anti-Hispanic or Latino': 'hispanic', 'Anti-Multiple Races, Group': 'multiracial'}
BIAS_ALL = list(BIAS) + ['Anti-Arab', 'Anti-Other Race/Ethnicity/Ancestry']
RLAB = {'all': ('00', 'All'), 'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'), 'aian': ('05', 'American Indian/Alaska Native'), 'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'), 'unknown': ('08', 'Unknown')}
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME', 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')
oris_by = collections.defaultdict(list)
for o, m in meta.items():
    if m.get('fips'): oris_by[m['fips']].append(o)
def build(fname, spec, srcname, script_label):
    rows = []; REG = {}
    def mk(iid, lab, unit, f, race, w, end, v, num=None, den=None, sup=False, reason=None, flag=None, raw=None):
        code, rl = RLAB[race]
        REG[iid] = {'label': lab, 'domain': 'criminal_justice', 'unit': unit, 'source': srcname, 'pulled_at': PULLED, 'race_definitions': {}}
        r = {'indicator_id': iid, 'indicator': lab, 'domain': 'criminal_justice', 'geo_type': 'county', 'geography_level': 'county', 'geography_id': f, 'geography_name': county_names[f], 'race_group': race, 'raceth_label': rl,
             'year': end, 'period': w, 'value': None if sup else v, 'unit': unit, 'numerator': num, 'denominator': den, 'suppressed': bool(sup), 'quality_flag': flag, 'source': 'FBI CDE', 'pulled_by': BY}
        if sup: r['suppression_reason'] = reason or 'api_no_estimate'
        if raw is not None: r['raw_value_suppressed'] = raw
        rows.append({k: x for k, x in r.items() if x is not None or k in ('value', 'suppressed')})
    for w, yrs in WIN.items():
        end = max(yrs)
        for f in county_names:
            ag = oris_by.get(f, []); got = [o for o in ag if (data.get(o, {}).get(w))]
            ok = bool(ag) and len(got) == len(ag)
            omaha = (f == '31055' and w == '2021-2025')
            fl = 'omaha_pd_not_reporting_2021_to_jul2023_county_values_suppressed' if omaha else None
            for ind, (lab, getter, races, rate_races) in spec.items():
                tot = collections.Counter()
                if ok:
                    for o in got: tot.update(getter(data[o][w]))
                for race in races:
                    n = tot.get(race, 0); ic = f'nea_cj_fbi_{ind}_count_pooled5yr'; lc = f'{lab}, 5-year pooled - count'
                    if not ok: mk(ic, lc, 'count', f, race, w, end, None, sup=True, reason='api_no_estimate', flag='no_mapped_agency_or_incomplete_agency_pull')
                    elif omaha: mk(ic, lc, 'count', f, race, w, end, None, sup=True, reason='agency_not_reporting', flag=fl, raw=n)
                    else: mk(ic, lc, 'count', f, race, w, end, n, flag=fl)
                    if race in rate_races:
                        ir = f'nea_cj_fbi_{ind}_rate_per100k_pooled5yr'; lr = f'Average annual {lab.lower()} per 100,000 residents of the same race, 5-year pooled'
                        key_ = 'total' if race == 'all' else race
                        py = sum(pep['county'][f][str(y)][key_] for y in yrs if str(y) in pep['county'].get(f, {}) and key_ in pep['county'][f][str(y)]); avg = py / len(yrs) if py else 0
                        if not ok or not py: mk(ir, lr, 'per_100k', f, race, w, end, None, sup=True, reason='api_no_estimate', flag='no_mapped_agency_or_incomplete_agency_pull')
                        elif omaha: mk(ir, lr, 'per_100k', f, race, w, end, None, num=n, den=round(py), sup=True, reason='agency_not_reporting', flag=fl, raw=round(n / py * 1e5, 2))
                        elif avg < 100: mk(ir, lr, 'per_100k', f, race, w, end, None, num=n, den=round(py), sup=True, reason='low_n', flag=fl, raw=round(n / py * 1e5, 2))
                        else: mk(ir, lr, 'per_100k', f, race, w, end, round(n / py * 1e5, 2), num=n, den=round(py), flag=((fl + '; ' if fl else '') + 'small_count_lt5_unstable') if n < 5 else fl)
    c = collections.Counter((r['indicator_id'], r['geography_id'], r['race_group'], r['year']) for r in rows); assert not [k for k, v in c.items() if v > 1]
    write_json(fname, rows); print(fname, len(rows), 'rows', len(REG), 'ids', collections.Counter(r.get('suppression_reason') for r in rows))
    return REG
def racecnt(d, key_, extra_h=None):
    out = collections.Counter()
    for k, v in d[key_].items():
        if k in CAT: out[CAT[k]] += v or 0
    out['all'] = sum(v for k, v in out.items() if k != 'all')
    return out
def shr_victims(h):
    o = racecnt(h['shr'], 'victim_race'); e = (h['shr']['victim_ethnicity'] or {}).get('Hispanic or Latino') or 0; o['hispanic'] = e; return o
def shr_off(h):
    o = racecnt(h['shr'], 'offender_race'); e = (h['shr']['offender_ethnicity'] or {}).get('Hispanic or Latino') or 0; o['hispanic'] = e; return o
def hate_bias(h):
    b = h['hate-crime']['bias']; o = collections.Counter()
    for k, s in BIAS.items(): o[s] += b.get(k, 0) or 0
    o['all'] = sum((b.get(k, 0) or 0) for k in BIAS_ALL); return o
def hate_off(h):
    return racecnt(h['hate-crime'], 'offender_race')
R_V = ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic', 'unknown']; RR = {'all', 'white', 'black', 'aian', 'asian', 'nhpi'}
spec_shr = {'shr_homicide_victims': ('Homicide victims', shr_victims, R_V, RR), 'shr_homicide_offenders': ('Known homicide offenders', shr_off, R_V, set())}
spec_hate = {'hate_crime_incidents': ('Hate crime incidents motivated by anti-race/ethnicity bias', hate_bias, ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic'], {'white', 'black', 'aian', 'asian', 'nhpi'}),
             'hate_crime_offenders': ('Known offenders in hate crime incidents', hate_off, R_V, set())}
REG = {}
REG.update(build('geo_indicators_criminal_justice_fbi_cde_shr_county_2025.json', spec_shr, 'FBI CDE /shr/agency/{ORI} aggregated to county (keyless route)', '07f'))
REG.update(build('geo_indicators_criminal_justice_fbi_cde_hate_crime_county_2025.json', spec_hate, 'FBI CDE /hate-crime/agency/{ORI} aggregated to county (keyless route)', '07f'))
mp = MANIFEST_DIR / 'justice.json'; m = json.loads(mp.read_text(encoding='utf8')); reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['fbi_cde_shr_hate_county'] = {'source': 'FBI CDE per-agency SHR and hate-crime reports (keyless cde.ucr.cjis.gov/LATEST)', 'pulled_at': PULLED, 'files': ['geo_indicators_criminal_justice_fbi_cde_shr_county_2025.json', 'geo_indicators_criminal_justice_fbi_cde_hate_crime_county_2025.json'],
    'script': '23_fbi_agency_shr_hate.py, 07f_build_fbi_shr_hate_county.py', 'known_limits': ['County of the reporting agency; Omaha PD gap -> Douglas 2021-2025 suppressed; SHR participation varies; offender race known only for cleared cases (counts only).',
    'Hate crime race_group = TARGETED group (Anti-<group> bias); All = total race/ethnicity/ancestry-bias incidents incl. Anti-Arab and Anti-Other; Hispanic rate not published (no county Hispanic PEP denominator in this pipeline).', 'NIBRS per-agency victim/offender demographics return null for Nebraska.']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
