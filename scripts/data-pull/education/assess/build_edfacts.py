"""EDFacts (Urban Institute Education Data Portal) -> staged geography files + district/school entity files.
Series: state-assessment reading/language-arts and math proficiency (ranges), and the 4-year adjusted cohort graduation rate (ranges).
Read raw responses from the shared source cache (written by pull_edfacts.mjs); writes only the staged files.
Usage: python -I build_edfacts.py [--only assessments|acgr] [--no-entities]"""
import importlib.util, sys, os, json, collections, time
HERE = os.path.dirname(os.path.abspath(__file__))
def _imp(n, f):
    s = importlib.util.spec_from_file_location(n, os.path.join(HERE, f)); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
E = _imp('edcommon', 'edcommon.py'); I = _imp('ids_edfacts', 'ids_edfacts.py')
T0 = time.time()
ENT_DIR = os.path.join(E.DATA, 'education_entities')
os.makedirs(ENT_DIR, exist_ok=True)
ASSESS_YEARS = [2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2020]
GRAD_YEARS = list(range(2010, 2020))
GRADES = [99, 3, 4, 5, 6, 7, 8, 9]
SCHOOL_ENTITY_YEARS = {2020, 2018, 2017}      # latest three collections at school level (volume rule); older years district level only
SRC_A = 'U.S. Dept. of Education EDFacts state assessments via Urban Institute Education Data Portal'
SRC_G = 'U.S. Dept. of Education EDFacts adjusted cohort graduation rates via Urban Institute Education Data Portal'
SUPP = {-1: 'missing_or_not_reported_by_source', -2: 'not_applicable_per_source', -3: 'suppressed_by_source_privacy'}
onlyarg = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None
do_ent = '--no-entities' not in sys.argv

def period(y): return f'{y}-{str(y + 1)[2:]}'
def vint(y): return f'SY{period(y)}'

def subgroup_of(x):
    if x['race'] != 99: return ('race', E.RACE.get(x['race'], f"race_{x['race']}"))
    if x['sex'] != 99: return ('sg', {1: 'male', 2: 'female'}.get(x['sex'], f"sex_{x['sex']}"))
    for k in ('lep', 'disability', 'econ_disadvantaged', 'homeless', 'migrant', 'foster_care', 'military_connected'):
        if x.get(k) == 1:
            return ('sg', {'lep': 'english_learner'}.get(k, k))
    return ('race', 'all')

# ---- school directory per year (county / city / ZIP / locale) with nearest-year fallback ----
DIR = {}
def directory(y):
    if y not in DIR:
        d = E.ccd_directory(y) or E.urban_json(f'schools/ccd/directory/{y}/')
        DIR[y] = {r['ncessch']: r for r in (d or [])}
    return DIR[y]
def school_rec(ncessch, y):
    d = directory(y)
    if ncessch in d: return d[ncessch], None
    for dy in sorted(range(2009, 2025), key=lambda a: abs(a - y)):
        if dy == y: continue
        try:
            dd = directory(dy)
        except Exception: continue
        if ncessch in dd: return dd[ncessch], dy
    return None, None
def district_county(y):
    c = collections.defaultdict(collections.Counter)
    for r in directory(y).values():
        if str(r.get('county_code') or '').startswith('31'): c[r['leaid']][r['county_code']] += 1
    return {k: v.most_common(1)[0][0] for k, v in c.items()}

class Acc:
    def __init__(self): self.d = collections.defaultdict(list); self.names = {}; self.extra = {}
    def add(self, key, item, name, extra): self.d[key].append(item); self.names[key] = name; self.extra[key] = extra

def mk(iid, label, lvl, gid, gname, race, y, value, unit, source, extra=None):
    r = {'indicator_id': iid, 'indicator': label, 'domain': 'education', 'geography_id': gid, 'geography_level': lvl}
    if gname: r['geography_name'] = gname
    if extra and extra.get('place_fips'): r['place_fips'] = extra['place_fips']
    r.update({'race_group': race, 'raceth_label': E.RACE_LABEL.get(race, race), 'year': y, 'period': period(y), 'value': value, 'unit': unit})
    return r

