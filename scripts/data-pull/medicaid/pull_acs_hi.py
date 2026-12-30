"""ACS 5-year health-insurance and Medicaid-related shares for Nebraska (all geography levels, all vintages the table exists).

Tables (api.census.gov/data/<vintage>/acs/acs5): C27004 employer, C27005 direct purchase, C27006 Medicare, C27007 Medicaid / means-tested public,
C27008 TRICARE, C27009 VA, B27010 coverage type combinations (Medicaid only, Medicare + Medicaid), C27016 coverage by income-to-poverty ratio,
C27018 public coverage by income-to-poverty ratio, B27020 coverage by citizenship, B27011 coverage by employment status, B27015 coverage by household income,
plus the BACKFILL of the existing race-iteration series (C27001A-I) for the 2010-2014 vintages that the site does not carry yet.
All-race except the C27001 backfill: the Census publishes no race iteration for any of the other tables (checked: groups/<table>A..I -> 404).

Universe: civilian noninstitutionalized population (ACS health-insurance universe). Margins of error: ACS Handbook ch. 8 (proportion formula,
ratio formula when the radicand is negative; sums use the root-sum-of-squares). Suppression: universe below 100 people -> value null (docs/data-standard.md MIN_DENOMINATOR).
Output: public/data/geo_indicators_health_insurance_acs5_*.json (written only here). Suppressed cells go to separate *_suppressed_* files (same convention as the
existing geo_indicators_health_acs5_*_suppressed_* files).
Usage: python pull_acs_hi.py [--years 2023,2024] [--geos state,county] [--dry]
"""
import argparse
import collections
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

YEARS = list(range(2010, 2025))
GEOS = ['state', 'county', 'place', 'zcta', 'tract']
MIN_DEN = 100
PFX = 'nea_hi_acs_'
RACE_ITER = [
    ('H', 'white', 'White'), ('B', 'black', 'Black'), ('I', 'hispanic', 'Latino'), ('D', 'asian', 'Asian American'),
    ('C', 'aian', 'Native American'), ('E', 'nhpi', 'Pacific Islander'), ('G', 'multiracial', 'Mixed/other'), ('F', 'other', 'Other'),
]
ALL = ('all', 'All')

# ---- path predicates (lower-cased label segments, no 'estimate'/'total' prefix) -------------------------------------------------
SEX = r'^(male|female)'
AGE = {'all': None, 'u19': r'^under 19 years', 'a19_64': r'^19 to 64 years', 'a65': r'^65 years and over'}  # strict 19: vintages whose table uses an age-18 cut are skipped (never relabelled)
AGE.update({'u18': r'^under 18 years', 'a18_64': r'^18 to 64 years'})  # legacy cuts: ACS 5-year 2012-2016 and ACS 1-year 2010-2016 tables
AGE_LABEL = {'all': 'all ages', 'u19': 'children under 19', 'a19_64': 'adults 19-64', 'a65': 'adults 65 and over', 'u18': 'children under 18', 'a18_64': 'adults 18-64'}


def seg(s):
    return re.sub(r':$', '', s.strip().lower())


def path_of(label):
    parts = [seg(x) for x in label.split('!!')]
    if parts and parts[0].startswith('estimate'):
        parts = parts[1:]
    if parts and parts[0] == 'total':
        parts = parts[1:]
    return parts


def vars_where(lbls, table, fn):
    out = []
    for var, lab in lbls.items():
        if not (var.endswith('E') and var.startswith(table + '_')) or var.endswith('EA') or var.endswith('NAME'):
            continue
        p = path_of(lab)
        if fn(p):
            out.append(var)
    return sorted(out)


def sexage_fn(age_key, leaf):
    """C27004-9 / C27007: [sex, age, leaf]; all ages: sum the age-level rows, restricted to the leaf."""
    def fn(p):
        if len(p) != 3 or not re.search(SEX, p[0]):
            return False
        if AGE[age_key] and not re.search(AGE[age_key], p[1]):
            return False
        return re.search(leaf, p[2]) is not None
    return fn


