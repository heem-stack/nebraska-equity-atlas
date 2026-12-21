"""Build the ACS-5 civic files from the cached pulls (05 = state/county/place, 05b = ZCTA), as a COMPLETE GRID:
every geography x indicator x race x vintage gets a row.  Cells without an estimate are emitted SUPPRESSED (value null) with a
suppression_reason ('low_n' den<30 | 'zero_population' | 'api_no_estimate'); nothing is dropped silently and nothing is zero-filled.
Races: white(NH), black, hispanic, asian, aian, nhpi, multiracial, other + 'all' (un-suffixed all-persons table).  limited_english_household_share is all-households only.
Files (all NEW):  geo_indicators_civic_acs5_race_{v}.json (state+93 counties) | ..._place_race_{2019,2024}.json | ..._zcta_race_{v}.json (587 NE ZCTAs)
Run order: 07_build_justice_files.py -> 07b -> 07c   (07 rewrites the registry; 07b/07c merge into it)"""
import sys, re, collections
sys.path.insert(0, __import__('os').path.dirname(__file__))
from _jcommon import *
PULLED = now_iso(); BY = 'data-gap-justice'
RLAB = {'white': ('01', 'White'), 'black': ('02', 'Black'), 'hispanic': ('03', 'Hispanic/Latino'), 'asian': ('04', 'Asian'),
        'aian': ('05', 'American Indian/Alaska Native'), 'nhpi': ('06', 'Native Hawaiian/Pacific Islander'), 'multiracial': ('07', 'Multiracial'),
        'other': ('08', 'Other'), 'all': ('00', 'All')}
RDEF = {'white': 'white_alone_not_hispanic', 'black': 'black_alone_any_ethnicity', 'aian': 'aian_alone_any_ethnicity', 'asian': 'asian_alone_any_ethnicity',
        'nhpi': 'nhpi_alone_any_ethnicity', 'multiracial': 'two_or_more_races_any_ethnicity', 'other': 'some_other_race_alone_any_ethnicity',
        'hispanic': 'hispanic_any_race', 'all': 'all_persons'}
RACES = list(RLAB)
IND = {'noncitizen_share': ('nea_civ_noncitizen_share_pct', 'Non-citizen share of population', 'pct_not_us_citizen', 'B05003'),
       'foreign_born_share': ('nea_civ_foreign_born_share_pct', 'Foreign-born share of population', 'pct_foreign_born', 'B05003'),
       'citizen_voting_age_share': ('nea_civ_citizen_voting_age_share_pct', 'U.S. citizens as share of population 18+ (citizen voting-age share)', 'pct_citizen_18plus', 'B05003'),
       'veteran_share': ('nea_civ_veteran_share_pct', 'Veterans as share of civilian population 18+', 'pct_veteran', 'C21001 (all persons: B21001)'),
       'lep_share': ('nea_civ_lep_share_pct', 'Limited English proficiency share (speaks English less than "very well", pop 5+)', 'pct_lep', 'B16005'),
       'limited_english_household_share': ('nea_civ_limited_english_household_share_pct', 'Limited-English-speaking households as share of all households (all races only)', 'pct_limited_english_hh', 'C16002 (2015: B16002)')}
FAM = {'B05003': ['noncitizen_share', 'foreign_born_share', 'citizen_voting_age_share'], 'B21001': ['veteran_share'], 'C21001': ['veteran_share'],
       'B16005': ['lep_share']}
STATE_NAME = 'Nebraska'
county_names = {}
for r in get('https://api.census.gov/data/2023/acs/acs5', params={'get': 'NAME'
             , 'for': 'county:*', 'in': 'state:31'}, secret_param=('key', key('CENSUS_API_KEY')), timeout=60)[1:]:
    county_names['31' + r[2]] = r[0].replace(', Nebraska', '')
