"""Independent verification of staged ACS and CMS Medicaid rows through a DIFFERENT code path than the pull.

ACS: the pull resolves variables from label text and fetches whole table groups; this check uses HARD-CODED variable codes (table positions) and one explicit-variable
request per sampled cell, then recomputes numerator, denominator and share. Sample: seeded random >= 300 cells across state/county/place/ZCTA/tract and years.
CMS: re-reads the data.medicaid.gov datasets through the CSV download endpoint (not the JSON datastore query used by the pull), and re-derives every staged
enrollment/TAF/managed-care/renewal/maternal row from the CSV text.
"""
import csv
import io
import json
import os
import random
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402
import pull_cms as pc  # noqa: E402

random.seed(20261224)
OUT = {}
T = {  # indicator id -> (table, numerator variable suffixes, denominator suffixes)
    'nea_hi_acs_employer_all_pct': ('C27004', ['004', '007', '010', '014', '017', '020'], ['001']),
    'nea_hi_acs_direct_all_pct': ('C27005', ['004', '007', '010', '014', '017', '020'], ['001']),
    'nea_hi_acs_medicare_all_pct': ('C27006', ['004', '007', '010', '014', '017', '020'], ['001']),
    'nea_hi_acs_tricare_all_pct': ('C27008', ['004', '007', '010', '014', '017', '020'], ['001']),
    'nea_hi_acs_va_all_pct': ('C27009', ['004', '007', '010', '014', '017', '020'], ['001']),
    'nea_hi_acs_medicaid_a19_64_pct': ('C27007', ['007', '017'], ['006', '016']),
    'nea_hi_acs_medicare_a65_pct': ('C27006', ['010', '020'], ['009', '019']),
    'nea_hi_acs_uninsured_noncitizen_pct': ('B27020', ['017'], ['013']),
    'nea_hi_acs_uninsured_native_pct': ('B27020', ['006'], ['002']),
    'nea_hi_acs_uninsured_hhinc_lt25k_pct': ('B27015', ['006'], ['002']),
    'nea_hi_acs_uninsured_hhinc_100kp_pct': ('B27015', ['026'], ['022']),
    'nea_hi_acs_uninsured_emp_employed_pct': ('B27011', ['007'], ['003']),
    'nea_hi_acs_uninsured_emp_unemployed_pct': ('B27011', ['012'], ['008']),
    'nea_hi_acs_uninsured_emp_notinlf_pct': ('B27011', ['017'], ['013']),
    'nea_hi_acs_uninsured_pov_lt100_all_pct': ('C27016', ['005', '008', '011'], ['002']),
    'nea_hi_acs_uninsured_pov_100_137_all_pct': ('C27016', ['015', '018', '021'], ['012']),
    'nea_hi_acs_uninsured_pov_138_199_all_pct': ('C27016', ['025', '028', '031'], ['022']),
    'nea_hi_acs_dual_medicare_medicaid_65_pct': ('B27010', ['062'], ['051']),
    'nea_hi_acs_dual_medicare_medicaid_19_64_pct': ('B27010', ['029', '046'], ['018', '034']),
    'nea_hi_acs_medicaid_only_u19_pct': ('B27010', ['007'], ['002']),
    'nea_hi_acs_medicaid_only_19_64_pct': ('B27010', ['023', '039'], ['018', '034']),
    'nea_hi_acs_medicaid_u19_pct': ('C27007', ['004', '014'], ['003', '013']),
    'nea_hi_acs_employer_count': ('C27004', ['004', '007', '010', '014', '017', '020'], None),
    'nea_hi_acs_medicare_count': ('C27006', ['004', '007', '010', '014', '017', '020'], None),
}
GEOQ = {'state': lambda g: 'for=state:31', 'county': lambda g: f'for=county:{g[2:]}&in=state:31', 'place': None, 'zcta': lambda g: f'for=zip%20code%20tabulation%20area:{g}' if False else None, 'tract': lambda g: f'for=tract:{g[5:]}&in=state:31&in=county:{g[2:5]}'}


