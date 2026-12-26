"""Phase-2 builders (complete grids, suppressed rows carry suppression_reason, nothing dropped or imputed):
  A. ACS civic by race at TRACT level, vintages 2020-2024     -> geo_indicators_civic_acs5_tract_race_{v}.json        (553 tracts x 46 cells)
  (ACS PLACE vintages 2015-2024 are built by 07c; existing registered files are skipped unless FORCE_REWRITE=1)
  C. Decennial group quarters by race, TRACT 2020             -> geo_indicators_criminal_justice_census_gq_tract_2020.json   (2010 tracts differ from the site's 2020 crosswalk -> not emitted)
  D. Decennial group quarters by race, PLACE 2010 + 2020      -> geo_indicators_criminal_justice_census_gq_place_2010.json + _2020.json (one file per census year, under the 25 MiB per-file limit)
Run order: 07 -> 07b -> 07c(state/county/zcta) -> 07d.   07c no longer writes place files (this script does)."""
import sys, re, collections, importlib.util, os
sys.path.insert(0, os.path.dirname(__file__))
from _jcommon import *
spec = importlib.util.spec_from_file_location('c07', os.path.join(os.path.dirname(__file__), '07c_build_civic_acs_grid.py'))
src = open(os.path.join(os.path.dirname(__file__), '07c_build_civic_acs_grid.py'), encoding='utf8').read()
head = src[:src.index("ac = load('acs_civic.json')")]               # helpers + build() from 07c without executing its main section
ns = {'__file__': os.path.join(os.path.dirname(__file__), '07c_build_civic_acs_grid.py')}
exec(compile(head, '07c_head', 'exec'), ns)
build, uniq, REG, BRIDGE, RLAB, RDEF, IND, load = ns['build'], ns['uniq'], ns['REG'], ns['BRIDGE'], ns['RLAB'], ns['RDEF'], ns['IND'], ns['load']
FORCE_REWRITE = os.environ.get('FORCE_REWRITE') == '1'
_write_json = write_json
def write_json(name, rows):                       # registered files are not rewritten unless FORCE_REWRITE=1
    ONLY = set(filter(None, os.environ.get('FORCE_REWRITE_ONLY', '').split(',')))      # exact registered file names the owner approved for rewrite
    if (OUT / name).exists() and not FORCE_REWRITE and name not in ONLY: print('skip existing file', name); return
    _write_json(name, rows)
xw = json.loads((OUT / 'geo_crosswalk.json').read_text(encoding='utf-8-sig'))
TRACTS = sorted({r['geography_id'] for r in xw if r['geography_type'] == 'tract' and not r.get('legacy')})      # 2020-boundary tracts (wiring appended 19 legacy 2010 tracts)
summary = {}
def uniq_dup(rows, name):
    c = collections.Counter((r['indicator_id'], r['geography_id'], r['race_group'], r['year']) for r in rows)
    d = [k for k, n in c.items() if n > 1]; assert not d, (name, d[:3])
def lean(rows):
    for r in rows:
        for k in ('raceth', 'period', 'vintage', 'pulled_by', 'geo_code_long'): r.pop(k, None)
    return rows
# ---- A. ACS tracts
at = load('acs_civic_tract.json')
tnames = {x['geo']: x['name'] for x in at if x.get('name')}
for vint in sorted({x['vintage'] for x in at}):
    sub = [x for x in at if x['vintage'] == vint]
    tg = {t: tnames.get(t, f'Census Tract {t}') for t in TRACTS}
    rows = build(sub, 'tract', vint, tg); uniq(rows, f'tract{vint}'); write_json(f'geo_indicators_civic_acs5_tract_race_{vint}.json', rows); summary[f'acs_tract_{vint}'] = len(rows)
# ---- A2. ACS tracts 2015-2019 on 2010 tract boundaries (ids now all in the crosswalk as legacy tracts)
at2 = load('acs_civic_tract_2010b.json') + (load('acs_civic_tract_2010c.json') if (CACHE / 'acs_civic_tract_2010c.json').exists() else [])
tn2 = {}
for x in at2:
    if x.get('name'): tn2[(x['vintage'], x['geo'])] = x['name']
