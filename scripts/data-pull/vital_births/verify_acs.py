"""Independent verification of the staged ACS fertility rows (rule 2 of the coverage protocol).

The staging script resolves variables by LABEL from the table-group endpoint (get=group(TABLE)). This script re-derives a
seeded random sample of staged cells through a DIFFERENT path: hard-coded variable numbers, one targeted single-geography
request per cell (get=VAR,VARM... with an explicit for=/in= clause), its own arithmetic (a separate implementation of the
ACS Handbook proportion MOE), and it also checks the published label of every variable it uses.
Also cross-checks the all-race rate against the Census subject table S1301 (published rate per 1,000) for state and county.

Usage: python verify_acs.py [--n 600] [--seed 20261223]
"""
import argparse
import glob
import json
import math
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

PFX = 'nea_births_acs_'
B, NB = 'bir', 'nob'
# hard-coded variable numbers (ACS 2023 layout) per indicator: (table, [numerator var numbers], [denominator var numbers], scale, label regexes per var)
ITER = {  # race iteration tables: 001 total, 002 birth, 003 married births, 004 unmarried births
    'gfr_per1000': ([2], [1], 1000), 'women_with_birth_count': ([2], None, 1), 'pct_births_unmarried': ([4], [2], 100)}
ALL = {
    'gfr_married_per1000': ('B13002', [3], [3, 12], 1000), 'gfr_unmarried_per1000': ('B13002', [7], [7, 16], 1000),
    'asfr_15_19_per1000': ('B13016', [3], [3, 11], 1000), 'asfr_20_24_per1000': ('B13016', [4], [4, 12], 1000),
    'asfr_25_29_per1000': ('B13016', [5], [5, 13], 1000), 'asfr_30_34_per1000': ('B13016', [6], [6, 14], 1000),
    'asfr_35_39_per1000': ('B13016', [7], [7, 15], 1000), 'asfr_40_44_per1000': ('B13016', [8], [8, 16], 1000),
    'asfr_45_50_per1000': ('B13016', [9], [9, 17], 1000),
    'pct_mothers_15_19': ('B13016', [3], [2], 100), 'pct_mothers_35_plus': ('B13016', [7, 8, 9], [2], 100),
    'pct_mothers_edu_lt_hs': ('B13014', [4, 10], [2], 100), 'pct_mothers_edu_hs': ('B13014', [5, 11], [2], 100),
    'pct_mothers_edu_some_college': ('B13014', [6, 12], [2], 100), 'pct_mothers_edu_bachelors': ('B13014', [7, 13], [2], 100),
    'pct_mothers_edu_graduate': ('B13014', [8, 14], [2], 100),
    'gfr_edu_lt_hs_per1000': ('B13014', [4, 10], [4, 10, 17, 23], 1000), 'gfr_edu_hs_per1000': ('B13014', [5, 11], [5, 11, 18, 24], 1000),
    'gfr_edu_some_college_per1000': ('B13014', [6, 12], [6, 12, 19, 25], 1000), 'gfr_edu_bachelors_per1000': ('B13014', [7, 13], [7, 13, 20, 26], 1000),
    'gfr_edu_graduate_per1000': ('B13014', [8, 14], [8, 14, 21, 27], 1000),
    'pct_mothers_poverty_below100': ('B13010', [4, 8], [2], 100), 'pct_mothers_poverty_100_199': ('B13010', [5, 9], [2], 100),
    'pct_mothers_poverty_200plus': ('B13010', [6, 10], [2], 100), 'gfr_poverty_below100_per1000': ('B13010', [4, 8], [4, 8, 13, 17], 1000),
    'pct_mothers_in_labor_force': ('B13012', [4, 7], [2], 100), 'pct_mothers_public_assistance': ('B13015', [4, 7], [2], 100),
    'pct_mothers_cohabiting_pre2019_layout': ('B13004', [5], [2], 100),
    'pct_mothers_spouse_present': ('B13004', [3], [2], 100), 'pct_mothers_cohabiting': ('B13004', [4], [2], 100),
    'pct_mothers_other_living': ('B13004', [5], [2], 100), 'pct_mothers_foreign_born': ('B13008', [5, 8], [2], 100),
}
SUF = {'white': 'H', 'black': 'B', 'hispanic': 'I', 'asian': 'D', 'aian': 'C', 'nhpi': 'E', 'multiracial': 'G', 'other': 'F'}



