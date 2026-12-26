"""Independent verification of the staged CDC Tracking Network water, blood-lead, radon and private-well cells (pull_water_epht.py).
Different request shape (ONE county, or a 30-tract batch, per call instead of 93 counties / 200 tracts), a different parser (the displayed
text of each value, not dataValue) and separately written aggregation. Seeded sample of counties/tracts; every staged cell of the sampled
geographies is compared. Plus a semantic cross-check against the SDWIS bulk violations (EPHT 'above the limit' vs a health-based
violation for the same contaminant). One EPHT request per >= 5 s (common.epht_json).
Usage: python -I scripts/data-pull/environment/verify_water_epht.py  -> JSON summary, <scratch>/water/verify_epht.json"""
import collections
import csv
import glob
import json
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, SCRATCH, epht_json, ne_tracts  # noqa: E402

B = 'https://ephtracking.cdc.gov/apigateway/api/v1'
YEARS = ','.join(str(y) for y in range(2000, 2026))
SEED = 20261224
CWSM = {'arsenic': 769, 'nitrate': 776, 'uranium': 822, 'radium': 817, 'tthm': 783, 'haa5': 790}


def staged(pattern):
    rows = []
    for f in glob.glob(os.path.join(OUT, pattern)):
        rows += json.load(open(f, encoding='utf-8'))
    return rows


def text_num(s):
    m = re.search(r'-?\d[\d,]*\.?\d*', s or '')
    return float(m.group(0).replace(',', '')) if m else None


def call(m, strat, gt, items):
    g = epht_json(f'{B}/getCoreHolder/{m}/{strat}/{gt}/{items}/{YEARS}/0/0')
    out = []
    for k, v in g.items():
        if k.endswith('TableResult') or k == 'tableResult':
            out += v or []
    return [r for r in out if (r.get('parentGeo') in (None, 'Nebraska'))]