for vint in sorted({x['vintage'] for x in at2}):
    sub = [x for x in at2 if x['vintage'] == vint]
    ids = sorted({x['geo'] for x in sub})
    tg = {t: tn2.get((vint, t), f'Census Tract {t}') for t in ids}
    rows = build(sub, 'tract', vint, tg)
    for r in rows: r['tract_boundaries'] = '2010'
    uniq(rows, f'tract{vint}'); write_json(f'geo_indicators_civic_acs5_tract_race_{vint}.json', rows); summary[f'acs_tract_{vint}'] = len(rows)
# ---- C/D. decennial GQ tract (2020) + place (2010, 2020)
GQ_INDS = [('gq_adult_correctional', 'nea_cj_gq_adult_correctional', 'Residents of adult correctional facilities'), ('gq_juvenile', 'nea_cj_gq_juvenile_facility', 'Residents of juvenile facilities'),
           ('gq_institutionalized', 'nea_cj_gq_institutionalized', 'Residents of institutional group quarters (all types)')]
SLUGS = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'all']
SRCG = {2010: 'Census 2010 SF1', 2020: 'Census 2020 DHC'}
def gq_grid(dq, level, geo_ids, name_of, years, idmap=None, extra=None):
    out = []
    for yr in years:
        recs = {}
        for gk, rec in dq.get(str(yr), {}).items():
            lv, gid = gk.split(':')
            if lv != level: continue
            key = idmap.get(gid) if idmap else gid
            if key: recs[key] = (gid, rec)
        for g in geo_ids:
            gid0, rec = recs.get(g, (None, None))
            for _, ind, lab in GQ_INDS:
                for sl in SLUGS:
                    for sfx, unit in (('_count', 'count'), ('_per100k', 'per_100k')):
                        key_ = {'gq_adult_correctional': 'gq_adult_correctional', 'nea_cj_gq_juvenile_facility': 'gq_juvenile'}.get(ind, None)
                        field = {'nea_cj_gq_adult_correctional': 'gq_adult_correctional', 'nea_cj_gq_juvenile_facility': 'gq_juvenile', 'nea_cj_gq_institutionalized': 'gq_institutionalized'}[ind]
                        race_key = 'white_nh' if sl == 'white' else sl
                        x = (rec or {}).get(race_key)
                        code, rl = RLAB[sl]
                        ttl = lab + (' - count' if unit == 'count' else ' per 100,000 residents of the same race')
                        r = {'indicator_id': ind + sfx, 'indicator': ttl, 'domain': 'criminal_justice', 'geo_type': level, 'geography_level': level, 'geography_id': g, 'geography_name': name_of(g, rec),
                             'race_group': sl, 'raceth_label': rl, 'year': yr, 'unit': unit, 'source': SRCG[yr]}
                        if extra: r.update(extra(g, gid0))
                        n = None if x is None else x.get(field); pop = None if x is None else (x.get('pop') or 0)
                        if n is None:
                            r.update(value=None, suppressed=True, suppression_reason='api_no_estimate')
                        elif unit == 'count':
                            r.update(value=n, suppressed=False)
                            if yr == 2020: r['quality_flag'] = 'dp_noise_2020' if False else None
                        else:
                            if pop < 100:
                                r.update(value=None, suppressed=True, suppression_reason='zero_population' if not pop else 'low_n', numerator=n, denominator=pop)
                                if pop: r['raw_value_suppressed'] = round(n / pop * 1e5, 1)
                            else:
                                r.update(value=round(n / pop * 1e5, 1), suppressed=False, numerator=n, denominator=pop)
                                if n / pop * 1e5 > 10000: r['quality_flag'] = 'rate_gt10pct_prison_location_artifact'
                        r = {k: v for k, v in r.items() if v is not None or k in ('value', 'suppressed')}
                        out.append(r)
    return out