STATS = collections.Counter(); TALLY = {}
def pct_rows(kind_ids, label_fn, accs, source, years, wr_by_level, minn=100):
    """turn pooled range bounds into rows (pct + count)."""
    for key, items in accs.d.items():
        (subj, lvl, gid, grp, y) = key
        gkind, gname_ = grp       # ('race','black') or ('sg','econ_disadvantaged')
        P = E.pool_ranges(items)
        if P['N'] == 0 and not P['k_pub'] and not P['k_sup']: STATS['pooled_empty'] += 1; continue
        race = gname_ if gkind == 'race' else 'all'
        sg = None if gkind == 'race' else gname_
        pid = kind_ids('pct', subj, sg); cid = kind_ids('count', subj, sg)
        name = accs.names[key]; extra = accs.extra[key]
        N = P['N']
        lo, hi = P['low'], P['high']
        row = mk(pid, label_fn('pct', subj, sg), lvl, gid, name, race, y, None, 'percent_0_100', source, extra)
        row['denominator'] = N; row['numerator'] = None
        if lo is not None:
            row['range_low'] = round(lo, 2); row['range_high'] = round(hi, 2)
        wsh = round(P['n_sup'] / N, 3) if N else None
        row['quality_flag'] = f"range_midpoint;withheld_share={wsh}"
        row['source'] = source; row['vintage'] = vint(y)
        tally = TALLY.setdefault((pid, lvl, race), collections.Counter())
        if N < minn:
            row['suppressed'] = True; row['suppression_reason'] = 'low_n'; STATS['pct_low_n'] += 1; tally['suppressed_low_n'] += 1
            if N < 10 or (sg is not None and lvl != 'state'):    # volume rule: tallied in the ledger, row not written
                tally['suppressed_not_written'] += 1; STATS['pct_low_n_not_written'] += 1; continue
        elif hi - lo > 20: row['suppressed'] = True; row['suppression_reason'] = 'range_wider_than_20_points'; STATS['pct_wide'] += 1; tally['suppressed_wide'] += 1
        else:
            row['value'] = round((lo + hi) / 2, 2); row['suppressed'] = False; row['value_is_midpoint'] = (hi - lo) > 1e-9; STATS['pct_ok'] += 1; tally['ok'] += 1
        wr_by_level[lvl].add(row)
        if gkind == 'race' and sg is None:   # exact tested/cohort counts by race
            c = mk(cid, label_fn('count', subj, None), lvl, gid, name, race, y, N, 'count', source, extra)
            c['suppressed'] = False; c['quality_flag'] = 'administrative_count'; TALLY.setdefault((cid, lvl, race), collections.Counter())['ok'] += 1
            c['source'] = source; c['vintage'] = vint(y)
            wr_by_level[lvl].add(c)


