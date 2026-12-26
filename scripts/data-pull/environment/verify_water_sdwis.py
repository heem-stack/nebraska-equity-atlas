"""Independent verification of the staged SDWIS measures (pull_water_sdwa.py, built from the ECHO bulk CSVs) against a DIFFERENT
endpoint and parser: the EPA Envirofacts REST tables (water_envirofacts_fetch.py). Code here deliberately does not import the puller.

Checks (every compared cell is counted; a seeded random sample of 300 staged cells per check family is also listed):
 A. system roster: for every NE system, type, activity, population served, primary source and county list (bulk vs Envirofacts) ->
    rate by field.
 B. violation records present in both sources: category, health-based flag, rule family, contaminant, compliance begin date.
 C. county x year cells of 'health-based violations that began in the year' and 'monitoring/reporting violations that began' recomputed
    from Envirofacts for years where the two sources overlap (>= 2016) -> exact-match rate; years 2000-2015 are reported separately
    (Envirofacts keeps only part of the archived history, see report).
 D. snapshot cells (active systems by type, CWS population served) recomputed from Envirofacts roster.
 E. Lead and Copper Rule: sample ids shared by both sources -> result agreement; county-year 90th-percentile max recomputed.
Usage: python -I scripts/data-pull/environment/verify_water_sdwis.py   -> prints a JSON summary, writes <scratch>/water/verify_sdwis.json
"""
import collections
import csv
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, SCRATCH  # noqa: E402

E = os.path.join(SCRATCH, 'water', 'envirofacts')
D = os.path.join(SCRATCH, 'water', 'ne')
SEED = 20261224


def ej(t):
    return json.load(open(os.path.join(E, t + '.json'), encoding='utf-8'))


def bc(t):
    return list(csv.DictReader(open(os.path.join(D, t + '.csv'), encoding='utf-8', newline='')))


def ymd(s):  # both '2005-07-01 00:00:00' and '07/01/2005'
    if not s:
        return None
    if '/' in s:
        m, d, y = s.split('/')
        return int(y)
    return int(s[:4])


def staged(name_glob):
    import glob
    rows = []
    for f in glob.glob(os.path.join(OUT, name_glob)):
        rows += json.load(open(f, encoding='utf-8'))
    return rows


def rate(ok, n):
    return {'n': n, 'agree': ok, 'rate': None if not n else round(ok / n, 5)}