def acs(n=420):
    ck = c.key('CENSUS_API_KEY')
    import glob
    pm = c.place_map()
    rows = []
    for f in glob.glob(os.path.join(c.OUT, 'geo_indicators_health_insurance_acs5_*.json')):
        if 'suppressed' in f or 'backfill' in f:
            continue
        rows += [r for r in json.load(open(f, encoding='utf-8')) if r['indicator_id'] in T and r['year'] >= 2017 and not r['suppressed']]
    smp = random.sample(rows, min(n, len(rows)))
    ok = bad = 0
    miss = []
    byg = {}
    for r in smp:
        tbl, nums, dens = T[r['indicator_id']]
        gid, lvl, yr = r['geography_id'], r['geography_level'], r['year']
        if lvl == 'state':
            q = 'for=state:31'
        elif lvl == 'county':
            q = f'for=county:{gid[2:]}&in=state:31'
        elif lvl == 'place':
            q = f"for=place:{r['place_fips'][2:]}&in=state:31"
        elif lvl == 'zcta':
            q = f'for=zip%20code%20tabulation%20area:{gid}' + ('' if yr >= 2020 else '&in=state:31')
        else:
            q = f'for=tract:{gid[5:]}&in=state:31&in=county:{gid[2:5]}'
        dens = dens or []
        vs = [f'{tbl}_{s}E' for s in nums + dens] + [f'{tbl}_{s}M' for s in nums + dens]
        try:
            d = c.http_json(f'https://api.census.gov/data/{yr}/acs/acs5?get={",".join(vs)}&{q}&key={ck}')
            rec = dict(zip(d[0], d[1]))
            ne = sum(c.num(rec[f'{tbl}_{s}E']) for s in nums)
            nm = c.sum_moe([c.num(rec[f'{tbl}_{s}M']) for s in nums])
            if not dens:
                val, moe = float(int(round(ne))), (None if nm is None else round(nm, 1))
                good = (int(ne) == r['value'] and (moe is None or r['moe'] is None or abs(moe - r['moe']) < 1e-6))
            else:
                de = sum(c.num(rec[f'{tbl}_{s}E']) for s in dens)
                dm = c.sum_moe([c.num(rec[f'{tbl}_{s}M']) for s in dens])
                p, pm_ = c.prop_moe(ne, nm, de, dm)
                val = round(min(max(p * 100, 0), 100), 3)
                moe = None if pm_ is None else round(pm_ * 100, 3)
                good = (int(ne) == r['numerator'] and int(de) == r['denominator'] and abs(val - r['value']) < 1e-6 and (moe is None or r['moe'] is None or abs(moe - r['moe']) < 1e-6))
        except Exception as e:
            good = False
            val = None
        ok += good
        bad += (not good)
        byg.setdefault(lvl, [0, 0])[0 if good else 1] += 1
        if not good:
            miss.append({'id': r['indicator_id'], 'geo': gid, 'level': lvl, 'year': yr, 'staged': r['value'], 'refetched': val})
    return {'sample': len(smp), 'agree': ok, 'disagree': bad, 'rate': ok / len(smp), 'by_level_agree_disagree': byg, 'disagreements': miss[:30]}


def csv_rows(prefix, cond):
    did = pc.dsid(prefix)
    q = '&'.join([f'conditions[0][property]={cond[0]}', f'conditions[0][value]={cond[1]}'])
    body = c.http_bytes(f'{c.MCD}/api/1/datastore/query/{did}/0/download?format=csv&{q}').decode('utf-8-sig', 'replace')
    norm = lambda k: re.sub(r'[^a-z0-9]', '', k.lower())
    out = []
    for r in csv.DictReader(io.StringIO(body)):
        out.append(_N({norm(k): v for k, v in r.items()}))
    return out


class _N(dict):
    """dict whose lookups ignore case, underscores and punctuation (CSV headers are display titles; the JSON API uses snake_case names)."""
    def __getitem__(self, k):
        return dict.__getitem__(self, re.sub(r'[^a-z0-9]', '', k.lower()))

    def get(self, k, d=None):
        return dict.get(self, re.sub(r'[^a-z0-9]', '', k.lower()), d)