dqt = json.loads((CACHE / 'decennial_gq_tract.json').read_text(encoding='utf8'))['data']
tn = {}
for gk, rec in dqt.get('2020', {}).items(): tn[gk.split(':')[1]] = rec.get('_name')
rows = gq_grid(dqt, 'tract', TRACTS, lambda g, rec: (rec or {}).get('_name') or tn.get(g) or f'Census Tract {g}', [2020])
uniq_dup(rows, 'gq_tract'); write_json('geo_indicators_criminal_justice_census_gq_tract_2020.json', rows); summary['gq_tract_2020'] = len(rows)
ids10 = sorted(g.split(':')[1] for g in dqt.get('2010', {}))
tn10 = {g.split(':')[1]: rec.get('_name') for g, rec in dqt.get('2010', {}).items()}
rows = gq_grid(dqt, 'tract', ids10, lambda g, rec: (rec or {}).get('_name') or tn10.get(g) or f'Census Tract {g}', [2010])
for r in rows: r['tract_boundaries'] = '2010'
uniq_dup(rows, 'gq_tract2010'); write_json('geo_indicators_criminal_justice_census_gq_tract_2010.json', rows); summary['gq_tract_2010'] = len(rows)
dqp = json.loads((CACHE / 'decennial_gq_place.json').read_text(encoding='utf8'))['data']
f2c = {b['place_fips']: b['city_id'] for b in BRIDGE.values()}
c2f = {v: k for k, v in f2c.items()}
CITY = sorted(c2f)
miss = {y: sorted(g.split(':')[1] for g in dqp.get(str(y), {}) if g.startswith('place:') and g.split(':')[1] not in f2c) for y in (2010, 2020)}
pnm = {}
for y in ('2010', '2020'):
    for gk, rec in dqp.get(y, {}).items():
        f = gk.split(':')[1]
        if f in f2c: pnm[f2c[f]] = (rec.get('_name') or '').replace(', Nebraska', '')
rows = gq_grid(dqp, 'place', CITY, lambda g, rec: pnm.get(g) or g.replace('City:', ''), [2010, 2020], idmap=f2c, extra=lambda g, gid0: {'place_fips': c2f[g]})
uniq_dup(rows, 'gq_place')
for _y in (2010, 2020): write_json(f'geo_indicators_criminal_justice_census_gq_place_{_y}.json', [r for r in rows if r['year'] == _y])   # one file per census year: the 2010+2020 file was 29.9 MB, over the 25 MiB Cloudflare Pages per-file limit
summary['gq_place'] = len(rows)
summary['gq_place_ids_not_in_bridge'] = {k: len(v) for k, v in miss.items()}
mp = MANIFEST_DIR / 'justice.json'; m = json.loads(mp.read_text(encoding='utf8')); reg = m['sources'].get('indicator_registry', {}); reg.update(REG); m['sources']['indicator_registry'] = reg
m['sources']['phase2_tract_place'] = {'script': '05c_census_acs_civic_tract.py, 04_census_decennial_gq.py tract|place, 07d_build_tract_place_files.py', 'pulled_at': now_iso(), 'summary': summary,
    'known_limits': ['ACS tract: vintages 2020-2024 only (2020 tract boundaries). 2015-2019 vintages use 2010 tracts: 19 of 532 ids are not in the site crosswalk and boundaries differ -> not emitted.',
                     'Decennial GQ tract: 2020 only (2010 SF1 tracts are 2010 boundaries).', 'Decennial GQ place: places absent from a decade (incorporation changes) appear as api_no_estimate rows; Census places not in geo_place_bridge.json are not emitted (counts in summary).',
                     'Tract-level race cells are mostly small: universe < 100 is suppressed (low_n) with the raw estimate kept in raw_value_suppressed.']}
mp.write_text(json.dumps(m, indent=1, ensure_ascii=False), encoding='utf8')
print(json.dumps(summary))