# ---- published-label check of every variable the verifier uses (regex on the lower-cased label path) --------------------------------------------------
AGES = ['15 to 19', '20 to 24', '25 to 29', '30 to 34', '35 to 39', '40 to 44', '45 to 50']
EDU = ['less than high school', 'high school graduate', 'some college', "bachelor", 'graduate or professional']
POV = ['below 100 percent', '100 to 199 percent', '200 percent or more']
KEY = {
    ('B13002', 3): 'now married', ('B13002', 7): 'unmarried', ('B13002', 12): 'now married', ('B13002', 16): 'unmarried',
    ('B13004', 3): 'spouse present', ('B13004', 4): 'partner in an unmarried', ('B13004', 5): 'other living',
    ('B13012', 4): 'in labor force', ('B13012', 7): 'in labor force', ('B13015', 4): 'received public', ('B13015', 7): 'received public',
    ('B13008', 5): 'foreign born', ('B13008', 8): 'foreign born',
}
for i, a_ in enumerate(AGES):
    KEY[('B13016', 3 + i)] = a_
    KEY[('B13016', 11 + i)] = a_
for i, e_ in enumerate(EDU):
    for base in (4, 10, 17, 23):
        KEY[('B13014', base + i)] = e_
for i, p_ in enumerate(POV):
    for base in (4, 8, 13, 17):
        KEY[('B13010', base + i)] = p_
BIRTH_MAX = {'B13002': 10, 'B13016': 9, 'B13014': 14, 'B13010': 10, 'B13012': 8, 'B13015': 8, 'B13004': 5, 'B13008': 8}


def label_check(yr, table, n, dataset, legacy=False):
    """True when the published label of {table}_{n:03d}E has the expected birth side and descriptor."""
    lab = c.variables(yr, table, dataset).get(f'{table}_{n:03d}E', '').lower()
    base = table.rstrip('ABCDEFGHI') if len(table) > 6 else table
    if len(table) > 6:  # race iteration table: 001 total, 002-004 birth side, 005-007 no-birth side
        side_birth = n <= 4
    elif n == 1:
        return True
    else:
        side_birth = n <= BIRTH_MAX[base]
    if side_birth and 'did not have a birth' in lab:
        return False
    if not side_birth and 'did not have a birth' not in lab:
        return False
    if n >= 2 and 'had a birth' not in lab and 'did not have a birth' not in lab:
        return False
    key = KEY.get((base, n))
    if legacy and (base, n) == ('B13004', 5):
        key = 'partner in an unmarried'
    if len(table) > 6 and n == 4:
        key = 'unmarried'
    if key and key not in lab:
        return False
    return True


def proportion_moe(x, mx, y, my):
    """ACS Handbook ch. 8 (separate implementation): MOE of X/Y where X is a subset of Y."""
    p = x / y
    r = mx * mx - p * p * my * my
    if r < 0:
        r = mx * mx + p * p * my * my
    return math.sqrt(r) / y


def fetch_cell(yr, geo, gid, table, nums, dataset='acs/acs5'):
    k = c.key('CENSUS_API_KEY')
    vs = sorted({f'{table}_{n:03d}E' for n in nums})
    get = 'NAME,' + ','.join(vs + [v[:-1] + 'M' for v in vs])
    if geo == 'state':
        q = 'for=state:31'
    elif geo == 'county':
        q = f'for=county:{gid[2:]}&in=state:31'
    elif geo == 'place':
        q = f'for=place:{gid[2:]}&in=state:31'
    elif geo == 'tract':
        q = f'for=tract:{gid[5:]}&in=state:31&in=county:{gid[2:5]}'
    else:
        q = f'for=zip%20code%20tabulation%20area:{gid}' + (f'&in=state:31' if yr < 2020 else '')
    d = c.http_json(f'{c.BASE}/{yr}/{dataset}?get={get}&{q}&key={k}')
    rec = dict(zip(d[0], d[1]))
    return {v: (c.num(rec[v]), c.num(rec[v[:-1] + 'M'])) for v in vs}