WINDOWS_A = [(2009, 2010, 2011), (2012, 2013, 2014), (2015, 2016, 2017), (2018, 2020)]
WINDOWS_G = [(2010, 2011, 2012), (2013, 2014, 2015), (2016, 2017, 2018)]
def pooled_rows(kind_ids, label_fn, accs, source, windows, wr_by_level, minn=100):
    """Rule 8: pooled multi-year series (separate ids, suffix _pooled3yr). Items (n, low, high) of the collections of a window are concatenated per unit and group and pooled with the same
    sum(n x bound)/sum(n) rule (counts pooled, never percentages); race groups only; non-overlapping windows."""
    wacc = collections.defaultdict(list); names = {}; extras = {}
    for key, items in accs.d.items():
        (subj, lvl, gid, grp, y) = key
        if grp[0] != 'race': continue
        for w in windows:
            if y in w and len(w) > 1:
                k2 = (subj, lvl, gid, grp[1], w); wacc[k2] += items; names[k2] = accs.names[key]; extras[k2] = accs.extra[key]
    for (subj, lvl, gid, race, w), items in wacc.items():
        P = E.pool_ranges(items)
        if P['N'] == 0: continue
        N = P['N']; lo, hi = P['low'], P['high']
        pid = kind_ids('pct', subj, None) + '_pooled3yr'
        y_end = max(w); lab = label_fn('pct', subj, None).replace('(EDFacts, midpoint of reported range)', 'pooled over up to three collections (EDFacts, midpoint of reported range)')
        row = mk(pid, lab, lvl, gid, names[(subj, lvl, gid, race, w)], race, y_end, None, 'percent_0_100', source, extras[(subj, lvl, gid, race, w)])
        row['period'] = f"{period(min(w))} to {period(y_end)}" if len(w) > 1 else period(y_end)
        row.update({'denominator': N, 'numerator': None, 'range_low': round(lo, 2), 'range_high': round(hi, 2), 'pooled': True, 'pool_definition': 'collections ' + ', '.join(period(x) for x in w) + '; tested students and range bounds pooled (sum of n x bound / sum of n)',
                    'source': source, 'vintage': 'SY' + row['period'], 'quality_flag': f"range_midpoint;withheld_share={round(P['n_sup'] / N, 3)};pooled_collections={len(w)}"})
        tally = TALLY.setdefault((pid, lvl, race), collections.Counter())
        if N < minn:
            row['suppressed'] = True; row['suppression_reason'] = 'low_n'; tally['suppressed_low_n'] += 1
            if N < 10: tally['suppressed_not_written'] += 1; continue
        elif hi - lo > 20: row['suppressed'] = True; row['suppression_reason'] = 'range_wider_than_20_points'; tally['suppressed_wide'] += 1
        else: row['value'] = round((lo + hi) / 2, 2); row['suppressed'] = False; row['value_is_midpoint'] = (hi - lo) > 1e-9; tally['ok'] += 1
        wr_by_level[lvl].add(row)