def main():
    rnd = random.Random(SEED)
    res = {}
    counties = [f'31{c:03d}' for c in range(1, 186, 2)]
    samp = rnd.sample(counties, 8)
    res['sampled_counties_cws'] = samp
    st = staged('geo_indicators_environment_water_epht_cws_county.json')
    by = collections.defaultdict(dict)
    for x in st:
        by[x['indicator_id']][(x['geography_id'], x['year'])] = x
    tot = ok = 0
    bad = []
    per = {}
    for key, m in CWSM.items():
        n0 = ok0 = 0
        for g in samp:
            rows = call(m, 2, 2, g)
            sysrows = {}
            for r in rows:
                if r['geoId'] != g or r.get('displayValue') in (None, '', 'No Data'):
                    continue
                ro = {t.split(':', 1)[0].strip(): t.split(':', 1)[1].strip() for t in (r.get('rollover') or []) if ':' in t}
                v = text_num(r.get('displayValue'))
                if v is None or 'PWS ID' not in ro:
                    continue
                sysrows[(int(r['temporal']), ro['PWS ID'])] = (v, text_num(ro.get('Population Served')), r.get('category'))
            years = {y for y, _ in sysrows}
            for y in years:
                rs = [v for (yy, p), v in sysrows.items() if yy == y]
                exp = {'systems_tested': len(rs), 'systems_over_mcl': sum(1 for v in rs if v[2] == 'Greater than MCL'), 'max': max(v[0] for v in rs)}
                pops = [(v[1], v[0]) for v in rs if v[1]]
                tp = sum(p for p, _ in pops)
                if tp:
                    exp['wmean'] = sum(p * x for p, x in pops) / tp
                    exp['people_over_mcl_share'] = 100.0 * sum(v[1] or 0 for v in rs if v[2] == 'Greater than MCL') / tp
                exp['over_mcl_share'] = 100.0 * exp['systems_over_mcl'] / exp['systems_tested']
                for suf, e in exp.items():
                    row = by.get(f'nea_env_water_{key}_{suf}', {}).get((g, y))
                    if row is None:
                        continue  # indicator not staged for this contaminant (non-main set) or no staged row
                    n0 += 1
                    good = row['value'] is not None and abs(row['value'] - e) < (0.0006 if suf in ('max', 'wmean') else 0.0011)
                    ok0 += good
                    if not good and len(bad) < 15:
                        bad.append((key, suf, g, y, row['value'], round(e, 4)))
            # staged cells for this county with no fresh counterpart
        per[key] = {'n': n0, 'agree': ok0}
        tot += n0
        ok += ok0
    res['cws_county_cells'] = {'n': tot, 'agree': ok, 'rate': round(ok / tot, 5) if tot else None, 'per_contaminant': per, 'disagreements': bad}

    # ---- blood lead, radon: sampled counties, each staged cell vs displayed text ------------------------------------------
    samp2 = rnd.sample(counties, 10)
    res['sampled_counties_lead_radon'] = samp2
    spec = {'lead': {1155: 'nea_env_lead_children_tested', 1156: 'nea_env_lead_bll_5', 1534: 'nea_env_lead_bll_3_5'},
            'radon': {742: 'nea_env_radon_tests_state', 747: 'nea_env_radon_median_state', 748: 'nea_env_radon_max_state', 843: 'nea_env_radon_tests_lab',
                      864: 'nea_env_radon_tests_10yr_lab', 870: 'nea_env_radon_median_10yr_lab', 871: 'nea_env_radon_max_10yr_lab'}}
    for fam, pat in (('lead', 'geo_indicators_environment_lead_epht_county.json'), ('radon', 'geo_indicators_environment_radon_epht_county.json')):
        st = staged(pat)
        idx = {(x['indicator_id'], x['geography_id'], x['year']): x for x in st}
        n = ok = 0
        bad = []
        for m, ind in spec[fam].items():
            rows = call(m, 2, 2, ','.join(samp2))
            seen = set()
            for r in rows:
                key = (ind, r['geoId'], int(r['temporal']))
                srow = idx.get(key)
                if srow is None:
                    continue
                seen.add(key)
                fresh = text_num(r.get('displayValue')) if re.search(r'\d', r.get('displayValue') or '') else None
                n += 1
                good = (srow['value'] is None and fresh is None) or (srow['value'] is not None and fresh is not None and abs(srow['value'] - fresh) < 1e-6)
                ok += good
                if not good and len(bad) < 10:
                    bad.append((ind, key[1], key[2], srow['value'], r.get('displayValue')))
            # staged rows of the sampled counties that the fresh pull did not return
            missing = [k for k in idx if k[0] == ind and k[1] in samp2 and k not in seen]
            res.setdefault(f'{fam}_staged_without_fresh_counterpart', {})[ind] = len(missing)
        res[f'{fam}_cells'] = {'n': n, 'agree': ok, 'rate': round(ok / n, 5) if n else None, 'disagreements': bad}

    # ---- private wells: 30 seeded tracts per measure -------------------------------------------------------------------------
    tr = sorted(ne_tracts())
    t30 = rnd.sample(tr, 30)
    st = staged('geo_indicators_environment_water_epht_wells_tract.json')
    idx = {(x['indicator_id'], x['geography_id']): x for x in st}
    n = ok = 0
    bad = []
    for m, ind in {1582: 'nea_env_water_well_people', 1583: 'nea_env_water_well_share', 1584: 'nea_env_water_well_nitrate', 1585: 'nea_env_water_well_arsenic_prob'}.items():
        for r in call_tract(m, t30):
            srow = idx.get((ind, r['geoId']))
            if srow is None:
                continue
            fresh = text_num(r.get('displayValue'))
            if m == 1583 and fresh is not None:
                fresh = round(fresh * 100, 2)  # CDC publishes this percent measure as a 0-1 fraction; the staged value is percent (see pull_water_epht.build_wells)
            n += 1
            good = fresh is not None and srow['value'] is not None and abs(srow['value'] - fresh) < 1e-6
            ok += good
            if not good and len(bad) < 10:
                bad.append((ind, r['geoId'], srow['value'], r.get('displayValue')))
    res['wells_cells'] = {'n': n, 'agree': ok, 'rate': round(ok / n, 5) if n else None, 'disagreements': bad}

    # ---- semantic cross-check against SDWIS violations -----------------------------------------------------------------------
    res['sdwis_crosscheck'] = crosscheck()
    tot_n = sum(res[k]['n'] for k in ('cws_county_cells', 'lead_cells', 'radon_cells', 'wells_cells'))
    tot_ok = sum(res[k]['agree'] for k in ('cws_county_cells', 'lead_cells', 'radon_cells', 'wells_cells'))
    res['total_cells_compared'] = {'n': tot_n, 'agree': tot_ok, 'rate': round(tot_ok / tot_n, 5)}
    print(json.dumps(res, indent=1, default=str))
    json.dump(res, open(os.path.join(SCRATCH, 'water', 'verify_epht.json'), 'w'), indent=1, default=str)