def expect(ind_short, race, yr, geo, gid, dataset='acs/acs5'):
    if ind_short in ITER:
        nn, dd, scale = ITER[ind_short]
        if race == 'all' and ind_short == 'pct_births_unmarried':
            nn = [7]  # all-race B13002 has age leaves under each marital subtotal: unmarried births subtotal is 007, not 004
        table = 'B13002' + ('' if race == 'all' else SUF[race])
    else:
        table, nn, dd, scale = ALL[ind_short]
    nums = list(nn) + (list(dd) if dd else [])
    bad_labels = [n for n in nums if not label_check(yr, table, n, dataset, legacy=ind_short.endswith('pre2019_layout'))]
    if bad_labels:
        raise RuntimeError(f'label check failed for {table} variables {bad_labels} in {yr}')
    cell = fetch_cell(yr, geo, gid, table, nums, dataset)
    def ssum(ns):
        es = [cell[f'{table}_{n:03d}E'] for n in ns]
        if any(e is None for e, _ in es):
            return None, None
        ms = [m for _, m in es]
        return sum(e for e, _ in es), (math.sqrt(sum(m * m for m in ms)) if all(m is not None for m in ms) else None)
    ne, nm = ssum(nn)
    if dd is None:
        return ne, nm, ne, None
    de, dm = ssum(dd)
    if ne is None or de is None or de <= 0:
        return None, None, ne, de
    p = ne / de
    moe = None if nm is None or dm is None else proportion_moe(ne, nm, de, dm) * scale
    return p * scale, moe, ne, de