def run_assessments():
    acc = Acc(); ent_d = []; ent_s = []
    for y in ASSESS_YEARS:
        dc = district_county(y)
        for lvl_api in ('schools', 'school-districts'):
            for g in GRADES:
                for dt in ('race', 'sex', 'special-populations'):
                    rows = E.urban_json(f'{lvl_api}/edfacts/assessments/{y}/grade-{g}/{dt}/')
                    if rows is None: STATS['missing_raw'] += 1; print('MISSING', lvl_api, y, g, dt); continue
                    for x in rows:
                        kind, sgv = subgroup_of(x)
                        if (kind, sgv) == ('race', 'all') and dt != 'race': continue
                        for subj in ('read', 'math'):
                            n = x.get(f'{subj}_test_num_valid'); lo = x.get(f'{subj}_test_pct_prof_low'); hi = x.get(f'{subj}_test_pct_prof_high'); mid = x.get(f'{subj}_test_pct_prof_midpt')
                            if n is None and lo is None: STATS['row_nodata'] += 1; continue
                            # ---- geography aggregation (school level, grade 99 only) ----
                            if lvl_api == 'schools' and g == 99:
                                rec, fb = school_rec(x['ncessch'], y)
                                if rec is None: STATS['school_no_directory'] += 1; continue
                                if fb: STATS['school_dir_fallback_year'] += 1
                                geo = E.school_geo(rec, y)
                                for (lv, gid, gn, ex) in E.geo_targets(geo):
                                    key = (subj, lv, gid, (kind, sgv), y)
                                    acc.d[key].append((n, lo, hi)); acc.names[key] = gn; acc.extra[key] = ex
                            # ---- entity rows ----
                            if not do_ent: continue
                            if lo is None or lo == -2: STATS['ent_skipped_na'] += 1; continue
                            if (lvl_api == 'school-districts' and (g == 99 or (kind, sgv) == ('race', 'all'))) or (lvl_api == 'schools' and g == 99 and y in SCHOOL_ENTITY_YEARS):
                                race = sgv if kind == 'race' else 'all'; sg = None if kind == 'race' else sgv
                                iid = I.assess_id(subj, sg); lab = I.assess_label(subj, sg)
                                r = {'indicator_id': iid, 'indicator': lab, 'domain': 'education'}
                                if lvl_api == 'schools':
                                    rec, fb = school_rec(x['ncessch'], y); geo = E.school_geo(rec, y) if rec else {}
                                    r.update({'geography_id': x['ncessch'], 'geography_level': 'school', 'geography_name': x.get('school_name'), 'leaid': x['leaid'], 'district': x.get('lea_name'),
                                              'county_fips': geo.get('county'), 'city': geo.get('city'), 'zip': geo.get('zip'), 'locale': (E.LOCALE.get(x['ncessch'], {}).get('locale_by_year', {}) or {}).get(str(y))})
                                else:
                                    r.update({'geography_id': x['leaid'], 'geography_level': 'school_district', 'geography_name': x.get('lea_name'), 'county_fips': dc.get(x['leaid'])})
                                r.update({'race_group': race, 'raceth_label': E.RACE_LABEL.get(race, race), 'year': y, 'period': period(y), 'grade_edfacts': g})
                                if lo >= 0:
                                    r.update({'value': mid if mid is not None and mid >= 0 else None, 'range_low': lo, 'range_high': hi, 'value_is_midpoint': hi != lo, 'suppressed': False})
                                    r['quality_flag'] = 'range_midpoint' if hi != lo else 'exact_whole_percent'
                                else:
                                    r.update({'value': None, 'suppressed': True, 'suppression_reason': SUPP.get(lo, f'source_code_{lo}'), 'quality_flag': f'source_code_{lo}'})
                                r.update({'unit': 'percent_0_100', 'denominator': n if (n is not None and n >= 0) else None, 'numerator': None, 'source': SRC_A, 'vintage': vint(y)})
                                (ent_s if lvl_api == 'schools' else ent_d).append(r)
        print('assessments year', y, 'done', round(time.time() - T0), 's', flush=True)
    return acc, ent_d, ent_s

def run_grad():
    acc = Acc(); ent_d = []; ent_s = []
    for y in GRAD_YEARS:
        dc = district_county(y)
        for lvl_api in ('schools', 'school-districts'):
            rows = E.urban_json(f'{lvl_api}/edfacts/grad-rates/{y}/')
            if rows is None: print('MISSING grad', lvl_api, y); continue
            for x in rows:
                kind, sgv = subgroup_of({**x, 'sex': 99, 'migrant': 99, 'military_connected': 99})
                n = x.get('cohort_num'); lo = x.get('grad_rate_low'); hi = x.get('grad_rate_high'); mid = x.get('grad_rate_midpt')
                if n is None and lo is None: STATS['grad_nodata'] += 1; continue
                if lvl_api == 'schools':
                    rec, fb = school_rec(x['ncessch'], y)
                    if rec is None: STATS['grad_school_no_directory'] += 1; continue
                    geo = E.school_geo(rec, y)
                    for (lv, gid, gn, ex) in E.geo_targets(geo):
                        key = ('acgr', lv, gid, (kind, sgv), y); acc.d[key].append((n, lo, hi)); acc.names[key] = gn; acc.extra[key] = ex
                if not do_ent or lo is None or lo == -2: continue
                if lvl_api == 'school-districts' or y in SCHOOL_ENTITY_YEARS or y == 2019:
                    race = sgv if kind == 'race' else 'all'; sg = None if kind == 'race' else sgv
                    r = {'indicator_id': I.grad_id(sg), 'indicator': I.grad_label(sg), 'domain': 'education'}
                    if lvl_api == 'schools':
                        rec, fb = school_rec(x['ncessch'], y); geo = E.school_geo(rec, y) if rec else {}
                        r.update({'geography_id': x['ncessch'], 'geography_level': 'school', 'geography_name': x.get('school_name'), 'leaid': x['leaid'], 'district': x.get('lea_name'),
                                  'county_fips': geo.get('county'), 'city': geo.get('city'), 'zip': geo.get('zip'), 'locale': (E.LOCALE.get(x['ncessch'], {}).get('locale_by_year', {}) or {}).get(str(y))})
                    else:
                        r.update({'geography_id': x['leaid'], 'geography_level': 'school_district', 'geography_name': x.get('lea_name'), 'county_fips': dc.get(x['leaid'])})
                    r.update({'race_group': race, 'raceth_label': E.RACE_LABEL.get(race, race), 'year': y, 'period': period(y)})
                    if lo >= 0:
                        r.update({'value': mid if mid is not None and mid >= 0 else None, 'range_low': lo, 'range_high': hi, 'value_is_midpoint': hi != lo, 'suppressed': False, 'quality_flag': 'range_midpoint' if hi != lo else 'exact_whole_percent'})
                    else:
                        r.update({'value': None, 'suppressed': True, 'suppression_reason': SUPP.get(lo, f'source_code_{lo}'), 'quality_flag': f'source_code_{lo}'})
                    r.update({'unit': 'percent_0_100', 'denominator': n if (n is not None and n >= 0) else None, 'numerator': None, 'source': SRC_G, 'vintage': vint(y)})
                    (ent_s if lvl_api == 'schools' else ent_d).append(r)
        print('grad year', y, 'done', round(time.time() - T0), 's', flush=True)
    return acc, ent_d, ent_s