def main():
    res = {}
    rnd = random.Random(SEED)
    # ---- A. roster -----------------------------------------------------------------------------------------------------
    b = {r['PWSID']: r for r in bc('SDWA_PUB_WATER_SYSTEMS')}
    e = {r['pwsid']: r for r in ej('WATER_SYSTEM')}
    fields = {'type': ('PWS_TYPE_CODE', 'pws_type_code'), 'activity': ('PWS_ACTIVITY_CODE', 'pws_activity_code'), 'source': ('PRIMARY_SOURCE_CODE', 'primary_source_code'),
              'pop_served': ('POPULATION_SERVED_COUNT', 'population_served_count')}
    A = {'systems_bulk': len(b), 'systems_envirofacts': len(e), 'only_bulk': len(set(b) - set(e)), 'only_envirofacts': len(set(e) - set(b))}
    diffs = []
    for k, (bf, ef) in fields.items():
        ok = n = 0
        for pw in set(b) & set(e):
            bv, ev = (b[pw][bf] or None), e[pw][ef]
            bv = None if bv is None else str(int(float(bv))) if k == 'pop_served' else bv
            ev = None if ev is None else str(int(ev)) if k == 'pop_served' else ev
            n += 1
            ok += bv == ev
            if bv != ev and len(diffs) < 15:
                diffs.append((pw, k, bv, ev))
        A[k] = rate(ok, n)
    # county lists
    cb = collections.defaultdict(set)
    for r in bc('SDWA_GEOGRAPHIC_AREAS'):
        if r['AREA_TYPE_CODE'] == 'CN' and r['PWSID'] in b:
            cb[r['PWSID']].add('31' + r['ANSI_ENTITY_CODE'].zfill(3))
    ce = collections.defaultdict(set)
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    name2fips = {x['name'].replace(' County, NE', '').lower(): x['geography_id'] for x in cw if x['geography_type'] == 'county'}
    unmapped = collections.Counter()
    for r in ej('GEOGRAPHIC_AREA'):  # Envirofacts leaves ansi_entity_code empty: map the county name instead
        if 'CN' in (r.get('area_type_code') or '') and r.get('county_served'):
            for nm in r['county_served'].split(','):  # a few rows hold a comma list of counties
                f = name2fips.get(nm.strip().lower())
                if f:
                    ce[r['pwsid']].add(f)
                else:
                    unmapped[nm] += 1
    A_unmapped = dict(unmapped)
    n = ok = 0
    for pw in set(b) & set(e):
        n += 1
        ok += cb.get(pw, set()) == ce.get(pw, set())
        if cb.get(pw, set()) != ce.get(pw, set()) and len(diffs) < 30:
            diffs.append((pw, 'counties', sorted(cb.get(pw, [])), sorted(ce.get(pw, []))))
    A['county_set'] = rate(ok, n)
    A['envirofacts_county_names_unmapped'] = A_unmapped
    A['sample_differences'] = diffs
    res['A_roster'] = A

    # ---- B. violation records in both -----------------------------------------------------------------------------------
    bv = {}
    for r in bc('SDWA_VIOLATIONS_ENFORCEMENT'):
        if r['VIOLATION_ID']:
            bv.setdefault((r['PWSID'], r['VIOLATION_ID']), r)
    ev = {(r['pwsid'], r['violation_id']): r for r in ej('VIOLATION')}
    both = set(bv) & set(ev)
    B = {'bulk_records': len(bv), 'envirofacts_records': len(ev), 'in_both': len(both), 'only_bulk': len(set(bv) - set(ev)), 'only_envirofacts': len(set(ev) - set(bv))}
    byyr = collections.defaultdict(lambda: [0, 0, 0])
    for k, r in bv.items():
        y = ymd(r['NON_COMPL_PER_BEGIN_DATE'] or r['COMPL_PER_BEGIN_DATE'])
        byyr[y][0] += 1
        byyr[y][1] += k in ev
    for k, r in ev.items():
        byyr[ymd(r['compl_per_begin_date'])][2] += k not in bv
    B['by_begin_year_[bulk, bulk_also_in_envirofacts, envirofacts_only]'] = {str(y): v for y, v in sorted(byyr.items()) if y and y >= 2000}
    for k, (bf, ef) in {'category': ('VIOLATION_CATEGORY_CODE', 'violation_category_code'), 'health_based': ('IS_HEALTH_BASED_IND', 'is_health_based_ind'),
                        'rule_family': ('RULE_FAMILY_CODE', 'rule_family_code'), 'contaminant': ('CONTAMINANT_CODE', 'contaminant_code')}.items():
        B[k] = rate(sum((bv[x][bf] or None) == (ev[x][ef] or None) for x in both), len(both))
    B['compliance_begin_date'] = rate(sum(ymd(bv[x]['COMPL_PER_BEGIN_DATE']) == ymd(ev[x]['compl_per_begin_date']) and
                                          (bv[x]['COMPL_PER_BEGIN_DATE'][:2] == ev[x]['compl_per_begin_date'][5:7]) for x in both), len(both))
    res['B_violation_records'] = B

    # ---- C. county x year started counts from Envirofacts ------------------------------------------------------------------
    cnty = ce  # pwsid -> counties (Envirofacts own geographic table)
    cnt = {'hb': collections.Counter(), 'mr': collections.Counter()}
    for (pw, vid), r in ev.items():
        y = ymd(r['compl_per_begin_date'])
        cat = r['violation_category_code']
        if r['rule_family_code'] == '500':  # 'Not Federally Regulated' state-only violations: published by Envirofacts, not in the ECHO bulk file
            res.setdefault('C_excluded_rule_family_500_records', collections.Counter())[cat + '/hb=' + str(r['is_health_based_ind'])] += 1
            continue
        for g in cnty.get(pw, []):
            if r['is_health_based_ind'] == 'Y':
                cnt['hb'][(g, y)] += 1
            if cat in ('MR', 'MON', 'RPT'):
                cnt['mr'][(g, y)] += 1
    st = staged('geo_indicators_environment_water_sdwis_county*.json')
    want = {'nea_env_water_hb_violations': 'hb', 'nea_env_water_monitoring_violations': 'mr'}
    C = {}
    cells = [x for x in st if x['indicator_id'] in want and x['value'] is not None]
    for label, lo, hi in (('years_2016_2025', 2016, 2025), ('years_2000_2015', 2000, 2015)):
        sub = [x for x in cells if lo <= x['year'] <= hi]
        ok = sum(int(x['value']) == cnt[want[x['indicator_id']]][(x['geography_id'], x['year'])] for x in sub)
        C[label] = rate(ok, len(sub))
        C[label + '_seeded_sample_300'] = None
        samp = rnd.sample(sub, min(300, len(sub)))
        C[label + '_seeded_sample_300'] = rate(sum(int(x['value']) == cnt[want[x['indicator_id']]][(x['geography_id'], x['year'])] for x in samp), len(samp))
        bad = [(x['indicator_id'][12:], x['geography_id'], x['year'], int(x['value']), cnt[want[x['indicator_id']]][(x['geography_id'], x['year'])]) for x in sub
               if int(x['value']) != cnt[want[x['indicator_id']]][(x['geography_id'], x['year'])]]
        C[label + '_mismatch_examples_[ind,county,year,staged,envirofacts]'] = bad[:12]
        C[label + '_mismatch_staged_gt_envirofacts_share'] = None if not bad else round(sum(1 for z in bad if z[3] > z[4]) / len(bad), 3)
    res['C_county_year_started'] = C

    # ---- D. snapshot cells ---------------------------------------------------------------------------------------------------
    D_ = {}
    act = {pw: r for pw, r in e.items() if r['pws_activity_code'] == 'A'}
    exp = collections.defaultdict(collections.Counter)
    for pw, r in act.items():
        cs = sorted(ce.get(pw, []))
        for g in cs:
            exp['nea_env_water_systems_active'][g] += 1
            exp['nea_env_water_cws_active' if r['pws_type_code'] == 'CWS' else ('nea_env_water_ntncws_active' if r['pws_type_code'] == 'NTNCWS' else 'nea_env_water_tncws_active')][g] += 1
            if r['pws_type_code'] == 'CWS':
                exp['nea_env_water_cws_pop_served'][g] += (r['population_served_count'] or 0) / len(cs)
    snap = [x for x in st if x['indicator_id'] in exp and x['year'] == 2026 and x['value'] is not None]
    ok = sum(abs(x['value'] - exp[x['indicator_id']][x['geography_id']]) < 0.51 for x in snap)
    D_['snapshot_cells'] = rate(ok, len(snap))
    D_['mismatches'] = [(x['indicator_id'], x['geography_id'], x['value'], exp[x['indicator_id']][x['geography_id']]) for x in snap
                        if abs(x['value'] - exp[x['indicator_id']][x['geography_id']]) >= 0.51][:10]
    res['D_snapshot'] = D_

    # ---- E. LCR -------------------------------------------------------------------------------------------------------------------
    sid = {}
    for r in ej('LCR_SAMPLE'):
        sid[(r['pwsid'], r['sample_id'])] = ymd(r['sampling_end_date'])
    erows = collections.defaultdict(dict)
    for r in ej('LCR_SAMPLE_RESULT'):
        if r['contaminant_code'] in ('PB90', 'CU90') and r['sample_measure'] is not None:
            erows[(r['pwsid'], r['sample_id'])][r['contaminant_code']] = float(r['sample_measure'])
    bl = {}
    for r in bc('SDWA_LCR_SAMPLES'):
        if r['CONTAMINANT_CODE'] in ('PB90', 'CU90') and r['SAMPLE_MEASURE']:
            bl.setdefault((r['PWSID'], r['SAMPLE_ID']), {})[r['CONTAMINANT_CODE']] = float(r['SAMPLE_MEASURE'])
    shared = set(bl) & set(erows)
    E_ = {'bulk_samples': len(bl), 'envirofacts_samples': len(erows), 'shared': len(shared)}
    n = ok = 0
    for k in shared:
        for c, v in bl[k].items():
            if c in erows[k]:
                n += 1
                ok += abs(v - erows[k][c]) < 1e-9
    E_['result_value_agreement'] = rate(ok, n)
    lc = collections.defaultdict(float)
    for (pw, s), vals in erows.items():
        y = sid.get((pw, s))
        if y is None or not (2000 <= y <= 2025):
            continue
        for g in ce.get(pw, []):
            if 'PB90' in vals:
                lc[(g, y)] = max(lc[(g, y)], vals['PB90'] * 1000)
    lst = [x for x in staged('geo_indicators_environment_lead_lcr_county*.json') if x['indicator_id'] == 'nea_env_lead_p90_max' and x['year'] >= 2016]
    ok = sum(abs(x['value'] - lc[(x['geography_id'], x['year'])]) < 1e-6 for x in lst)
    E_['county_year_lead_p90_max_2016_2025'] = rate(ok, len(lst))
    res['E_lcr'] = E_
    # ---- F. place cells (city-served names) from Envirofacts, years >= 2016 -----------------------------------------------------
    pb = json.load(open(os.path.join(OUT, 'geo_place_bridge.json'), encoding='utf-8-sig'))
    nrm = lambda t: ''.join(ch for ch in t.upper() if ch.isalnum())  # noqa: E731
    pidx = collections.defaultdict(list)
    for x in pb:
        pidx[nrm(x['name'])].append(x['city_id'])
    pe = collections.defaultdict(set)
    for r in ej('GEOGRAPHIC_AREA'):
        if 'CT' in (r.get('area_type_code') or '') and r.get('city_served') and r.get('state_served') in ('NE', None, ''):
            m = pidx.get(nrm(r['city_served']))
            if m and len(m) == 1:
                pe[r['pwsid']].add(m[0])
    pc = {'hb': collections.Counter(), 'mr': collections.Counter()}
    for (pw, vid), r in ev.items():
        if r['rule_family_code'] == '500':
            continue
        y = ymd(r['compl_per_begin_date'])
        for g in pe.get(pw, []):
            if r['is_health_based_ind'] == 'Y':
                pc['hb'][(g, y)] += 1
            if r['violation_category_code'] in ('MR', 'MON', 'RPT'):
                pc['mr'][(g, y)] += 1
    pst = [x for x in staged('geo_indicators_environment_water_sdwis_place*.json') if x['indicator_id'] in want and x['year'] >= 2016]
    ok = sum(int(x['value']) == pc[want[x['indicator_id']]][(x['geography_id'], x['year'])] for x in pst)
    res['F_place_year_started_2016_2025'] = rate(ok, len(pst))
    print(json.dumps(res, indent=1, default=str))
    json.dump(res, open(os.path.join(SCRATCH, 'water', 'verify_sdwis.json'), 'w'), indent=1, default=str)


if __name__ == '__main__':
    main()