def main():
    import hashlib
    ap = argparse.ArgumentParser()
    ap.add_argument('--n', type=int, default=600)
    ap.add_argument('--seed', type=int, default=20261223)
    ap.add_argument('--dataset', default='acs5', choices=['acs5', 'acs1'])
    ap.add_argument('--extremes', action='store_true', help='also verify the maximum and minimum valued cell of every (indicator, level, race) series')
    a = ap.parse_args()
    global PFX
    PFX = 'nea_births_acs1_' if a.dataset == 'acs1' else 'nea_births_acs_'
    dataset = 'acs/' + a.dataset
    files = sorted(f for f in glob.glob(os.path.join(c.OUT, f'geo_indicators_vital_births_{a.dataset}_*.json')) if not f.endswith('_suppressed.json'))  # valued rows only are verified; suppressed companions carry no value
    counts = {}
    for f in files:  # pass 1: valued cells per level (rows are streamed file by file to bound memory)
        for r in json.load(open(f, encoding='utf-8')):
            if not r['suppressed'] and r['value'] is not None:
                counts[r['geography_level']] = counts.get(r['geography_level'], 0) + 1
    per_level = a.n // len(counts)
    sample, extremes, ext = [], [], {}
    for f in files:  # pass 2: deterministic hash sample (seeded) + extremes
        for r in json.load(open(f, encoding='utf-8')):
            if r['suppressed'] or r['value'] is None:
                continue
            lvl = r['geography_level']
            key = f"{a.seed}|{r['indicator_id']}|{r['geography_id']}|{r['year']}|{r['race_group']}"
            h = int(hashlib.sha1(key.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
            if h < per_level / counts[lvl]:
                sample.append(r)
            if a.extremes:
                k = (r['indicator_id'], lvl, r['race_group'])
                lo, hi = ext.get(k, (None, None))
                if lo is None or r['value'] < lo['value']:
                    lo = r
                if hi is None or r['value'] > hi['value']:
                    hi = r
                ext[k] = (lo, hi)
    if a.extremes:
        seen = {(r['indicator_id'], r['geography_id'], r['year'], r['race_group']) for r in sample}
        for lo, hi in ext.values():
            for r in (lo, hi):
                kk = (r['indicator_id'], r['geography_id'], r['year'], r['race_group'])
                if kk not in seen:
                    seen.add(kk)
                    extremes.append(r)
    by = {lvl: sum(1 for x in sample if x['geography_level'] == lvl) for lvl in counts}
    sample = sample + extremes
    n_ext = len(extremes)
    ok = 0
    bad = []
    skipped = 0
    for r in sample:
        short = r['indicator_id'][len(PFX):]
        gid = r.get('place_fips') or r['geography_id']
        try:
            ev, em, en, ed = expect(short, r['race_group'], r['year'], r['geography_level'], gid, dataset)
        except Exception as e:
            bad.append({'id': r['indicator_id'], 'geo': gid, 'year': r['year'], 'race': r['race_group'], 'why': 'verification fetch failed: ' + c.redact(e)[:100]})
            continue
        good = ev is not None and abs(ev - r['value']) <= 1e-3 * max(1.0, abs(ev))
        if good and em is not None and r.get('moe') is not None:
            good = abs(em - r['moe']) <= 2e-3 * max(1.0, abs(em))
        if good and en is not None and r.get('numerator') is not None:
            good = int(round(en)) == r['numerator']
        if good and ed is not None and r.get('denominator') is not None:
            good = int(round(ed)) == r['denominator']
        if good:
            ok += 1
        else:
            bad.append({'id': r['indicator_id'], 'geo': gid, 'level': r['geography_level'], 'year': r['year'], 'race': r['race_group'],
                        'staged': [r['value'], r.get('moe'), r.get('numerator'), r.get('denominator')], 'independent': [ev, em, en, ed]})
    # S1301 cross-check (all-race rate per 1,000 women 15-50, variable S1301_C04_001E) at state and county for three vintages
    s1301 = {'checked': 0, 'agree': 0, 'detail': []}
    gfr_idx = {}
    if a.dataset == 'acs5':
        for r in json.load(open(os.path.join(c.OUT, 'geo_indicators_vital_births_acs5_statecounty_2010_2024.json'), encoding='utf-8')):
            if r['indicator_id'] == PFX + 'gfr_per1000' and r['race_group'] == 'all' and r['value'] is not None:
                gfr_idx[(r['year'], r['geography_id'])] = r
    k = c.key('CENSUS_API_KEY')
    for yr in ((2012, 2018, 2023) if a.dataset == 'acs5' else ()):
        for geo, q in (('state', 'for=state:31'), ('county', 'for=county:*&in=state:31')):
            try:
                d = c.http_json(f'{c.BASE}/{yr}/acs/acs5/subject?get=NAME,S1301_C04_001E&{q}&key={k}')
            except Exception as e:
                s1301['detail'].append(f'{yr} {geo}: {c.redact(e)[:80]}')
                continue
            h = d[0]
            vals = [c.num(dict(zip(h, row))['S1301_C04_001E']) for row in d[1:]]
            tol = 0.51 if all(v is None or float(v).is_integer() for v in vals) else 0.06  # S1301 rounds to integers in older vintages, 1 decimal later
            for row in d[1:]:
                rec = dict(zip(h, row))
                gid = '31' if geo == 'state' else rec['state'] + rec['county']
                pub = c.num(rec['S1301_C04_001E'])
                st = gfr_idx.get((yr, gid))
                if pub is None or st is None:
                    continue
                s1301['checked'] += 1
                if abs(pub - st['value']) <= tol:
                    s1301['agree'] += 1
                else:
                    s1301['detail'].append(f'{yr} {gid}: S1301 {pub} vs staged {st["value"]}')
    out = {'dataset': a.dataset, 'sample': len(sample), 'random_cells': len(sample) - n_ext, 'extreme_cells': n_ext, 'agree': ok, 'disagree': len(bad),
           'agreement_rate': ok / len(sample) if sample else None, 'seed': a.seed,
           'by_level': by, 's1301': {k2: v for k2, v in s1301.items()}, 'disagreements': bad[:300]}
    c.dump_json(os.path.join(c.STAGE, f'verify_{a.dataset}_seed{a.seed}.json'), out, indent=1)
    print({k2: v for k2, v in out.items() if k2 != 'disagreements'})
    for b in bad[:10]:
        print(b)


if __name__ == '__main__':
    main()
