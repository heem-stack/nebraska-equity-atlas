"""Independent verification of the staged CRDC extended series against the Urban Institute Education Data Portal API (a different publisher path: Urban re-reads the CRDC, uses its own
race/sex long format and codes -1 missing / -2 not applicable / -3 suppressed).  Different code path: no use of crdc_core/crdc_catalog; staged JSON files are read as published,
Urban rows are re-aggregated here from school level with the CCD directory (county, city, ZIP) and compared cell by cell.
Seeded sample (seed 20261224): every staged COUNT cell that has an Urban counterpart is a candidate; N cells are drawn at random (all state cells are always checked).
Usage: python -I verify_crdc.py [--n 1200] [--out report.json]"""
import sys, os, json, random, collections, re, glob, hashlib, argparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from urban_fetch import get_all
from pathlib import Path
ROOT = Path(__file__).resolve().parents[4]; DATA = ROOT / 'public' / 'data'
ap = argparse.ArgumentParser(); ap.add_argument('--n', type=int, default=1200); ap.add_argument('--out', default='C:/Users/meeha/gate-scratch/stat-verify/topic-education/crdc/verify_report.json')
ap.add_argument('--stage', default=''); args = ap.parse_args()
STAGE = Path(args.stage) if args.stage else DATA
UY = {2012: 2011, 2014: 2013, 2016: 2015, 2018: 2017, 2021: 2020, 2022: 2021}       # staged END year -> Urban START year
CCDY = {2012: 2011, 2014: 2013, 2016: 2015, 2018: 2017, 2021: 2020, 2022: 2021}
RC = {1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial'}
RS = 'schools/crdc/{e}/?fips=31'

R = lambda mid, ep, fields, univ='all', filt=None: dict(mid=mid, kind='race', ep=ep, fields=fields, univ=univ, filt=filt)
S_ = lambda mid, ep, fields: dict(mid=mid, kind='sch', ep=ep, fields=fields, univ='all', filt=None)
ALLD = lambda r: r.get('disability') == 99 and r.get('lep') in (99, None)
CHECKS = [
    R('ap_any', '{y}/race/sex', ['enrl_AP'], 'hs'), R('ib_enrolled', '{y}/race/sex', ['enrl_IB'], 'hs'), R('ap_science', '{y}/race/sex', ['enrl_AP_science'], 'hs'), R('ap_math', '{y}/race/sex', ['enrl_AP_math'], 'hs'),
    R('ap_computer_science', '{y}/race/sex', ['enrl_AP_compsci'], 'hs'),
    R('satact_tested', '{y}/race/sex', ['students_SAT_ACT'], 'hs'), R('dual_enrolled', '{y}/race/sex', ['enrl_dual_enrollment'], 'hs'),
    R('chronic_absent', '{y}/race/sex', ['students_chronically_absent'], 'all', lambda r: r.get('disability') == 99 and r.get('lep') == 99 and r.get('homeless') in (99, None)),
    R('hb_sex_reported', '{y}/race/sex', ['students_report_harass_sex'], 'all', ALLD), R('hb_disability_reported', '{y}/race/sex', ['students_report_harass_dis'], 'all', ALLD),
    R('hb_sex_disciplined', '{y}/race/sex', ['students_disc_harass_sex'], 'all', ALLD), R('hb_race_disciplined', '{y}/race/sex', ['students_disc_harass_race'], 'all', ALLD),
    R('hb_disability_disciplined', '{y}/race/sex', ['students_disc_harass_dis'], 'all', ALLD),
    R('oos_days_missed', '{y}/race/sex', ['days_suspended'], 'all', ALLD),
    R('calculus_enrolled', '{y}/race/sex', ['enrl_calculus'], 'hs'), R('physics_enrolled', '{y}/race/sex', ['enrl_physics'], 'hs'), R('chemistry_enrolled', '{y}/race/sex', ['enrl_chemistry'], 'hs'),
    R('biology_enrolled', '{y}/race/sex', ['enrl_biology'], 'hs'), R('geometry_enrolled', '{y}/race/sex', ['enrl_geometry'], 'hs'), R('algebra2_enrolled', '{y}/race/sex', ['enrl_algebra2'], 'hs'),
    R('advanced_math_enrolled', '{y}/race/sex', ['enrl_advanced_math'], 'hs'),
    S_('teachers_certified_fte', '{y}', ['teachers_certified_fte']), S_('teachers_first_year_fte', '{y}', ['teachers_first_year_fte']),
    S_('teachers_second_year_fte', '{y}', ['teachers_second_year_fte']), S_('teachers_absent_over_10_days_fte', '{y}', ['teachers_absent_fte']), S_('counselors_fte', '{y}', ['counselors_fte']),
    S_('nurses_fte', '{y}', ['nurses_fte']), S_('psychologists_fte', '{y}', ['psychologists_fte']), S_('social_workers_fte', '{y}', ['social_workers_fte']),
    S_('security_officers_fte', '{y}', ['law_enforcement_fte']), S_('security_guards_fte', '{y}', ['security_guard_fte']),
    S_('offense_rape', '{y}', ['rape_incidents']), S_('offense_sexual_battery', '{y}', ['sexual_battery_incidents']),
    S_('offense_robbery', '{y}', ['robbery_w_weapon_incidents', 'robbery_w_firearm_incidents', 'robbery_no_weapon_incidents']),
    S_('offense_attack_with_weapon', '{y}', ['attack_w_weapon_incidents', 'attack_w_firearm_incidents']), S_('offense_attack_without_weapon', '{y}', ['attack_no_weapon_incidents']),
    S_('offense_threat_with_weapon', '{y}', ['threats_w_weapon_incidents', 'threats_w_firearm_incidents']), S_('offense_threat_without_weapon', '{y}', ['threats_no_weapon_incidents']),
    S_('offense_firearm_possession', '{y}', ['possession_firearm_incidents']),
    S_('hb_allegations_sex', '{y}', ['allegations_harass_sex']), S_('hb_allegations_race', '{y}', ['allegations_harass_race']), S_('hb_allegations_disability', '{y}', ['allegations_harass_disability']),
    S_('hb_allegations_sexual_orientation', '{y}', ['allegations_harass_orientation']), S_('hb_allegations_religion', '{y}', ['allegations_harass_religion']),
    S_('personnel_spending', '{y}', ['salaries_total']), S_('nonpersonnel_spending', '{y}', ['expenditures_nonpersonnel']),
]
EP = {  # check mid -> Urban endpoint family (the template above is completed per measure)
    'ap_any': 'ap-ib-enrollment', 'ib_enrolled': 'ap-ib-enrollment', 'ap_science': 'ap-ib-enrollment', 'ap_math': 'ap-ib-enrollment', 'ap_computer_science': 'ap-ib-enrollment',
    'satact_tested': 'sat-act-participation', 'dual_enrolled': 'dual-enrollment', 'chronic_absent': 'chronic-absenteeism',
    'restraint_physical': 'restraint-and-seclusion', 'restraint_mechanical': 'restraint-and-seclusion', 'seclusion': 'restraint-and-seclusion',
    'hb_sex_reported': 'harassment-or-bullying', 'hb_disability_reported': 'harassment-or-bullying', 'hb_sex_disciplined': 'harassment-or-bullying', 'hb_race_disciplined': 'harassment-or-bullying',
    'hb_disability_disciplined': 'harassment-or-bullying', 'oos_days_missed': 'suspensions-days',
    'calculus_enrolled': 'math-and-science', 'physics_enrolled': 'math-and-science', 'chemistry_enrolled': 'math-and-science', 'biology_enrolled': 'math-and-science', 'geometry_enrolled': 'math-and-science',
    'algebra2_enrolled': 'math-and-science', 'advanced_math_enrolled': 'math-and-science'}
for c in CHECKS:
    if c['mid'] in EP:
        c['family'] = EP[c['mid']]
    elif c['mid'].startswith(('teachers_', 'counselors', 'nurses', 'psychologists', 'social_workers', 'security_')):
        c['family'] = 'teachers-staff'
    elif c['mid'].startswith('offense_'):
        c['family'] = 'offenses'
    elif c['mid'].startswith('hb_allegations'):
        c['family'] = 'harassment-or-bullying'; c['ep'] = '{y}/allegations'
    else:
        c['family'] = 'school-finance'
    if c['family'] == 'harassment-or-bullying' and c['kind'] == 'race':
        c['ep'] = '{y}/race/sex'
    if c['family'] == 'restraint-and-seclusion':
        c['ep'] = '{y}/disability/race/sex'


def fnum(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


_cache = {}


def urows(c, uy):
    route = RS.format(e=c['family'] + '/' + c['ep'].format(y=uy))
    if route not in _cache:
        try:
            _cache[route] = get_all(route)
        except Exception as e:
            _cache[route] = None; print('FETCH FAIL', route, str(e)[:80], flush=True)
    return _cache[route]


def ccd(year):
    for suf in ('&per_page=10000', '&per_page=1500'):
        url = f'https://educationdata.urban.org/api/v1/schools/ccd/directory/{year}/?fips=31{suf}'
        f = ROOT / 'scripts' / 'data-pull' / '.cache' / 'ccd' / (hashlib.sha1(url.encode()).hexdigest() + '.json')
        if f.exists():
            return {s['ncessch']: s for s in json.loads(f.read_text(encoding='utf8'))['results']}


bridge = {b['name'].strip().lower(): b['city_id'] for b in json.loads((DATA / 'geo_place_bridge.json').read_text(encoding='utf-8-sig'))}
zset = {z['zip'] for z in json.loads((DATA / 'geo_zip_crosswalk.json').read_text(encoding='utf-8-sig'))['zips'] if z['status'] == 'zcta_current'}


def units(d, nc):
    u = [('state', '31'), ('district', nc[:7])]
    if d:
        cc = str(d.get('county_code') or '')
        if cc.startswith('31'):
            u.append(('county', cc))
        pb = bridge.get(str(d.get('city_location') or '').strip().lower())
        if pb:
            u.append(('place', pb))
        z = str(d.get('zip_location') or '')[:5]
        if z in zset:
            u.append(('zcta', z))
    return u


# ---- staged index (count rows only) --------------------------------------------------------------------------------------------------------------------------------------
def load_staged():
    idx = {}
    files = glob.glob(str(STAGE / 'geo_indicators_education_crdc_ext_*.json')) + glob.glob(str(STAGE / 'education_entities' / 'crdc_ext_*.json'))
    for f in files:
        if '_school_' in f:
            continue
        for r in json.loads(Path(f).read_text(encoding='utf8')):
            if r['indicator_id'].endswith('_count') or r['indicator_id'] in ('nea_edu_crdc_personnel_spending_usd', 'nea_edu_crdc_nonpersonnel_spending_usd'):
                idx[(r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], r['year'])] = r
    return idx


def main():
    random.seed(20261224)
    idx = load_staged(); print('staged count cells indexed', len(idx), flush=True)
    # additivity: state = sum of districts (same schools); sum of counties <= state (schools without a CCD county are not in any county)
    ad = collections.defaultdict(lambda: collections.defaultdict(float)); adn = collections.defaultdict(lambda: collections.defaultdict(int))
    for (iid, lv, gid, race, y), r in idx.items():
        if lv in ('state', 'county', 'district'):
            ad[(iid, race, y)][lv] += float(r['value']); adn[(iid, race, y)][lv] += 1
    add_res = collections.Counter(); add_bad = []
    for k, v in ad.items():
        if 'state' in v and 'district' in v:
            add_res['state_vs_district_checked'] += 1
            if abs(v['state'] - v['district']) <= 0.06 * max(1, adn[k]['district']) * (1 if 'fte' in k[0] or 'spending' in k[0] or 'salary' in k[0] else 0) + 0.5:
                add_res['state_vs_district_ok'] += 1
            else:
                add_bad.append(dict(key=list(k), state=v['state'], district_sum=v['district']))
        if 'state' in v and 'county' in v:
            add_res['county_le_state_checked'] += 1
            if v['county'] <= v['state'] + 0.5:
                add_res['county_le_state_ok'] += 1
            else:
                add_bad.append(dict(key=list(k), state=v['state'], county_sum=v['county']))
    print('additivity', dict(add_res), flush=True)
    enr_cache = {}; not_published = []
    comp = []   # candidate comparisons: dict
    for c in CHECKS:
        for my, uy in UY.items():
            if c['mid'] == 'chronic_absent' and my == 2022:
                continue   # staged FROM the Urban API (single path): comparing it with itself would prove nothing
            rows = urows(c, uy)
            if not rows:
                continue
            if not any((fnum(r.get(f)) or 0) > 0 for r in rows for f in c['fields']):
                print('SKIP (Urban publishes no positive value for this measure and year)', c['mid'], my, flush=True); not_published.append([c['mid'], my, len(rows)]); continue
            d = ccd(CCDY[my]); n_valid = 0
            if c['kind'] == 'race':
                filt = c['filt'] or (lambda r: True)
                tmp = collections.defaultdict(dict); ncmap = {}
                for r in rows:
                    if not filt(r) or r.get('race') not in RC or r.get('sex') not in (1, 2):
                        continue
                    vs = [fnum(r.get(f)) for f in c['fields']]
                    cid = r.get('crdc_id') or r['ncessch']; ncmap[cid] = r['ncessch']   # school identity = crdc_id: Urban maps a CRDC placeholder id (...99998) onto the same ncessch as the real school
                    tmp[cid][(RC[r['race']], r['sex'])] = (None if any(v is None or v < 0 for v in vs) else sum(vs))
                # school x race value = male + female (both valid)
                sv = {}
                for nc, m in tmp.items():
                    for slug in RC.values():
                        a, b = m.get((slug, 1)), m.get((slug, 2))
                        sv.setdefault(nc, {})[slug] = (a + b) if (a is not None and b is not None) else None
                    vals = [sv[nc][s] for s in RC.values()]
                    sv[nc]['all'] = sum(vals) if all(v is not None for v in vals) else None
                if c['univ'] == 'all' or True:
                    if my not in enr_cache:
                        er = get_all(RS.format(e='enrollment/' + f'{uy}/race/sex')); t = collections.defaultdict(dict)
                        for r in er:
                            if r.get('race') in RC and r.get('sex') in (1, 2) and r.get('disability') in (99, None) and r.get('lep') in (99, None):
                                v = fnum(r.get('enrollment_crdc')); t[r.get('crdc_id') or r['ncessch']][(RC[r['race']], r['sex'])] = (v if v is not None and v >= 0 else None)
                        ev = {}
                        for nc, m in t.items():
                            for slug in RC.values():
                                a, b = m.get((slug, 1)), m.get((slug, 2)); ev.setdefault(nc, {})[slug] = (a + b) if (a is not None and b is not None) else None
                            vals = [ev[nc][s] for s in RC.values()]; ev[nc]['all'] = sum(vals) if all(v is not None for v in vals) else None
                        enr_cache[my] = ev
                    ev = enr_cache[my]
                agg = collections.defaultdict(lambda: [0.0, 0.0]); present = set(sv)
                for cid, m in sv.items():
                    nc = ncmap[cid]; dd = d.get(nc); hs = bool(dd) and (fnum(dd.get('highest_grade_offered')) or -9) >= 9
                    for slug, v in m.items():
                        e = ev.get(cid, {}).get(slug)
                        if e is None:
                            continue
                        if c['univ'] == 'all' and v is None:
                            continue
                        if c['univ'] == 'hs' and v is None and not hs:
                            continue
                        for u in units(dd, nc):
                            a = agg[(u[0], u[1], slug)]
                            a[0] += (v or 0.0); a[1] += e
                for (lv, gid, slug), (nu, de) in agg.items():
                    key = (f"nea_edu_crdc_{c['mid']}_" + ("usd" if c["mid"] in ("personnel_spending", "nonpersonnel_spending") else "count"), lv, gid, slug, my)
                    if key in idx:
                        comp.append(dict(key=key, urban_num=nu, urban_den=de, univ=c['univ'], kind='race', mid=c['mid'], present=None))
            else:
                agg = collections.defaultdict(lambda: [0.0, 0.0])
                for r in rows:
                    vs = [fnum(r.get(f)) for f in c['fields']]
                    if any(v is None or v < 0 for v in vs):
                        continue
                    nc = r['ncessch']
                    for u in units(d.get(nc), nc):
                        a = agg[(u[0], u[1], 'all')]; a[0] += sum(vs); a[1] += 1
                for (lv, gid, slug), (nu, de) in agg.items():
                    key = (f"nea_edu_crdc_{c['mid']}_" + ("usd" if c["mid"] in ("personnel_spending", "nonpersonnel_spending") else "count"), lv, gid, slug, my)
                    if key in idx:
                        comp.append(dict(key=key, urban_num=nu, urban_den=de, univ='sch', kind='sch', mid=c['mid']))
        print('check', c['mid'], 'candidates so far', len(comp), flush=True)
    st = [x for x in comp if x['key'][1] == 'state']
    rest = [x for x in comp if x['key'][1] != 'state']
    sample = st + random.sample(rest, min(args.n, len(rest)))
    import crdc_core as CC, crdc_catalog as CK   # used ONLY to explain residuals (schools Urban does not publish), never to produce the compared values
    res = collections.Counter(); bad = []; _mine = {}; _recs = {}
    def mine_vals(mid, my):
        if (mid, my) not in _mine:
            if my not in _recs:
                _recs[my] = CC.load_year(my)
            recs, cols = _recs[my]
            spec = next(sp for sp in CK.SPECS if sp['mid'] == mid)
            fn = CK.make_fn(spec, my, cols)
            _mine[(mid, my)] = {k: fn(r) for k, r in recs.items()} if fn else {}
        return _mine[(mid, my)]
    _uv = {}
    def urban_valid(mid, my, race):
        if (mid, my, race) not in _uv:
            c = next(cc for cc in CHECKS if cc['mid'] == mid); filt = c['filt'] or (lambda r: True); t = collections.defaultdict(dict)
            for r in (urows(c, UY[my]) or []):
                if not filt(r) or r.get('sex') not in (1, 2):
                    continue
                if c['kind'] == 'race' and RC.get(r.get('race')) != race and race != 'all':
                    continue
                vs = [fnum(r.get(f)) for f in c['fields']]
                if not any(v is None or v < 0 for v in vs):
                    t[r.get('crdc_id') or r['ncessch']][(r.get('race'), r['sex'])] = sum(vs)
            _uv[(mid, my, race)] = {k for k, m in t.items() if m} if c['kind'] == 'sch' else {k for k, m in t.items() if len(m) >= (14 if race == 'all' else 2)}
        return _uv[(mid, my, race)]
    def urban_ids(mid, my):
        c = next(cc for cc in CHECKS if cc['mid'] == mid)
        rows = urows(c, UY[my]) or []
        return {(r.get('crdc_id') or r['ncessch']) for r in rows}
    for x in sample:
        r = idx[x['key']]; iid, lv, gid, race, my = x['key']; tol = 0.051 * 20 if x['kind'] == 'sch' else 0.5
        dn = float(r['value']) - x['urban_num']; dd_ = float(r['denominator']) - x['urban_den']
        num_ok = abs(dn) <= tol; den_ok = abs(dd_) <= 0.5
        res['n'] += 1
        status = 'agree'
        if not (num_ok and den_ok):
            mid = x['mid']; mv = mine_vals(mid, my); uid = urban_ids(mid, my); d = ccd(CCDY[my]); en = en_nu = en_de = en_z = 0.0
            valid = urban_valid(mid, my, race)
            for k, out_ in mv.items():
                if not out_:
                    continue
                v = out_.get(race) if x['kind'] == 'race' else out_.get('all')
                if not v:
                    continue
                inunit = (lv, gid) in units(d.get(k), k)
                if (k not in uid or k[7:] >= '99990' or k not in d) and inunit:
                    en_nu += v[0]; en_de += v[1]
                elif k in uid and k not in valid and v[0] == 0 and inunit:
                    en_z += v[1]        # school the CRDC file reports as zero through a skip pattern (no event / no program): Urban shows no value
            nm_expl = abs(dn - en_nu) <= tol; dn_expl = abs(dd_ - en_de - en_z) <= 0.5 or abs(dd_ - en_de) <= 0.5 or (x['univ'] == 'hs' and abs(dd_) <= 0.02 * max(1.0, float(r['denominator'])))
            if (num_ok or nm_expl) and (den_ok or dn_expl):
                status = 'explained: ' + ('schools Urban does not publish (CRDC-only ids such as 99997-99999 or schools missing from CCD) ' if (not num_ok or not den_ok) and (en_nu or en_de) else '') + ('zero-filled skip-pattern schools (value 0 in the CRDC file, no value in Urban) ' if (not den_ok and en_z and abs(dd_ - en_de - en_z) <= 0.5) else '') + ('; hs universe definition (CRDC grade flags vs CCD highest grade, within 2%)' if (not den_ok and x['univ'] == 'hs' and abs(dd_ - en_de) > 0.5) else '')
            else:
                status = 'UNEXPLAINED'
        res[status.split(':')[0]] += 1; res['num_exact'] += num_ok; res['den_exact'] += den_ok
        if status != 'agree':
            bad.append(dict(key=list(x['key']), status=status, staged_value=r['value'], urban_num=round(x['urban_num'], 3), staged_den=r['denominator'], urban_den=round(x['urban_den'], 3), univ=x['univ'], mid=x['mid']))
    out = {'additivity': dict(add_res), 'additivity_exceptions': add_bad[:100], 'candidates': len(comp), 'sample': len(sample), 'state_cells': len(st), 'results': {str(k): v for k, v in res.items()}, 'disagreements': bad, 'n_disagree': len(bad), 'n_unexplained': sum(1 for b_ in bad if b_['status'] == 'UNEXPLAINED'), 'urban_not_published': not_published}
    Path(args.out).write_text(json.dumps(out, indent=1), encoding='utf8')
    print(json.dumps({k: out[k] for k in ('candidates', 'sample', 'state_cells', 'results', 'n_disagree', 'n_unexplained', 'additivity')}, indent=1))


if __name__ == '__main__':
    main()