def emit(accs, kind_ids, label_fn, source, years, prefix_stem, yr_range, ent_d, ent_s, ent_stem):
    stem_is_assess = prefix_stem == 'edfacts_assessments'
    wr = {lv: E.Writer(f'geo_indicators_education_assess_{prefix_stem}_{lv}_{yr_range}', E.DATA) for lv in ('state', 'county', 'place', 'zcta')}
    pct_rows(kind_ids, label_fn, accs, source, years, wr)
    pooled_rows(kind_ids, label_fn, accs, source, WINDOWS_A if stem_is_assess else WINDOWS_G, wr)
    files = []
    for lv, w in wr.items(): files += w.flush()
    if do_ent:
        for name, rows, lvlname in ((f'assess_{ent_stem}_district_{yr_range}', ent_d, 'district'), (f'assess_{ent_stem}_school_{"2017_2020" if ent_stem=="edfacts_assessments" else "2017_2019"}', ent_s, 'school')):
            w = E.Writer(name, ENT_DIR); w.rows = rows; files += [(f'education_entities/{a}', b, c) for a, b, c in w.flush()]
    return files

res = []
if onlyarg in (None, 'assessments'):
    acc, ed, es = run_assessments()
    def kid(kind, subj, sg): return I.assess_id(subj, sg, kind)
    res += emit(acc, kid, lambda kind, subj, sg: I.assess_label(subj, sg, kind), SRC_A, ASSESS_YEARS, 'edfacts_assessments', '2009_2020', ed, es, 'edfacts_assessments')
if onlyarg in (None, 'acgr'):
    acc, ed, es = run_grad()
    def gid_(kind, subj, sg): return I.grad_id(sg, kind)
    res += emit(acc, gid_, lambda kind, subj, sg: I.grad_label(sg, kind), SRC_G, GRAD_YEARS, 'edfacts_acgr', '2010_2019', ed, es, 'edfacts_acgr')
print(json.dumps(STATS, indent=1))
tot = 0
for n, r, b in res: print(f'{n}: {r} rows {b/1e6:.2f} MB'); tot += b
print('total MB', round(tot / 1e6, 1), 'elapsed s', round(time.time() - T0))
json.dump({'files': res, 'stats': STATS, 'tally': {'|'.join(k): dict(v) for k, v in TALLY.items()}}, open(os.path.join(E.SCRATCH, f'build_edfacts_{onlyarg or "all"}.json'), 'w'), indent=1)
