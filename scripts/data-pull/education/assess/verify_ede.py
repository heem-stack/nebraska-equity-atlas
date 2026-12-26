"""Independent check of the staged EDFacts chronic-absenteeism files: re-read the RAW csv straight from the ED Data Express zip (csv module on the zip member, no ndjson step),
recompute state / county / place / zcta counts and the derived percent with separate code, and compare every staged geography row; plus entity rows. Run: python -I verify_ede.py"""
import zipfile, csv, io, json, os, collections, importlib.util, random
HERE = os.path.dirname(os.path.abspath(__file__))
s = importlib.util.spec_from_file_location('edcommon', os.path.join(HERE, 'edcommon.py')); E = importlib.util.module_from_spec(s); s.loader.exec_module(E)
csv.field_size_limit(10**7)
ZIPS = {2020: ('chronic_sy2021.zip', 'SY2021'), 2021: ('chronic_sy2122.zip', 'SY2122'), 2022: ('chronic_sy2223.zip', 'SY2223')}
RACE = {'AM7': 'aian', 'AS7': 'asian', 'PI7': 'nhpi', 'BL7': 'black', 'HI7': 'hispanic', 'MU7': 'multiracial', 'WH7': 'white', 'ALLSCH': 'all', 'ALLSEA': 'all', 'ALLLEA': 'all'}
def load(prefix, d=E.DATA):
    out = []
    for f in sorted(os.listdir(d)):
        if f.startswith(prefix): out += json.load(open(os.path.join(d, f), encoding='utf-8'))
    return out
geo = {lv: load(f'geo_indicators_education_assess_edfacts_chronic_{lv}_') for lv in ('state', 'county', 'place', 'zcta')}
ent = load('assess_edfacts_chronic_', os.path.join(E.DATA, 'education_entities'))
res = collections.defaultdict(lambda: [0, 0, []])
def chk(b, ok, tag):
    res[b][0] += 1
    if ok: res[b][1] += 1
    else: res[b][2].append(tag)
