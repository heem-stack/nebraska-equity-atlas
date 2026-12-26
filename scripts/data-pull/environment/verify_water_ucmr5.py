"""Independent verification of the staged UCMR 5 cells: parses EPA's BY-METHOD occurrence files (UCMR5_533.txt, UCMR5_537_1.txt,
UCMR5_200_7.txt) instead of the by-state file used by pull_water_ucmr5.py, maps systems to counties with the Envirofacts
GEOGRAPHIC_AREA table (county names) instead of the ECHO bulk ANSI codes, and recomputes every county and ZIP cell with separately
written code. Usage: python -I scripts/data-pull/environment/verify_water_ucmr5.py"""
import collections
import csv
import glob
import io
import json
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from common import OUT, SCRATCH  # noqa: E402

U = os.path.join(SCRATCH, 'water', 'ucmr5')
MCL = {'PFOA': 4.0, 'PFOS': 4.0, 'PFHxS': 10.0, 'PFNA': 10.0, 'HFPO-DA': 10.0}


def main():
    z = zipfile.ZipFile(os.path.join(U, 'ucmr5-by-method.zip'))
    recs = []
    for n in ('UCMR5_533.txt', 'UCMR5_537_1.txt', 'UCMR5_200_7.txt'):
        with z.open(n) as f:
            rd = csv.DictReader(io.TextIOWrapper(f, encoding='latin-1', newline=''), delimiter='\t', quoting=csv.QUOTE_NONE)
            recs += [r for r in rd if r['PWSID'].startswith('NE')]
    res = {'ne_records_by_method': len(recs)}
    by_state = sum(1 for _ in csv.DictReader(open(os.path.join(U, 'ne_all.csv'), encoding='utf-8')))
    res['ne_records_by_state_file'] = by_state
    sysd = collections.defaultdict(lambda: {'any': False, 'single': False, 'other': False, 'mean': False, 'pts': collections.defaultdict(list)})
    for r in recs:
        c, d = r['Contaminant'], r['AnalyticalResultsSign'] == '='
        if c == 'lithium':
            continue
        s = sysd[r['PWSID']]
        val = float(r['AnalyticalResultValue']) * 1000 if d and r['AnalyticalResultValue'] else 0.0
        s['any'] |= d
        if c in MCL:
            if d and val > MCL[c]:
                s['single' if c in ('PFOA', 'PFOS') else 'other'] = True
            if c in ('PFOA', 'PFOS'):
                s['pts'][(r['FacilityID'], r['SamplePointID'], c)].append(val)
    for pw, s in sysd.items():
        s['mean'] = any(sum(v) / len(v) > 4.0 for v in s['pts'].values())
    # counties from Envirofacts names
    cw = json.load(open(os.path.join(OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    n2f = {x['name'].replace(' County, NE', '').lower(): x['geography_id'] for x in cw if x['geography_type'] == 'county'}
    cmap = collections.defaultdict(set)
    for r in json.load(open(os.path.join(SCRATCH, 'water', 'envirofacts', 'GEOGRAPHIC_AREA.json'), encoding='utf-8')):
        if 'CN' in (r.get('area_type_code') or ''):
            for nm in (r.get('county_served') or '').split(','):
                if nm.strip().lower() in n2f:
                    cmap[r['pwsid']].add(n2f[nm.strip().lower()])
    exp = collections.defaultdict(collections.Counter)
    for pw, s in sysd.items():
        for g in cmap.get(pw, []):
            exp[g]['systems_tested'] += 1
            exp[g]['pfas_detect_systems'] += s['any']
            exp[g]['pfoa_pfos_single_over'] += s['single']
            exp[g]['pfoa_pfos_mean_over'] += s['mean']
            exp[g]['other_pfas_over'] += s['other']
    rows = json.load(open(os.path.join(OUT, 'geo_indicators_environment_water_ucmr5_county.json'), encoding='utf-8'))
    n = ok = 0
    bad = []
    for x in rows:
        k = x['indicator_id'].replace('nea_env_water_ucmr5_', '')
        if k in exp[x['geography_id']] or k in ('systems_tested', 'pfas_detect_systems', 'pfoa_pfos_single_over', 'pfoa_pfos_mean_over', 'other_pfas_over'):
            n += 1
            e = exp[x['geography_id']][k]
            g = x['value'] == e
            ok += g
            if not g and len(bad) < 10:
                bad.append((k, x['geography_id'], x['value'], e))
        elif k == 'pfas_detect_share':
            n += 1
            e = 100.0 * exp[x['geography_id']]['pfas_detect_systems'] / exp[x['geography_id']]['systems_tested']
            ok += abs(x['value'] - e) < 0.001
    res['county_cells'] = {'n': n, 'agree': ok, 'rate': round(ok / n, 5), 'disagreements': bad}
    # counties present in one and not the other
    res['counties_staged'] = len({x['geography_id'] for x in rows})
    res['counties_recomputed'] = len([g for g in exp if exp[g]['systems_tested']])
    # max values
    mx = collections.defaultdict(dict)
    for r in recs:
        if r['AnalyticalResultsSign'] == '=' and r['Contaminant'] in ('PFOA', 'PFOS', 'lithium'):
            v = float(r['AnalyticalResultValue']) * (1.0 if r['Contaminant'] == 'lithium' else 1000.0)
            for g in cmap.get(r['PWSID'], []):
                mx[(g, r['Contaminant'])]['v'] = max(mx[(g, r['Contaminant'])].get('v', 0), v)
    n = ok = 0
    for x in rows:
        k = x['indicator_id']
        c = {'nea_env_water_ucmr5_pfoa_max': 'PFOA', 'nea_env_water_ucmr5_pfos_max': 'PFOS', 'nea_env_water_ucmr5_lithium_max': 'lithium'}.get(k)
        if c:
            n += 1
            ok += abs(x['value'] - mx[(x['geography_id'], c)].get('v', -1)) < 0.0006
    res['max_cells'] = {'n': n, 'agree': ok, 'rate': round(ok / n, 5)}
    # ZIP cells (ZIP list of the by-method zip, parsed independently)
    zc = {x['geography_id'] for x in cw if x['geography_type'] == 'zcta'}
    zmap = collections.defaultdict(set)
    with z.open('UCMR5_ZIPCodes.txt') as f:
        for r in csv.DictReader(io.TextIOWrapper(f, encoding='latin-1', newline=''), delimiter='\t', quoting=csv.QUOTE_NONE):
            if r['PWSID'].startswith('NE') and r['ZIPCODE'].strip() in zc:
                zmap[r['ZIPCODE'].strip()].add(r['PWSID'])
    zrows = json.load(open(os.path.join(OUT, 'geo_indicators_environment_water_ucmr5_zcta.json'), encoding='utf-8'))
    n = ok = 0
    for x in zrows:
        k = x['indicator_id'].replace('nea_env_water_ucmr5_', '')
        ps = [p for p in zmap[x['geography_id']] if p in sysd]
        e = {'systems_tested': len(ps), 'pfas_detect_systems': sum(sysd[p]['any'] for p in ps), 'pfoa_pfos_single_over': sum(sysd[p]['single'] for p in ps),
             'pfoa_pfos_mean_over': sum(sysd[p]['mean'] for p in ps), 'other_pfas_over': sum(sysd[p]['other'] for p in ps)}.get(k)
        if e is not None:
            n += 1
            ok += x['value'] == e
    res['zcta_cells'] = {'n': n, 'agree': ok, 'rate': round(ok / n, 5)}
    print(json.dumps(res, indent=1))
    json.dump(res, open(os.path.join(SCRATCH, 'water', 'verify_ucmr5.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