def cms():
    rows = json.load(open(os.path.join(c.OUT, 'geo_indicators_health_insurance_cms_medicaid_state_2013_2026.json'), encoding='utf-8'))
    by = {}
    for r in rows:
        by[(r['indicator_id'], r['year'], r['race_group'])] = r
    checked = agree = 0
    miss = []

    def cmp(sid, yr, expect, race='all'):
        nonlocal checked, agree
        r = by.get((sid, yr, race))
        checked += 1
        if r is not None and r['value'] is not None and expect is not None and abs(r['value'] - expect) < 1e-3 * max(1, abs(expect)) * 0.01 + 1e-6:
            agree += 1
        elif r is not None and r['value'] is None and expect is None:
            agree += 1
        else:
            miss.append({'id': sid, 'year': yr, 'staged': None if r is None else r['value'], 'csv': expect})
    # PI monthly: December stocks and annual sums, from CSV (U preferred over P)
    pi = csv_rows('6165f45b', ('state_abbreviation', 'NE'))
    d = {}
    for x in pi:
        d.setdefault(x['reporting_period'], {})[x['preliminary_or_updated']] = x
    for col, sid in (('total_medicaid_and_chip_enrollment', 'nea_mcd_enrollment_total_dec'), ('total_medicaid_enrollment', 'nea_mcd_enrollment_medicaid_dec'), ('total_chip_enrollment', 'nea_mcd_enrollment_chip_dec'),
                     ('medicaid_and_chip_child_enrollment', 'nea_mcd_enrollment_child_dec'), ('total_adult_medicaid_enrollment', 'nea_mcd_enrollment_adult_dec')):
        for (s_, yr, race), r in list(by.items()):
            if s_ == sid:
                rec = d[f'{yr}12'].get('U') or d[f'{yr}12'].get('P')
                cmp(sid, yr, float(rec[col]))
    # TAF dimensions
    for pref, catcol, dim, cols in (('bffd757a', 'majoreligibility_group', 'elig', ('countever_enrolled', 'averageenrollmentpermonth')), ('5c267647', 'programtype', 'program', ('counteverenrolled', 'averageenrollmentpermonth')),
                                    ('93b36a8e', 'dualstatus', 'dual', ('counteverenrolled', 'averageenrollmentpermonth')), ('50f83c5a', 'benefitpackage', 'benefit', ('counteverenrolled', 'averageenrollmentpermonth')),
                                    ('c0bef49e', 'managedcare_participation', 'mc', ('counteverenrolled', 'averageenrollmentpermonth'))):
        for x in csv_rows(pref, ('state', 'Nebraska')):
            cat = pc.slug(x[catcol].strip())
            for col, kind in zip(cols, ('ever', 'avg_monthly')):
                sid = f'nea_mcd_taf_{dim}_{cat}_{kind}'
                v = c.parse_num(x[col])[0]
                if (sid, int(x['year']), 'all') in by:
                    cmp(sid, int(x['year']), v)
    # managed care summary
    for x in csv_rows('52ed908b', ('state', 'Nebraska')):
        yr = int(x['year'])
        t = c.parse_num(x['total_medicaid_enrollees'])[0]
        a = c.parse_num(x['total_medicaid_enrollment_in_any_type_of_managed_care'])[0]
        cc = c.parse_num(x['medicaid_enrollment_in_comprehensive_managed_care'])[0]
        cmp('nea_mcd_mc_medicaid_enrollees', yr, t)
        cmp('nea_mcd_mc_any_enrollees', yr, a)
        cmp('nea_mcd_mc_comprehensive_enrollees', yr, cc)
        cmp('nea_mcd_mc_any_share_pct', yr, a / t * 100)
        cmp('nea_mcd_mc_comprehensive_share_pct', yr, cc / t * 100)
    # renewals (monthly sums from the CSV)
    ep = csv_rows('5abea2e0', ('state_abbreviation', 'NE'))
    m = {}
    for x in ep:
        m.setdefault(x['reporting_period'], {})[x['original_or_updated']] = x
    for yr in (2023, 2024, 2025):
        per = [p for p in m if p[:4] == str(yr)]
        sums = {}
        for col, sid in (('beneficiaries_with_a_renewal_due', 'nea_mcd_renewals_due_year'), ('beneficiaries_whose_coverage_was_renewed_total', 'nea_mcd_renewed_year'), ('beneficiaries_disenrolled_at_renewal_total', 'nea_mcd_disenrolled_year'),
                         ('beneficiaries_disenrolled_for_procedural_reasons_at_renewal', 'nea_mcd_disenrolled_procedural_year')):
            tot = 0
            for p in per:
                rec = m[p].get('U') or m[p].get('O')
                v = c.parse_num(rec.get(col))[0]
                tot += v or 0
            sums[sid] = tot
            cmp(sid, yr, tot)
        cmp('nea_mcd_disenrolled_share_pct', yr, sums['nea_mcd_disenrolled_year'] / sums['nea_mcd_renewals_due_year'] * 100)
    # maternal and behavioral (annual)
    for x in csv_rows('9c9ad0d1', ('state', 'Nebraska')):
        cmp('nea_mcd_nas_rate_per1000', int(x['year']), c.parse_num(x['rate_per_1000_births'])[0])
        cmp('nea_mcd_nas_count', int(x['year']), c.parse_num(x['number_of_beneficiaries'])[0])
    for x in csv_rows('4d4eaf55', ('geography', 'Nebraska')):
        if x['category'] == 'Enrolled in 1915(c) waiver':
            cmp('nea_mcd_hcbs1915c_enrollees_count', int(x['year']), c.parse_num(x['count_of_enrollees'])[0])
            cmp('nea_mcd_hcbs1915c_enrollees_pct', int(x['year']), c.parse_num(x['percentage_of_enrollees'])[0])
    for x in csv_rows('bb4936ea', ('state', 'Nebraska')):
        cnd = x['_condition'].strip()
        if cnd == 'Any behavioral health condition':
            cmp('nea_mcd_bh_any_condition_count', int(x['year']), c.parse_num(x['number_of_beneficiaries'])[0])
    return {'checked': checked, 'agree': agree, 'disagree': checked - agree, 'rate': agree / checked, 'disagreements': miss[:30]}


if __name__ == '__main__':
    OUT['cms'] = cms()
    print('cms', {k: v for k, v in OUT['cms'].items() if k != 'disagreements'}, OUT['cms']['disagreements'][:6])
    OUT['acs'] = acs()
    print('acs', {k: v for k, v in OUT['acs'].items() if k != 'disagreements'}, OUT['acs']['disagreements'][:6])
    c.dump_json(os.path.join(c.SCRATCH, 'verify', 'verify_acs_cms.json'), OUT, indent=1)