def sexage_den(age_key):
    """Universe. All ages: the published TOTAL variable (its own margin of error, smaller than the root-sum-of-squares of the six sex x age rows); an age group: the male + female rows."""
    def fn(p):
        if age_key == 'all':
            return p == []
        return len(p) == 2 and re.search(SEX, p[0]) is not None and re.search(AGE[age_key], p[1]) is not None
    return fn


def S(id_, label, table, num_fn, den_fn, kind='share', direction='neutral', definition='', sub='', per='percent of people', unit=None, decimals=1,
      races='all', min_den=MIN_DEN, comparable=False, universe='civilian noninstitutionalized population'):
    return dict(id=PFX + id_, label=label, table=table, num=num_fn, den=den_fn, kind=kind, direction=direction, definition=definition, sub=sub, per=per,
                unit=unit or ('percent' if kind == 'share' else 'count'), decimals=decimals, races=races, min_den=min_den, comparable=comparable, universe=universe)


def build_specs():
    sp = []
    # --- coverage type by age (sexes summed) ------------------------------------------------------------------------------------
    TYPES = [
        ('employer', 'C27004', 'employer-based health insurance', r'^with employer-based', 'Employer-based coverage', 'neutral',
         [('all', 'Covered by employer-based health insurance', True), ('a19_64', 'Adults 19-64 covered by employer-based health insurance', True), ('u19', 'Children under 19 covered by employer-based health insurance', False)]),
        ('direct', 'C27005', 'direct-purchase health insurance', r'^with direct-purchase', 'Direct-purchase (individual market) coverage', 'neutral',
         [('all', 'Covered by direct-purchase health insurance', True), ('a19_64', 'Adults 19-64 covered by direct-purchase health insurance', True)]),
        ('medicare', 'C27006', 'Medicare', r'^with medicare', 'Medicare coverage', 'neutral',
         [('all', 'Covered by Medicare', True), ('a65', 'Adults 65 and over covered by Medicare', True), ('a19_64', 'Adults 19-64 covered by Medicare (disability or ESRD)', False)]),
        ('medicaid', 'C27007', 'Medicaid or other means-tested public coverage', r'^with medicaid', 'Medicaid/means-tested public coverage', 'neutral',
         [('u19', 'Children under 19 covered by Medicaid/means-tested public coverage', True), ('a19_64', 'Adults 19-64 covered by Medicaid/means-tested public coverage', True), ('a65', 'Adults 65 and over covered by Medicaid/means-tested public coverage', True)]),
        ('tricare', 'C27008', 'TRICARE or military health coverage', r'^with tricare', 'TRICARE/military coverage', 'neutral',
         [('all', 'Covered by TRICARE/military health coverage', True)]),
        ('va', 'C27009', 'VA health care', r'^with va', 'VA health care', 'neutral',
         [('all', 'Covered by VA health care', True)]),
    ]
    for slug, tbl, nm, leaf, tname, direc, ages in TYPES:
        for ak, lab, want_count in ages:
            sid = f'{slug}_{ak}_pct'
            sp.append(S(sid, f'{lab} (%)', tbl, sexage_fn(ak, leaf), sexage_den(ak), direction=direc, sub=f'coverage_{slug}',
                        definition=f'Percent of the civilian noninstitutionalized population ({AGE_LABEL[ak]}) with {nm} (ACS {tbl}; a person can have more than one coverage type, so type shares do not add to the insured share).',
                        per='percent of people in the age group'))
            if want_count and ak == 'all':
                sp.append(S(f'{slug}_count', f'People covered by {nm}', tbl, sexage_fn(ak, leaf), None, kind='count', direction='neutral', sub=f'coverage_{slug}',
                            definition=f'Estimated number of people with {nm} (ACS {tbl}, 5-year estimate with margin of error; people can hold more than one coverage type).',
                            per='people', unit='count', decimals=0))
    # --- uninsured counts / shares by poverty ratio (C27016) --------------------------------------------------------------------
    BANDS = {'lt100': r'^under 1\.00', '100_137': r'^1\.00 to 1\.37', '138_199': r'^1\.38 to 1\.99', 'lt138': r'^(under 1\.00|1\.00 to 1\.37|under 1\.38)', 'lt200': r'^(under 1\.00|1\.00 to 1\.37|under 1\.38|1\.38 to 1\.99)',
             'ge200': r'^(2\.00|3\.00|4\.00|5\.00)'}
    BLABEL = {'lt100': 'below the poverty level (under 100%)', '100_137': 'at 100-137% of the poverty level', '138_199': 'at 138-199% of the poverty level',
              'lt138': 'with income below 138% of the poverty level (ACS bands end at 1.37; 138% is the Medicaid expansion limit)',
              'lt200': 'below 200% of the poverty level', 'ge200': 'at 200% of the poverty level or more'}

    def c27016_num(band, age_key, leaf):
        def fn(p):
            if len(p) != 3 or not re.search(BANDS[band], p[0]):
                return False
            if AGE[age_key] and not re.search(AGE[age_key], p[1]):
                return False
            return re.search(leaf, p[2]) is not None
        return fn

    def c27016_den(band, age_key):
        def fn(p):
            if age_key == 'all':  # the published band total (its own margin of error) rather than the sum of the three age rows
                return len(p) == 1 and re.search(BANDS[band], p[0]) is not None
            if len(p) != 2 or not re.search(BANDS[band], p[0]):
                return False
            if AGE[age_key] and not re.search(AGE[age_key], p[1]):
                return False
            return True
        return fn
    NOC = r'^no health insurance'
    for band, ak, lab in [('lt100', 'all', 'People below poverty'), ('100_137', 'all', 'People at 100-137% of poverty'), ('138_199', 'all', 'People at 138-199% of poverty'), ('ge200', 'all', 'People at 200% of poverty or more'),
                          ('lt138', 'a19_64', 'Adults 19-64 at or below 137% of poverty'), ('lt200', 'u19', 'Children under 19 below 200% of poverty')]:
        sp.append(S(f'uninsured_pov_{band}_{ak}_pct', f'{lab} without health insurance (%)', 'C27016', c27016_num(band, ak, NOC), c27016_den(band, ak), direction='lower_better',
                    sub='uninsured_by_income', definition=f'Percent of {AGE_LABEL[ak]} {BLABEL[band]} with no health insurance coverage (ACS C27016, income-to-poverty ratio). '
                    + ('Adults 19-64 below about 138% of poverty are the Medicaid expansion population in expansion states (Nebraska expanded Medicaid on 1 October 2020).' if band == 'lt138' else ''),
                    per='percent of people in the income group', comparable=True))
    sp.append(S('uninsured_pov_lt138_all_count', 'People at or below 137% of poverty without health insurance', 'C27016', c27016_num('lt138', 'all', NOC), None, kind='count', direction='lower_better',
                sub='uninsured_by_income', definition='Estimated number of people at or below 137% of the poverty level with no health insurance (ACS C27016).', per='people', unit='count', decimals=0))
    # --- public coverage by poverty (C27018) --------------------------------------------------------------------------------------
    def c27018_num(band, age_key):
        def fn(p):
            if len(p) != 3 or not re.search(BANDS[band], p[0]):
                return False
            if AGE[age_key] and not re.search(AGE[age_key], p[1]):
                return False
            return re.search(r'^with public', p[2]) is not None
        return fn
    for band, ak, lab in [('lt138', 'all', 'People at or below 137% of poverty'), ('lt100', 'all', 'People below poverty'), ('lt138', 'u19', 'Children under 19 at or below 137% of poverty')]:
        sp.append(S(f'public_pov_{band}_{ak}_pct', f'{lab} with public health coverage (%)', 'C27018', c27018_num(band, ak), c27016_den(band, ak),
                    sub='public_coverage_by_income', definition=f'Percent of {AGE_LABEL[ak]} {BLABEL[band]} with public health coverage (Medicaid, CHIP, Medicare and other public; ACS C27018).', per='percent of people in the income group'))
    # --- nativity / citizenship (B27020) -------------------------------------------------------------------------------------------
    CIT = {'native': (r'^native$', 'Native-born residents'), 'naturalized': (r'^foreign-born$', 'Naturalized citizens'), 'noncitizen': (r'^foreign-born$', 'Noncitizens')}

    def b27020_fn(grp, leaf):
        def fn(p):
            if grp == 'native':
                return len(p) == 2 and p[0].startswith('native') and re.search(leaf, p[1]) is not None
            if grp == 'naturalized':
                return len(p) == 3 and p[0].startswith('foreign') and p[1] == 'naturalized' and re.search(leaf, p[2]) is not None
            return len(p) == 3 and p[0].startswith('foreign') and p[1] == 'noncitizen' and re.search(leaf, p[2]) is not None
        return fn

    def b27020_den(grp):
        def fn(p):
            if grp == 'native':
                return len(p) == 1 and p[0].startswith('native')
            if grp == 'naturalized':
                return len(p) == 2 and p[0].startswith('foreign') and p[1] == 'naturalized'
            return len(p) == 2 and p[0].startswith('foreign') and p[1] == 'noncitizen'
        return fn
    for grp in ('native', 'naturalized', 'noncitizen'):
        sp.append(S(f'uninsured_{grp}_pct', f'{CIT[grp][1]} without health insurance (%)', 'B27020', b27020_fn(grp, NOC), b27020_den(grp), direction='lower_better', sub='uninsured_by_nativity',
                    definition=f'Percent of {CIT[grp][1].lower()} with no health insurance coverage (ACS B27020, citizenship status). Noncitizens are generally ineligible for federal Medicaid in their first five years of lawful permanent residence.',
                    per='percent of people in the nativity group', comparable=True))
    sp.append(S('public_noncitizen_pct', 'Noncitizens with public health coverage (%)', 'B27020',
                lambda p: len(p) == 4 and p[0].startswith('foreign') and p[1] == 'noncitizen' and re.search(r'^with public', p[3]) is not None, b27020_den('noncitizen'), sub='uninsured_by_nativity',
                definition='Percent of noncitizens (foreign-born, not naturalized) with public health coverage (Medicaid, CHIP, Medicare or other public; ACS B27020).', per='percent of noncitizens'))
    # --- employment (B27011) --------------------------------------------------------------------------------------------------------
    def b27011_fn(g):
        def fn(p):
            if g == 'employed':
                return len(p) == 3 and p[0] == 'in labor force' and p[1] == 'employed' and re.search(NOC, p[2]) is not None
            if g == 'unemployed':
                return len(p) == 3 and p[0] == 'in labor force' and p[1] == 'unemployed' and re.search(NOC, p[2]) is not None
            return len(p) == 2 and p[0] == 'not in labor force' and re.search(NOC, p[1]) is not None
        return fn

    def b27011_den(g):
        def fn(p):
            if g == 'employed':
                return p == ['in labor force', 'employed']
            if g == 'unemployed':
                return p == ['in labor force', 'unemployed']
            return p == ['not in labor force']
        return fn
    for g, lab in (('employed', 'Employed adults 19-64'), ('unemployed', 'Unemployed adults 19-64'), ('notinlf', 'Adults 19-64 not in the labor force')):
        sp.append(S(f'uninsured_emp_{g}_pct', f'{lab} without health insurance (%)', 'B27011', b27011_fn('employed' if g == 'employed' else ('unemployed' if g == 'unemployed' else 'nilf')),
                    b27011_den('employed' if g == 'employed' else ('unemployed' if g == 'unemployed' else 'nilf')), direction='lower_better', sub='uninsured_by_employment',
                    definition=f'Percent of {lab.lower()} with no health insurance coverage (ACS B27011, population 19 to 64 by employment status).', per='percent of adults 19-64 in the group', comparable=True))
    # --- household income (B27015) ----------------------------------------------------------------------------------------------------
    INC = [('lt25k', r'^under \$25,000', 'households with income under $25,000'), ('25_50k', r'^\$25,000 to \$49,999', 'households with income $25,000-$49,999'),
           ('50_75k', r'^\$50,000 to \$74,999', 'households with income $50,000-$74,999'), ('75_100k', r'^\$75,000 to \$99,999', 'households with income $75,000-$99,999'),
           ('100kp', r'^\$100,000 or more', 'households with income $100,000 or more')]
    for k, pat, nm in INC:
        sp.append(S(f'uninsured_hhinc_{k}_pct', f'People in {nm} without health insurance (%)', 'B27015',
                    (lambda pat=pat: (lambda p: len(p) == 2 and re.search(pat, p[0]) is not None and re.search(NOC, p[1]) is not None))(),
                    (lambda pat=pat: (lambda p: len(p) == 1 and re.search(pat, p[0]) is not None))(), direction='lower_better', sub='uninsured_by_income',
                    definition=f'Percent of people in {nm} (past 12 months, inflation-adjusted) with no health insurance coverage (ACS B27015).', per='percent of people in the income group', comparable=True))
    # --- B27010 combinations ----------------------------------------------------------------------------------------------------------
    def b27010_fn(ages, leaf, depth):
        def fn(p):
            if not p or not any(re.search(a, p[0]) for a in ages):
                return False
            return len(p) == depth and re.search(leaf, p[-1]) is not None
        return fn

    def b27010_den(ages):
        def fn(p):
            return len(p) == 1 and any(re.search(a, p[0]) for a in ages)
        return fn
    A64 = [r'^19 to 34', r'^35 to 64', r'^19 to 64']
    A65 = [r'^65 years']
    AU = [r'^under 19', r'^under 18']
    sp.append(S('dual_medicare_medicaid_65_pct', 'Adults 65 and over with both Medicare and Medicaid/means-tested coverage (%)', 'B27010', b27010_fn(A65, r'^with medicare and medicaid', 3), b27010_den(A65),
                sub='dual_eligibles', definition='Percent of adults 65 and over who report both Medicare and Medicaid/means-tested public coverage (ACS B27010: the survey-based counterpart of the dual-eligible population; administrative counts from CMS are staged separately).', per='percent of adults 65 and over'))
    sp.append(S('dual_medicare_medicaid_19_64_pct', 'Adults 19-64 with both Medicare and Medicaid/means-tested coverage (%)', 'B27010', b27010_fn(A64, r'^with medicare and medicaid', 3), b27010_den(A64),
                sub='dual_eligibles', definition='Percent of adults 19-64 who report both Medicare and Medicaid/means-tested public coverage (disability-based Medicare plus Medicaid; ACS B27010).', per='percent of adults 19-64'))
    sp.append(S('medicaid_only_u19_pct', 'Children under 19 with Medicaid/means-tested coverage only (%)', 'B27010', b27010_fn(AU, r'^with medicaid/means-tested public coverage only', 3), b27010_den(AU),
                sub='coverage_medicaid', definition='Percent of children under 19 whose only coverage is Medicaid/means-tested public coverage (ACS B27010).', per='percent of children under 19'))
    sp.append(S('medicaid_only_19_64_pct', 'Adults 19-64 with Medicaid/means-tested coverage only (%)', 'B27010', b27010_fn(A64, r'^with medicaid/means-tested public coverage only', 3), b27010_den(A64),
                sub='coverage_medicaid', definition='Percent of adults 19-64 whose only coverage is Medicaid/means-tested public coverage (ACS B27010).', per='percent of adults 19-64'))
    return sp