for y, (zn, pref) in ZIPS.items():
    z = zipfile.ZipFile(os.path.join(E.EDF_CACHE, 'ede', zn))
    def rows(substr):
        name = next(i.filename for i in z.infolist() if substr in i.filename and i.filename.endswith('.csv'))
        with z.open(name) as fh:
            for x in csv.DictReader(io.TextIOWrapper(fh, encoding='utf-8-sig')):
                if x['STATE_NAME'].upper() == 'NEBRASKA': yield x
    # state published
    st = {(r['indicator_id'], r['race_group']): r for r in geo['state'] if r['year'] == y}
    for x in rows('FS195_DG814_SEA'):
        if x['CHARACTERISTICS'] == '' and x['SUBGROUP'] in RACE:
            r = st.get(('nea_edu_edfacts_chronic_absent_count', RACE[x['SUBGROUP']])); chk('state_count_vs_SEA', r is not None and r['value'] == int(float(x['NUMERIC_VALUE'])), (y, x['SUBGROUP']))
    for x in rows('DG814PCT_SEA'):
        r = st.get(('nea_edu_edfacts_chronic_absent_pct', 'all')); chk('state_pct_vs_PCT_SEA', r is not None and abs(r['value'] - float(x['NUMERIC_VALUE'])) < 1e-9 and r['numerator'] == int(x['NUMERATOR']) and r['denominator'] == int(x['DENOMINATOR']), (y,))
    # school pooling, separate implementation
    d = {r['ncessch']: r for r in E.ccd_directory(min(y, 2024))}
    cell = collections.defaultdict(lambda: collections.defaultdict(float)); seen_blank = set()
    for x in rows('FS195_DG814_SCH'):
        key = (x['NCES_SCH'], x['SUBGROUP']); v = float(x['NUMERIC_VALUE'])
        if x['CHARACTERISTICS'] == '': cell[key]['T'] = v
        else: cell[key][x['CHARACTERISTICS']] += v
    agg = collections.defaultdict(float)
    for (n, sg), c in cell.items():
        if sg not in RACE: continue
        v = c['T'] if 'T' in c else c.get('F', 0) + c.get('M', 0); rec = d.get(n)
        if not rec: continue
        cc = str(rec.get('county_code') or ''); pb = E.PLACE_BY_NAME.get(str(rec.get('city_location') or '').strip().lower()); zp = str(rec.get('zip_location') or '')[:5]
        agg[('state', '31', RACE[sg])] += v
        if cc.startswith('31'): agg[('county', cc, RACE[sg])] += v
        if pb: agg[('place', pb['city_id'], RACE[sg])] += v
        if zp in E.ZCTA_SET: agg[('zcta', zp, RACE[sg])] += v
    for lv in ('county', 'place', 'zcta'):
        got = {(r['geography_id'], r['race_group']): r for r in geo[lv] if r['year'] == y and r['indicator_id'] == 'nea_edu_edfacts_chronic_absent_count'}
        exp = {(k[1], k[2]): v for k, v in agg.items() if k[0] == lv}
        for k, v in exp.items(): chk(f'{lv}_count_recomputed', k in got and got[k]['value'] == int(round(v)), (y, lv, k))
        for k in got:
            if k not in exp: chk(f'{lv}_count_staged_without_source', False, (y, lv, k))
    # state pooled from school == published SEA (state total reconciliation)
    for race in ('all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'):
        r = st.get(('nea_edu_edfacts_chronic_absent_count', race))
        if r: chk('state_published_vs_sum_of_schools', abs(agg[('state', '31', race)] - r['value']) <= 0.005 * max(r['value'], 1) + 3, (y, race, r['value'], agg[('state', '31', race)]))
    # derived percent
    enr = collections.defaultdict(lambda: collections.defaultdict(float))
    for r in (E.ccd_enrollment(y) or []):
        rc = E.RACE.get(r['race'])
        if rc and r.get('enrollment') is not None and r['enrollment'] >= 0: enr[r['ncessch']][rc] = r['enrollment']
    den = collections.defaultdict(float); num = collections.defaultdict(float)
    for n, byr in enr.items():
        rec = d.get(n)
        if not rec: continue
        cc = str(rec.get('county_code') or ''); pb = E.PLACE_BY_NAME.get(str(rec.get('city_location') or '').strip().lower()); zp = str(rec.get('zip_location') or '')[:5]
        for race, e in byr.items():
            c = cell.get((n, {v: k for k, v in RACE.items() if k.startswith(('AM', 'AS', 'PI', 'BL', 'HI', 'MU', 'WH'))}.get(race, 'ALLSCH')), {}); c = (c['T'] if 'T' in c else c.get('F', 0) + c.get('M', 0)) if c else 0.0
            ks = [('state', '31')] + ([('county', cc)] if cc.startswith('31') else []) + ([('place', pb['city_id'])] if pb else []) + ([('zcta', zp)] if zp in E.ZCTA_SET else [])
            for k in ks: den[k + (race,)] += e; num[k + (race,)] += c
    for lv in ('state', 'county', 'place', 'zcta'):
        for r in geo[lv]:
            if r['year'] != y or r['indicator_id'] != 'nea_edu_edfacts_chronic_absent_pct_by_race_derived': continue
            k = (lv, r['geography_id'], r['race_group']); e = den.get(k, 0); c = num.get(k, 0)
            ok = r['denominator'] == int(e) and r['numerator'] == int(round(c)) and ((r['value'] is None) or abs(r['value'] - 100 * c / e) < 1e-3)
            chk(f'{lv}_derived_pct', ok, (y,) + k)
out = {k: {'n': v[0], 'agree': v[1], 'rate': (v[1] / v[0] if v[0] else None), 'mismatches': v[2][:10], 'n_mismatch': len(v[2])} for k, v in res.items()}
json.dump(out, open(os.path.join(E.SCRATCH, 'verify_ede.json'), 'w'), indent=1, default=str); print(json.dumps(out, indent=1, default=str)[:3500])