def call_tract(m, tracts):
    sl = epht_json(f'{B}/stratificationlevel/{m}/7/0')
    strat = [s for s in sl if not s.get('stratificationType')][0]['id']
    g = epht_json(f'{B}/getCoreHolder/{m}/{strat}/7/{",".join(tracts)}/{YEARS}/0/0')
    return g.get('tableResult') or []


def crosscheck():
    """EPHT system-year above the limit vs SDWIS (bulk) health-based violation for the same contaminant that was active or began within
    one year of that year. Uses the saved full pull for EPHT and the bulk NE CSV for SDWIS."""
    D = os.path.join(SCRATCH, 'water', 'ne')
    codes = {'arsenic': {'1005'}, 'nitrate': {'1040', '1038'}, 'uranium': {'4006'}, 'radium': {'4010'}}
    viol = collections.defaultdict(list)
    for r in csv.DictReader(open(os.path.join(D, 'SDWA_VIOLATIONS_ENFORCEMENT.csv'), encoding='utf-8', newline='')):
        if r['IS_HEALTH_BASED_IND'] == 'Y' and r['VIOLATION_ID'] and r['NON_COMPL_PER_BEGIN_DATE']:
            by = int(r['NON_COMPL_PER_BEGIN_DATE'][-4:])
            e = r['NON_COMPL_PER_END_DATE']
            ey = int(e[-4:]) if re.fullmatch(r'\d\d/\d\d/\d{4}', e or '') else 2026
            viol[(r['PWSID'], r['CONTAMINANT_CODE'])].append((by, max(ey, by)))
    out = {}
    for key, m in (('arsenic', 769), ('nitrate', 776), ('uranium', 822), ('radium', 817)):
        j = json.load(open(os.path.join(SCRATCH, 'water', 'epht', f'{m}_2.json'), encoding='utf-8'))
        over = set()
        allsys = set()
        for r in j['rows']:
            if r.get('parentGeo') != 'Nebraska':
                continue
            ro = {t.split(':', 1)[0].strip(): t.split(':', 1)[1].strip() for t in (r.get('rollover') or []) if ':' in t}
            if 'PWS ID' in ro:
                allsys.add((ro['PWS ID'], int(r['temporal'])))
                if r.get('category') == 'Greater than MCL':
                    over.add((ro['PWS ID'], int(r['temporal'])))
        has = lambda pw, y: any(b - 1 <= y <= e + 1 for c in codes[key] for b, e in viol.get((pw, c), []))  # noqa: E731
        hit = sum(1 for pw, y in over if has(pw, y))
        rest = [(pw, y) for pw, y in allsys if (pw, y) not in over]
        fp = sum(1 for pw, y in rest if has(pw, y))
        out[key] = {'epht_over_limit_system_years': len(over), 'with_sdwis_hb_violation_same_contaminant_within_1yr': hit,
                    'share': round(hit / len(over), 3) if over else None, 'epht_not_over_but_sdwis_violation': fp, 'system_years_not_over': len(rest)}
    return out


if __name__ == '__main__':
    main()