def agg(rec, vars_):
    es, ms = [], []
    for v in vars_:
        e = c.num(rec.get(v))
        m = c.num(rec.get(v[:-1] + 'M'))
        if e is None:
            return None, None
        es.append(e)
        ms.append(m)
    if any(m is None for m in ms):
        return sum(es), None
    return sum(es), c.sum_moe(ms)


def compute(spec, rec, numv, denv):
    """(value, moe, numerator, denominator, suppressed, reason)."""
    ne, nm = agg(rec, numv)
    if denv is None:
        if ne is None:
            return None, None, None, None, True, 'api_no_estimate'
        return int(round(ne)), (None if nm is None else round(nm, 1)), int(round(ne)), None, False, None
    de, dm = agg(rec, denv)
    if ne is None or de is None:
        return None, None, None, None, True, 'api_no_estimate'
    if de == 0:
        return None, None, int(round(ne)), 0, True, 'zero_population'
    if spec['min_den'] and de < spec['min_den']:
        return None, None, int(round(ne)), int(round(de)), True, 'low_n'
    p, pm = c.prop_moe(ne, nm, de, dm)
    value = min(max(p * 100.0, 0.0), 100.0)
    moe = None if pm is None else pm * 100.0
    return round(value, 3), None if moe is None else round(moe, 3), int(round(ne)), int(round(de)), False, None