xw = json.loads((OUT / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
ZCTAS = sorted({r['geography_id'] for r in xw if r['geography_type'] == 'zcta'})
PLACE_ALIAS = {'3124055': '3124005'}      # Inland CDP: place code 24055 in the 2010 ACS vintage, 24005 from 2015 on (same place; wiring verified against the Census API)
BRIDGE = {b['place_fips']: b for b in json.loads((OUT / 'geo_place_bridge.json').read_text(encoding='utf-8-sig'))}
REG = {}
import os as _os
FORCE_REWRITE = _os.environ.get('FORCE_REWRITE') == '1'
_write_json = write_json
def write_json(name, rows):                      # registered files are NOT rewritten unless FORCE_REWRITE=1 (tell data-gap-wiring first)
    if (OUT / name).exists() and not FORCE_REWRITE: print('skip existing (registered) file', name); return
    _write_json(name, rows)

def load(fn):
    return json.loads((CACHE / fn).read_text(encoding='utf8'))['rows']

def build(rows, level, vint, geos):
    """rows: cached pull rows (values + _nopop markers) for ONE vintage+level.  geos: {geo_id: name}.  Returns complete-grid rows."""
    val = {}; mark = {}
    for x in rows:
        if x['indicator'] == '_nopop':
            fam = re.match(r'(B05003|C21001|B21001|B16005|C16002|B16002)', x['table']).group(1)
            inds = [x['only']] if x.get('only') else FAM.get(fam, [])
            for i in inds: mark[(x['geo'], i, x['race'])] = x['den']
        else: val[(x['geo'], x['indicator'], x['race'])] = x
    out = []
    for gid, gname in geos.items():
        for ik, (iid, lab, meas, tb) in IND.items():
            for race in (['all'] if ik == 'limited_english_household_share' else RACES):
                x = val.get((gid, ik, race))
                REG.setdefault(iid, {'label': lab, 'domain': 'civic', 'unit': 'percent', 'measure': meas, 'source': f'ACS 5-year {tb}', 'pulled_at': PULLED, 'race_definitions': {}})['race_definitions'][race] = RDEF[race]
                code, rl = RLAB[race]
                flag = None; reason = None; v = None; moe = None; num = None; den = None; raw_ = None
                if x:
                    den = round(x['den']); num = round(x['num'])
                    if x['den'] < 100:                           # data standard MIN_DENOMINATOR = 100 (docs/data-standard.md section 6); raw estimate + MOE kept for transparency
                        reason, flag = 'low_n', 'denominator_lt100_suppressed'; raw_ = round(x['value'], 2); moe = round(x['moe'], 2)
                    elif x['value'] > 100: reason, flag = 'high_moe', 'numerator_exceeds_universe_small_area_cells_estimated_independently'
                    else:
                        v = round(x['value'], 2); moe = round(x['moe'], 2)
                        cv = (x['moe'] / 1.645) / x['value'] if x['value'] else None
                        if cv is not None and cv > 0.4: flag = 'low_reliability_cv_gt40pct'
                elif (gid, ik, race) in mark and mark[(gid, ik, race)] == 0:
                    reason, flag, den = 'zero_population', 'universe_population_zero', 0
                elif (gid, ik, race) in mark:
                    reason, flag = 'api_no_estimate', 'census_api_returned_no_estimate'
                else:
                    reason, flag = 'api_no_estimate', 'geography_not_in_vintage_delineation'
                r = {'indicator_id': iid, 'indicator': lab, 'domain': 'civic', 'geo_type': level, 'geography_level': level,
                     'geography_id': gid, 'geography_name': gname, 'race_group': race, 'raceth': code, 'raceth_label': rl,
                     'year': vint, 'period': f'{vint - 4}-{vint}', 'value': v, 'unit': 'percent', 'numerator': num, 'denominator': den, 'moe': moe,
                     'suppressed': v is None, 'quality_flag': flag, 'source': f'ACS5-{vint}', 'vintage': f'{vint - 4}-{vint}', 'pulled_by': BY}
                if reason:
                    r['suppression_reason'] = reason
                    if reason == 'low_n' and x: r['raw_value_suppressed'] = raw_
                    if reason != 'high_moe': r.pop('quality_flag', None)       # flag would only repeat suppression_reason
                if level in ('zcta', 'place'):                                  # lean rows: provenance lives in manifests/justice.json
                    for k_ in ('raceth', 'period', 'vintage', 'pulled_by'): r.pop(k_, None)
                    r['quality_flag'] = r.get('quality_flag')
                out.append({k: u for k, u in r.items() if u is not None or k in ('value', 'suppressed')})
    return out

def uniq(rows, name):
    c = collections.Counter((r['indicator_id'], r['geography_id'], r['race_group'], r['year']) for r in rows)
    d = [k for k, n in c.items() if n > 1]; assert not d, (name, d[:3])
    bad = [r for r in rows if r['value'] is not None and not 0 <= r['value'] <= 100]; assert not bad, bad[:2]

ac = load('acs_civic.json'); az = load('acs_civic_zcta.json')
summary = {}
for vint in sorted({x['vintage'] for x in ac}):
    sc = [x for x in ac if x['vintage'] == vint and len(x['geo']) <= 5]
    geos = {'31': STATE_NAME}; geos.update(county_names)
    rows = build(sc, 'state', vint, {'31': STATE_NAME}) + build(sc, 'county', vint, county_names)
    uniq(rows, f'sc{vint}'); write_json(f'geo_indicators_civic_acs5_race_{vint}.json', rows); summary[f'state_county_{vint}'] = len(rows)
    pl = [x for x in ac if x['vintage'] == vint and len(x['geo']) == 7]
    if pl:
        pl = [dict(x, geo=PLACE_ALIAS.get(x['geo'], x['geo']), vintage_code=x['geo']) if x['geo'] in PLACE_ALIAS else x for x in pl]
        pg = {}; unb = {}
        for x in pl:
            b = BRIDGE.get(x['geo'])
            if not b: unb[x['geo']] = x['name']; continue            # place existed in this vintage but is not in geo_place_bridge.json (dissolved/renamed/unmapped): reported, not emitted
            pg[b['city_id']] = x['name'].replace(', Nebraska', '')
        if unb: summary[f'place_not_in_bridge_{vint}'] = unb
        pl = [x for x in pl if x['geo'] in BRIDGE]
        # re-key place rows to City:<Name>, keep 7-digit FIPS
        f2c = {g: BRIDGE[g]['city_id'] for g in {x['geo'] for x in pl}}
        pl2 = [dict(x, geo=f2c[x['geo']], fips7=x['geo']) for x in pl]
        prow = build(pl2, 'place', vint, pg)
        c2f = {v: k for k, v in f2c.items()}
        vc = {f2c[x['geo']]: x['vintage_code'] for x in pl if x.get('vintage_code') and x['geo'] in f2c}
        for r in prow:
            r['place_fips'] = c2f[r['geography_id']]
            if r['geography_id'] in vc: r['vintage_place_code'] = vc[r['geography_id']]       # code used by that ACS vintage
        uniq(prow, f'pl{vint}'); write_json(f'geo_indicators_civic_acs5_place_race_{vint}.json', prow); summary[f'place_{vint}'] = len(prow)
    zr = [x for x in az if x['vintage'] == vint]
    if not zr: summary[f'zcta_{vint}'] = 'not_published_by_api'; continue         # e.g. 2010 ACS 5-year has no ZCTA geography
    zg = {z: f'ZCTA5 {z}' for z in ZCTAS}
    zrow = build(zr, 'zcta', vint, zg)
    uniq(zrow, f'z{vint}'); write_json(f'geo_indicators_civic_acs5_zcta_race_{vint}.json', zrow); summary[f'zcta_{vint}'] = len(zrow)
mp = MANIFEST_DIR / 'justice.json'
m = json.loads(mp.read_text(encoding='utf8')); reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['updated_at'] = now_iso(); mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
print(json.dumps(summary))
_m = json.loads((MANIFEST_DIR / 'justice.json').read_text(encoding='utf8')); _m['sources']['acs_places_not_in_bridge'] = {k: v for k, v in summary.items() if k.startswith('place_not_in_bridge')}; (MANIFEST_DIR / 'justice.json').write_text(json.dumps(_m, indent=1, ensure_ascii=False), encoding='utf8')