def out_name(geo, yr, sup, is_back):
    """The generator-level file a cell is routed to. write_rows_split then lays each one out as <name>.json (cells with a value, '[]' when none) plus
    <name>_suppressed.json (suppressed-only cells), per year when a file would pass the size cap, so the output already has the deployed layout."""
    if is_back:
        return 'geo_indicators_health_insurance_acs5_c27001_backfill_suppressed_2010_2014.json' if sup else f'geo_indicators_health_insurance_acs5_c27001_backfill_{geo}_2010_2014.json'
    if sup:
        return f'geo_indicators_health_insurance_acs5_suppressed_{geo}_2010_2024.json'
    if geo in ('state', 'county'):
        return 'geo_indicators_health_insurance_acs5_statecounty_2010_2024.json'
    return f'geo_indicators_health_insurance_acs5_{geo}_{yr}.json'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--years')
    ap.add_argument('--geos')
    ap.add_argument('--dry', action='store_true')
    ap.add_argument('--skip-c27001', action='store_true')
    ap.add_argument('--backfill-only', action='store_true', help='re-run only the C27001 backfill specs (2012-2014) and write only the backfill files')
    a = ap.parse_args()
    years = [int(y) for y in a.years.split(',')] if a.years else YEARS
    geos = a.geos.split(',') if a.geos else GEOS
    specs = [] if a.backfill_only else build_specs()
    # C27001 race-iteration backfill specs (existing site ids; 2010-2014 vintages only)
    back = []
    if not a.skip_c27001:
        def c27001(age_key, existing_id, label):
            def num(p):
                return (len(p) == 2 if age_key == 'all' else len(p) == 2) and (AGE[age_key] is None or re.search(AGE[age_key], p[0])) and re.search(r'^no health insurance', p[1]) is not None
            def den(p):
                if age_key == 'all':
                    return p == []  # published total variable
                return len(p) == 1 and re.search(AGE[age_key], p[0]) is not None
            return dict(id=existing_id, label=label, num=num, den=den, age_key=age_key)
        back = [c27001('all', 'acs5_c27001_uninsured_pct', 'Uninsured rate, all ages'), c27001('a19_64', 'acs5_c27001_uninsured_19_64_pct', 'Uninsured rate, adults 19-64'),
                c27001('u19', 'acs5_c27001_uninsured_under19_pct', 'Uninsured rate, children under 19')]
    pmap = c.place_map()
    zset = set(c.ne_zctas())
    tset = c.ne_tracts()
    stats = collections.Counter()
    skips = []
    prov = []
    by_file = collections.defaultdict(list)
    seen = set()
    tables = sorted({s['table'] for s in specs})
    for yr in years:
        lab_cache = {}

        def lbls(t):
            if t not in lab_cache:
                try:
                    lab_cache[t] = c.variables(yr, t)
                except c.SourceError as e:
                    lab_cache[t] = None
                    skips.append({'year': yr, 'table': t, 'reason': 'table not published in this vintage', 'detail': str(e)[:100]})
            return lab_cache[t]

        for geo in geos:
            recs = {}

            def get(table):
                if table in recs:
                    return recs[table]
                recs[table] = None
                if lbls(table) is None:
                    return None
                try:
                    hdr, rows = c.acs_group(yr, table, geo)
                except c.SourceError as e:
                    skips.append({'year': yr, 'table': table, 'geo': geo, 'reason': 'api error', 'detail': str(e)[:140]})
                    return None
                d = {}
                for row in rows:
                    rec = dict(zip(hdr, row))
                    gid = c.geo_id(rec, geo)
                    if gid is not None:
                        d[gid] = rec
                recs[table] = d
                prov.append({'year': yr, 'table': table, 'geo': geo, 'endpoint': f'https://api.census.gov/data/{yr}/acs/acs5', 'rows': len(d)})
                return d

            work = [(s, s['table'], ALL, s['id'], s['label'], s['num'], s['den']) for s in specs]
            if yr <= 2014:
                for b in back:
                    work.append((b, 'C27001', ALL, b['id'], b['label'], b['num'], b['den']))
                    for sfx, slug, lab in RACE_ITER:
                        work.append((b, 'C27001' + sfx, (slug, lab), b['id'], b['label'], b['num'], b['den']))
            for spec, tbl, (rslug, rlab), sid, slabel, nfn, dfn in work:
                d = get(tbl)
                if d is None:
                    continue
                L = lbls(tbl)
                numv = vars_where(L, tbl, nfn)
                denv = vars_where(L, tbl, dfn) if dfn is not None else None
                if not numv or (dfn is not None and not denv):
                    skips.append({'year': yr, 'table': tbl, 'indicator': sid, 'reason': 'variables not found for this vintage', 'detail': f'num={len(numv)} den={len(denv) if denv is not None else None}'})
                    continue
                is_back = 'min_den' not in spec
                spec_eff = spec if not is_back else {'min_den': MIN_DEN}
                for gid, rec in d.items():
                    if geo == 'zcta' and gid not in zset:
                        stats['zcta_not_in_site_geography'] += 1
                        continue
                    if geo == 'tract' and gid not in tset:
                        stats['tract_not_in_site_geography'] += 1
                        continue
                    if geo == 'place' and gid not in pmap:
                        stats['place_not_in_bridge'] += 1
                        continue
                    value, moe, n_, d_, sup, reason = compute(spec_eff, rec, numv, denv)
                    unit = 'percent' if denv is not None else 'count'
                    value, sup, reason = c.zero_pct_high_moe(value, moe, unit, sup, reason)
                    row = {'indicator_id': sid, 'indicator': slabel, 'domain': 'health_insurance', 'geography_id': gid, 'geography_level': geo,
                           'race_group': rslug, 'raceth_label': rlab, 'value': value, 'unit': unit, 'year': yr, 'moe': moe, 'numerator': n_, 'denominator': d_,
                           'suppressed': bool(sup), 'source': f'ACS5-{yr}', 'table': tbl}
                    if geo == 'state':
                        row['geography_name'] = 'Nebraska'
                    elif geo == 'county':
                        row['geography_name'] = rec['NAME']
                    elif geo == 'place':
                        pm = pmap[gid]
                        row['geography_id'] = pm['city_id']
                        row['place_fips'] = gid
                        row['geography_name'] = pm['name']
                    elif geo == 'zcta':
                        row['geography_name'] = rec.get('NAME') or f'ZCTA5 {gid}'
                    elif geo == 'tract':
                        row['geography_name'] = rec['NAME']
                        row['tract_boundaries'] = '2020' if yr >= 2020 else '2010'
                    if value is not None:
                        row['reliability'] = c.cv_tier(value, moe)
                    if sup:
                        row['suppression_reason'] = reason
                    k = (sid, row['geography_id'], yr, rslug)
                    if k in seen:
                        stats['duplicate_key'] += 1
                        continue
                    seen.add(k)
                    fname = out_name(geo, yr, sup, is_back)
                    by_file[fname].append(row)
                    stats[f'rows_{geo}'] += 1
                    stats['suppressed' if sup else 'valued'] += 1
        print(yr, 'done', dict(stats), flush=True)
    summary = {'pulled_at': c.pulled_at(), 'years': years, 'geos': geos, 'stats': dict(stats), 'skips': skips, 'provenance': prov, 'files': {k: len(v) for k, v in by_file.items()}}
    c.dump_json(os.path.join(c.STAGE, 'acs_hi_summary.json'), summary)
    if a.dry:
        c.dump_json(os.path.join(c.STAGE, 'acs_hi_dry_rows.json'), by_file)
        print('dry run: nothing written to public/data')
        return
    full = set(geos) == set(GEOS) and years == YEARS
    for fname, rows in sorted(by_file.items()):
        if a.backfill_only and 'backfill' not in fname:
            continue
        if not full and not a.backfill_only and ('statecounty' in fname or 'suppressed' in fname or 'backfill' in fname):
            print('partial run: skipping aggregated file', fname)
            continue
        for wf, wn, wb in c.write_rows_split(c.OUT, fname, rows):
            print('wrote', wf, wn, wb)


if __name__ == '__main__':
    main()
