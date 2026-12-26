"""Medicaid / CHIP program data for Nebraska from data.medicaid.gov (CMS open data, DKAN datastore API; no key, no login).

Datasets (all public-domain / U.S. Government Works; aggregated CMS tabulations, NOT the restricted T-MSIS research files):
  6165f45b  State Medicaid and CHIP Applications, Eligibility Determinations, and Enrollment Data (monthly, state; P = preliminary, U = updated)
  6c114b2c  Medicaid Enrollment - New Adult Group (CMS-64 enrollment, state, monthly)
  bffd757a / 5c267647 / 93b36a8e / 50f83c5a / c0bef49e   TAF-based annual enrollment by eligibility group / program / dual status / benefit package / managed care
  52ed908b / 5394bcab / 0bef7b8a   Managed care enrollment summary / MLTSS / by program and plan
  5abea2e0 + e6205a51   Eligibility processing (renewals, unwinding) and updated renewal outcomes
  4723da0d  Separate CHIP enrollment
  4d4eaf55 / ee3b9534   1915(c) waiver participants and prematurity / severe maternal morbidity, by race and ethnicity (TAF Release 1)
  9c9ad0d1 / a7cc2aff / a4035a82 / bb4936ea / 905e5046   NAS, severe maternal morbidity, pregnancy, behavioral health among Medicaid and CHIP beneficiaries
  5b19d1d4 Medicaid Financial Management Data (FY2016), d7e4cccb Medicaid and CHIP Eligibility Levels (April 2018)
Annual model: the site stores one value per indicator x geography x race x year, so monthly series are staged as the DECEMBER (year-end) stock and annual sums
only when all 12 months are reported; the full Nebraska monthly series is written to the scratch folder and to fix-reports/medicaid-monthly-nebraska.csv.
Output: public/data/geo_indicators_health_insurance_cms_medicaid_state_2013_2026.json (written only here).
"""
import collections
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

SRC_MCD = 'Centers for Medicare & Medicaid Services, data.medicaid.gov'
IDS = {}


def dsid(prefix):
    """Resolve an 8-character dataset prefix to the full DKAN identifier."""
    if not IDS:
        items = c.http_json(f'{c.MCD}/api/1/metastore/schemas/dataset/items?show-reference-ids=false')
        for x in items:
            IDS[x['identifier'][:8]] = x['identifier']
    return IDS[prefix]


def slug(s):
    return re.sub(r'[^a-z0-9]+', '_', s.lower()).strip('_')


def dq(flag):
    """TAF data-quality flag text -> (suppress?, quality_flag)."""
    f = (flag or '').strip()
    if not f:
        return False, None
    if 'unusable' in f.lower() and 'not' not in f.lower():
        return True, 'taf_dq_unusable'
    return False, 'taf_dq_' + slug(f)


def PLAN_CANON(name):
    n = name.lower()
    for pat, key, lab in ((r'united', 'unitedhealthcare', 'UnitedHealthcare Community Plan of Nebraska'), (r'healthy blue', 'healthy_blue', 'Healthy Blue Nebraska'),
                          (r'nebraska total care', 'nebraska_total_care', 'Nebraska Total Care'), (r'wellcare', 'wellcare', 'WellCare of Nebraska'), (r'molina', 'molina', 'Molina Healthcare of Nebraska'),
                          (r'coventry|aetna', 'aetna', 'Coventry Health Care of Nebraska (Aetna)'), (r'amerihealth|arbor', 'arbor', 'AmeriHealth Caritas (Arbor Health Plan)'), (r'magellan', 'magellan', 'Magellan Health'),
                          (r'mcna', 'mcna', 'MCNA Dental'), (r'immanuel', 'immanuel_pace', 'Immanuel Pathways (PACE)')):
        if re.search(pat, n):
            return key, lab
    return slug(name)[:40], name


def ne_rows(prefix, field='state', value='Nebraska'):
    return c.mcd_all(dsid(prefix), [(field, value)])


def build():
    rows = []
    raw = {}

    # ---------------------------------------------------------------- 1. Performance indicators (monthly)
    src = f'{SRC_MCD}, State Medicaid and CHIP Applications, Eligibility Determinations, and Enrollment Data (6165f45b)'
    pi = ne_rows('6165f45b', 'state_abbreviation', 'NE')
    raw['pi_monthly'] = pi
    by = collections.defaultdict(dict)
    for r in pi:
        by[r['reporting_period']][r['preliminary_or_updated']] = r

    def pick(period):
        d = by.get(period, {})
        return (d.get('U') or d.get('P')), ('U' if 'U' in d else ('P' if 'P' in d else None))
    stock = [('total_medicaid_and_chip_enrollment', 'enrollment_total_dec', 'Medicaid and CHIP enrollment, December (total)'),
             ('total_medicaid_enrollment', 'enrollment_medicaid_dec', 'Medicaid enrollment, December'),
             ('total_chip_enrollment', 'enrollment_chip_dec', 'CHIP enrollment, December'),
             ('medicaid_and_chip_child_enrollment', 'enrollment_child_dec', 'Children enrolled in Medicaid and CHIP, December'),
             ('total_adult_medicaid_enrollment', 'enrollment_adult_dec', 'Adults enrolled in Medicaid, December')]
    for col, sid, lab in stock:
        i = c.reg('nea_mcd_' + sid, lab, 'count', 'neutral',
                  'Number of people enrolled in the program in December of the year, as reported by Nebraska to CMS in the Medicaid and CHIP performance indicator data (the updated report when CMS has one, otherwise the preliminary report). Point-in-time year-end count; the monthly series is available in the staged download.',
                  src, '2013-2025', 'enrollment', per='people', kind='count')
        for yr in range(2013, 2027):
            rec, st = pick(f'{yr}12')
            if not rec:
                continue
            v, mk = c.parse_num(rec.get(col))
            if v is None and mk is None:
                continue
            rows.append(c.mkrow(i, v, yr, source=src, suppressed=v is None, reason=('source_marker_' + mk) if mk else None,
                                flag=('preliminary_report' if st == 'P' else None), extra={'period': f'{yr}-12'}))
    flows = [('new_applications_submitted_to_medicaid_and_chip_agencies', 'applications_year', 'New Medicaid and CHIP applications submitted, calendar year'),
             ('total_medicaid_and_chip_determinations', 'determinations_year', 'Medicaid and CHIP eligibility determinations, calendar year')]
    for col, sid, lab in flows:
        i = c.reg('nea_mcd_' + sid, lab, 'count', 'neutral',
                  'Sum of the twelve monthly counts reported by Nebraska to CMS (performance indicator data); shown only for calendar years in which all 12 months are reported.',
                  src, '2013-2025', 'applications_eligibility', per='applications or determinations', kind='count')
        for yr in range(2013, 2027):
            vals = []
            for mth in range(1, 13):
                rec, st = pick(f'{yr}{mth:02d}')
                v = c.parse_num(rec.get(col))[0] if rec else None
                vals.append(v)
            if all(v is not None for v in vals):
                rows.append(c.mkrow(i, sum(vals), yr, source=src, extra={'period': f'{yr}-01..{yr}-12'}))

    # monthly csv (Nebraska, updated report preferred)
    mon = []
    for period in sorted(by):
        rec, st = pick(period)
        mon.append({'period': period, 'report': st, 'medicaid_and_chip_enrollment': rec.get('total_medicaid_and_chip_enrollment'), 'medicaid_enrollment': rec.get('total_medicaid_enrollment'),
                    'chip_enrollment': rec.get('total_chip_enrollment'), 'child_enrollment': rec.get('medicaid_and_chip_child_enrollment'), 'adult_medicaid_enrollment': rec.get('total_adult_medicaid_enrollment'),
                    'new_applications': rec.get('new_applications_submitted_to_medicaid_and_chip_agencies'), 'determinations': rec.get('total_medicaid_and_chip_determinations'),
                    'expansion_state': rec.get('state_expanded_medicaid')})
    raw['monthly_series'] = mon

    # ---------------------------------------------------------------- 2. New adult group (CMS-64 enrollment)
    src = f'{SRC_MCD}, Medicaid Enrollment - New Adult Group (6c114b2c); state-reported CMS-64 enrollment'
    na = ne_rows('6c114b2c', 'state', 'Nebraska')
    raw['new_adult'] = na
    latest = {}
    for r in na:
        key = (int(r['enrollment_year']), int(r['enrollment_month']))
        up = (int(r['updated_year'] or 0), int(r['updated_month'] or 0))
        if key not in latest or up > latest[key][0]:
            latest[key] = (up, r)
    i_adult = c.reg('nea_mcd_expansion_adults_dec', 'Medicaid expansion (new adult group) enrollees, December', 'count', 'neutral',
                    'Unduplicated individuals in the Medicaid new adult group (the ACA expansion group, adults 19-64 up to 138% of poverty) enrolled during December, from the state-reported CMS-64 enrollment data (latest update of each month). Nebraska began covering the group on 1 October 2020.',
                    src, '2020-2025', 'expansion', per='people', kind='count')
    i_new = c.reg('nea_mcd_expansion_adults_newly_eligible_dec', 'Medicaid expansion enrollees who are newly eligible, December', 'count', 'neutral',
                  'New adult group enrollees counted as newly eligible (not eligible under pre-ACA rules) in December, CMS-64 enrollment data.', src, '2020-2025', 'expansion', per='people', kind='count')
    i_tot64 = c.reg('nea_mcd_cms64_enrollees_dec', 'Medicaid enrollees, December (CMS-64 enrollment report)', 'count', 'neutral',
                    'Unduplicated individuals enrolled in Medicaid at any time during December, from the state-reported CMS-64 enrollment report (latest update of each month). Counts people enrolled during the month, so it differs from the point-in-time performance indicator count; used to cover 2014-2016, which the performance indicator data omit for Nebraska.',
                    src, '2014-2025', 'enrollment', per='people', kind='count')
    i_share = c.reg('nea_mcd_expansion_adults_share_pct', 'Share of Medicaid enrollees in the expansion adult group, December', 'percent', 'neutral',
                    'New adult group enrollees as a percent of all Medicaid enrollees in December (CMS-64 enrollment data).', src, '2020-2025', 'expansion', per='percent of Medicaid enrollees', kind='share')
    for (yr, mth), (up, r) in sorted(latest.items()):
        if mth != 12:
            continue
        g, gm = c.parse_num(r['total_viii_group_enrollees'])
        n, nm = c.parse_num(r['total_viii_group_newly_eligible_enrollees'])
        t, tm = c.parse_num(r['total_medicaid_enrollees'])
        if t is not None:
            rows.append(c.mkrow(i_tot64, t, yr, source=src, extra={'period': f'{yr}-12'}))
        if g is not None:
            rows.append(c.mkrow(i_adult, g, yr, source=src, extra={'period': f'{yr}-12'}))
            if t:
                rows.append(c.mkrow(i_share, g / t * 100, yr, source=src, num=g, den=t, extra={'period': f'{yr}-12'}))
        if n is not None:
            rows.append(c.mkrow(i_new, n, yr, source=src, extra={'period': f'{yr}-12'}))

    # ---------------------------------------------------------------- 3. TAF annual enrollment by dimension
    DIMS = [('bffd757a', 'majoreligibility_group', 'elig', 'eligibility group', ['countever_enrolled', 'averageenrollmentpermonth']),
            ('5c267647', 'programtype', 'program', 'program', ['counteverenrolled', 'averageenrollmentpermonth']),
            ('93b36a8e', 'dualstatus', 'dual', 'dual-eligible status', ['counteverenrolled', 'averageenrollmentpermonth']),
            ('50f83c5a', 'benefitpackage', 'benefit', 'benefit package', ['counteverenrolled', 'averageenrollmentpermonth']),
            ('c0bef49e', 'managedcare_participation', 'mc', 'managed care type', ['counteverenrolled', 'averageenrollmentpermonth'])]
    for pref, catcol, dim, dimlab, cols in DIMS:
        src = f'{SRC_MCD}, T-MSIS Analytic Files (TAF) annual enrollment by {dimlab} ({pref}); CMS aggregate tabulation'
        data = ne_rows(pref, 'state', 'Nebraska')
        raw['taf_' + dim] = data
        for r in data:
            cat = r[catcol].strip()
            flag_col = r.get('dunusable', r.get('dqunusable', ''))
            sup, qf = dq(flag_col)
            for col, kind_, klabel in ((cols[0], 'ever', 'ever enrolled during the year'), (cols[1], 'avg_monthly', 'average monthly enrollment')):
                sid = f'nea_mcd_taf_{dim}_{slug(cat)}_{kind_}'
                c.reg(sid, f'Medicaid and CHIP enrollees, {dimlab}: {cat} ({klabel})', 'count', 'neutral',
                      f'Number of people {klabel} in Medicaid or CHIP in the category "{cat}" ({dimlab}), from the CMS T-MSIS Analytic Files annual tabulation. Categories of one dimension add to the total enrollment; "Unknown" is a data-quality category, not a real group.',
                      src, '2016-2022', 'enrollment_by_group', per='people', kind='count')
                v, mk = c.parse_num(r[col])
                rows.append(c.mkrow(sid, None if sup else v, r['year'], source=src, suppressed=sup or v is None,
                                    reason=('taf_dq_unusable' if sup else (('source_marker_' + mk) if mk else None)), flag=qf))

    # ---------------------------------------------------------------- 4. Managed care
    src = f'{SRC_MCD}, Managed Care Enrollment Summary (52ed908b); Managed Long Term Services and Supports (5394bcab)'
    mc = ne_rows('52ed908b')
    raw['mc_summary'] = mc
    i_t = c.reg('nea_mcd_mc_medicaid_enrollees', 'Medicaid enrollees (managed care report, total)', 'count', 'neutral',
                'Total Medicaid enrollees in the state managed care enrollment report (as of July 1 of the report year).', src, '2016-2024', 'managed_care', per='people', kind='count')
    i_a = c.reg('nea_mcd_mc_any_enrollees', 'Medicaid enrollees in any type of managed care', 'count', 'neutral',
                'Medicaid enrollees enrolled in any type of managed care (comprehensive MCO, PCCM, MLTSS, behavioral health, dental, transportation, PACE, other) as of July 1.', src, '2016-2024', 'managed_care', per='people', kind='count')
    i_c = c.reg('nea_mcd_mc_comprehensive_enrollees', 'Medicaid enrollees in comprehensive managed care (MCO)', 'count', 'neutral',
                'Medicaid enrollees in comprehensive risk-based managed care organizations (Nebraska Heritage Health) as of July 1.', src, '2016-2024', 'managed_care', per='people', kind='count')
    i_pa = c.reg('nea_mcd_mc_any_share_pct', 'Share of Medicaid enrollees in any managed care', 'percent', 'neutral',
                 'Percent of Medicaid enrollees enrolled in any type of managed care as of July 1.', src, '2016-2024', 'managed_care', per='percent of Medicaid enrollees', kind='share')
    i_pc = c.reg('nea_mcd_mc_comprehensive_share_pct', 'Share of Medicaid enrollees in comprehensive managed care', 'percent', 'neutral',
                 'Percent of Medicaid enrollees in comprehensive managed care organizations as of July 1.', src, '2016-2024', 'managed_care', per='percent of Medicaid enrollees', kind='share')
    for r in mc:
        t, _ = c.parse_num(r['total_medicaid_enrollees'])
        a, _ = c.parse_num(r['total_medicaid_enrollment_in_any_type_of_managed_care'])
        cc, _ = c.parse_num(r['medicaid_enrollment_in_comprehensive_managed_care'])
        yr = r['year']
        for sid, v in ((i_t, t), (i_a, a), (i_c, cc)):
            if v is not None:
                rows.append(c.mkrow(sid, v, yr, source=src))
        if t and a is not None:
            rows.append(c.mkrow(i_pa, a / t * 100, yr, source=src, num=a, den=t))
        if t and cc is not None:
            rows.append(c.mkrow(i_pc, cc / t * 100, yr, source=src, num=cc, den=t))
    ml = ne_rows('5394bcab')
    raw['mltss'] = ml
    i_l = c.reg('nea_mcd_mltss_only_enrollees', 'Medicaid enrollees in managed long-term services and supports (MLTSS-only plans)', 'count', 'neutral',
                'Medicaid enrollees enrolled in a managed long-term services and supports (MLTSS) plan that covers LTSS only, as of July 1. Zero for years in which Nebraska had no such plan.', src, '2016-2024', 'managed_care', per='people', kind='count')
    for r in ml:
        v, mk = c.parse_num(r['managed_ltss_only_enrollees'])
        if v is not None:
            rows.append(c.mkrow(i_l, v, r['year'], source=src))
    src = f'{SRC_MCD}, Managed Care Enrollment by Program and Plan (0bef7b8a)'
    pl = ne_rows('0bef7b8a')
    raw['mc_plans'] = pl
    for r in pl:
        prog = r['program_name'].strip()
        pn = r['plan_name'].strip()
        short = re.sub(r'\s*\(.*?\)', '', prog)
        canon, canon_label = PLAN_CANON(pn)
        pclass = ('dental' if re.search('dental', prog, re.I) else 'behavioral_health' if re.search('behavioral', prog, re.I) else 'pace' if re.search('PACE|all-inclusive', prog + pn, re.I) else 'comprehensive')
        sid = f'nea_mcd_mc_plan_{canon}_{pclass}'
        c.reg(sid, f'Managed care enrollment: {canon_label} ({pclass.replace("_", " ")} program)', 'count', 'neutral',
              f'Total Medicaid enrollment in the plan "{pn}" under the program "{prog}" (service area: {r["geographic_region"][:200]}), as reported to CMS in the managed care enrollment by program and plan report (as of July 1). Nebraska Heritage Health plans; plan membership changes by year.',
              src, '2016-2024', 'managed_care_plans', per='people', kind='count')
        v, mk = c.parse_num(r['total_enrollment'])
        if v is not None:
            rows.append(c.mkrow(sid, v, r['year'], source=src, extra={'plan_name': pn, 'program_name': prog, 'parent_organization': r.get('parent_organization', '').strip()}))

    # ---------------------------------------------------------------- 5. Renewals (unwinding) from eligibility processing data
    src = f'{SRC_MCD}, State Medicaid and CHIP Eligibility Processing Data (5abea2e0)'
    ep = ne_rows('5abea2e0', 'state_abbreviation', 'NE')
    raw['eligibility_processing'] = ep
    byp = collections.defaultdict(dict)
    for r in ep:
        byp[r['reporting_period']][r['original_or_updated']] = r
    FIELDS = [('beneficiaries_with_a_renewal_due', 'renewals_due_year', 'Medicaid and CHIP renewals due, calendar year', 'people'),
              ('beneficiaries_whose_coverage_was_renewed_total', 'renewed_year', 'Medicaid and CHIP beneficiaries renewed, calendar year', 'people'),
              ('beneficiaries_whose_coverage_was_renewed_on_an_ex_parte_basis', 'renewed_ex_parte_year', 'Medicaid and CHIP beneficiaries renewed automatically (ex parte), calendar year', 'people'),
              ('beneficiaries_disenrolled_at_renewal_total', 'disenrolled_year', 'Medicaid and CHIP beneficiaries disenrolled at renewal, calendar year', 'people'),
              ('beneficiaries_disenrolled_for_procedural_reasons_at_renewal', 'disenrolled_procedural_year', 'Medicaid and CHIP beneficiaries disenrolled for procedural reasons at renewal, calendar year', 'people')]
    sumv = collections.defaultdict(lambda: collections.defaultdict(list))
    for period, d in sorted(byp.items()):
        rec = d.get('U') or d.get('O')
        yr = int(period[:4])
        for col, sid, lab, per in FIELDS:
            v = c.parse_num(rec.get(col))[0]
            if v is not None:
                sumv[yr][sid].append((period, v))
    ids_cnt = {}
    for col, sid, lab, per in FIELDS:
        ids_cnt[sid] = c.reg('nea_mcd_' + sid, lab, 'count', 'neutral',
                             'Sum of the monthly counts reported by Nebraska to CMS for the unwinding of continuous Medicaid enrollment (the updated report when available, otherwise the original). The unwinding reporting began in March 2023, so 2023 covers April-December; years that are not complete are not staged.',
                             src, '2023-2025', 'unwinding_renewals', per=per, kind='count')
    pct_defs = [('renewed_share_pct', 'Share of Medicaid and CHIP renewals completed with coverage kept', 'renewed_year', 'higher_better'),
                ('renewed_ex_parte_share_pct', 'Share of renewals completed automatically (ex parte)', 'renewed_ex_parte_year', 'neutral'),
                ('disenrolled_share_pct', 'Share of Medicaid and CHIP renewals ending in disenrollment', 'disenrolled_year', 'lower_better'),
                ('disenrolled_procedural_share_pct', 'Share of Medicaid and CHIP renewals ending in procedural disenrollment', 'disenrolled_procedural_year', 'lower_better')]
    ids_pct = {}
    for sid, lab, numid, direc in pct_defs:
        ids_pct[sid] = c.reg('nea_mcd_' + sid, lab, 'percent', direc,
                             'Percent of beneficiaries due for renewal whose renewal ended in the stated outcome, calendar year (monthly counts summed, then divided: never an average of monthly percentages). A procedural disenrollment is coverage ended for a paperwork or administrative reason rather than ineligibility.',
                             src, '2023-2025', 'unwinding_renewals', per='percent of beneficiaries due for renewal', kind='share')
    for yr, d in sorted(sumv.items()):
        if yr < 2023 or yr > 2025:
            continue
        months = {p for lst in d.values() for p, _ in lst}
        full = (len(months) == (9 if yr == 2023 else 12))  # reporting of renewals began with April 2023
        if not full:
            continue
        tot = {sid: sum(v for _, v in lst) for sid, lst in d.items()}
        for col, sid, lab, per in FIELDS:
            if sid in tot:
                rows.append(c.mkrow(ids_cnt[sid], tot[sid], yr, source=src, extra={'period': f'{min(months)[:4]}-{min(months)[4:]}..{max(months)[:4]}-{max(months)[4:]}', 'months_reported': len(months)}))
        due = tot.get('renewals_due_year')
        for sid, lab, numid, direc in pct_defs:
            if due and numid in tot:
                rows.append(c.mkrow(ids_pct[sid], tot[numid] / due * 100, yr, source=src, num=tot[numid], den=due,
                                    extra={'months_reported': len(months), 'period': f'{min(months)[:4]}-{min(months)[4:]}..{max(months)[:4]}-{max(months)[4:]}'}))

    # ---------------------------------------------------------------- 6. Separate CHIP
    src = f'{SRC_MCD}, Separate CHIP Enrollment by Month and State (4723da0d)'
    sc = ne_rows('4723da0d', 'state_abbreviation', 'NE')
    raw['schip'] = sc
    i_s = c.reg('nea_mcd_schip_enrollment_dec', 'Separate CHIP enrollment, December', 'count', 'neutral',
                'Number of children enrolled in separate (stand-alone) CHIP programs in December (T-MSIS Analytic Files and state-submitted totals, from April 2023). Medicaid-expansion CHIP is counted with Medicaid.',
                src, '2023-2025', 'enrollment', per='children', kind='count')
    for r in sc:
        m = re.match(r'(\d{4})\D?(\d{2})', str(r['coverage_month']))
        if m and m.group(2) == '12':
            v, mk = c.parse_num(r['schip_enrollment'])
            if v is not None:
                rows.append(c.mkrow(i_s, v, int(m.group(1)), source=src, extra={'period': f'{m.group(1)}-12'}, flag=('state_submitted' if r.get('data_notes') else None)))

    # ---------------------------------------------------------------- 7. 1915(c) HCBS waiver participants by race and subpopulation (TAF Release 1)
    RACE_MAP = {'American Indian and Alaska Native, non-Hispanic': 'aian', 'Asian/Pacific Islander, non-Hispanic': 'asian', 'Black, non-Hispanic': 'black',
                'Hispanic': 'hispanic', 'Multiracial, non-Hispanic': 'multiracial', 'White, non-Hispanic': 'white'}
    RACE_NOTE = ('CMS TAF race and ethnicity: mutually exclusive categories (Hispanic of any race; the other groups are non-Hispanic). Asian and Pacific Islander are combined '
                 '(published as one group, mapped to Asian); American Indian and Alaska Native is one group; multiracial is non-Hispanic multiracial. Groups do not overlap and add to the total; enrollees with unknown race are not shown.')
    src = f'{SRC_MCD}, Section 1915(c) waiver program participants (4d4eaf55), T-MSIS Analytic Files Release 1'
    w = ne_rows('4d4eaf55', 'geography', 'Nebraska')
    raw['hcbs_1915c'] = w
    i_wc = c.reg('nea_mcd_hcbs1915c_enrollees_count', 'Medicaid enrollees in a 1915(c) home and community-based services waiver', 'count', 'neutral',
                 'Number of Medicaid enrollees enrolled in a Section 1915(c) home and community-based services (HCBS) waiver during the year (CMS T-MSIS Analytic Files tabulation), by race and ethnicity.',
                 src, '2020-2022', 'hcbs_ltss', per='people', kind='count', race_basis='nonhispanic_all', race_note=RACE_NOTE, comparable=False)
    i_wp = c.reg('nea_mcd_hcbs1915c_enrollees_pct', 'Share of Medicaid enrollees in a 1915(c) home and community-based services waiver', 'percent', 'neutral',
                 'Percent of the group\'s Medicaid enrollees who were enrolled in a Section 1915(c) HCBS waiver during the year (numerator and denominator carried). A higher share is not clearly better or worse: waiver access depends on need and on waiting lists, which this source does not report.',
                 src, '2020-2022', 'hcbs_ltss', per='percent of Medicaid enrollees in the group', kind='share', race_basis='nonhispanic_all', race_note=RACE_NOTE, comparable=True)
    for r in w:
        if r['category'] != 'Enrolled in 1915(c) waiver':
            continue
        topic, sub = r['subpopulation_topic'], r['subpopulation'].strip()
        n, nm = c.parse_num(r['count_of_enrollees'])
        d, dm = c.parse_num(r['denominator_count_of_enrollees'])
        p, pm = c.parse_num(r['percentage_of_enrollees'])
        yr = r['year']
        if topic in ('Race and ethnicity', 'Total enrollees', 'N/A'):
            race = RACE_MAP.get(sub, 'all')
            rows.append(c.mkrow(i_wc, n, yr, race=race, source=src, suppressed=n is None, reason=('source_marker_' + nm) if nm else None, extra={'taf_release': r['data_version']}))
            rows.append(c.mkrow(i_wp, p, yr, race=race, source=src, num=n, den=d, suppressed=p is None, reason=('source_marker_' + pm) if pm else None, extra={'taf_release': r['data_version']}))
        elif topic != 'N/A':
            sid = f'nea_mcd_hcbs1915c_pct_{slug(topic)}_{slug(sub)}'
            c.reg(sid, f'Share of Medicaid enrollees in a 1915(c) waiver: {sub} ({topic.lower()})', 'percent', 'neutral',
                  f'Percent of Medicaid enrollees in the group "{sub}" ({topic.lower()}) enrolled in a Section 1915(c) HCBS waiver during the year (TAF tabulation).', src, '2020-2022', 'hcbs_ltss',
                  per='percent of Medicaid enrollees in the group', kind='share')
            rows.append(c.mkrow(sid, p, yr, source=src, num=n, den=d, suppressed=p is None, reason=('source_marker_' + pm) if pm else None))

    # ---------------------------------------------------------------- 8. Prematurity and severe maternal morbidity among Medicaid-covered births, by race
    src = f'{SRC_MCD}, Prematurity and severe maternal morbidity among Medicaid- and CHIP-covered live births (ee3b9534), T-MSIS Analytic Files Release 1'
    sm = ne_rows('ee3b9534', 'geography', 'Nebraska')
    raw['smm_preterm'] = sm
    i_pt = c.reg('nea_mcd_births_preterm_pct', 'Medicaid and CHIP-covered live births that were preterm (%)', 'percent', 'lower_better',
                 'Percent of live births to Medicaid and CHIP beneficiaries aged 15-49 with a preterm birth (under 37 weeks), by race and ethnicity of the mother (CMS TAF tabulation; delivery covered by Medicaid/CHIP). Numerator and denominator are births.',
                 src, '2020-2022', 'medicaid_maternal', per='percent of Medicaid/CHIP-covered live births', kind='share', race_basis='nonhispanic_all', race_note=RACE_NOTE, comparable=True)
    i_sm = c.reg('nea_mcd_births_smm_rate_per10k', 'Severe maternal morbidity among Medicaid and CHIP-covered deliveries (per 10,000)', 'rate', 'lower_better',
                 'Deliveries with at least one severe maternal morbidity (SMM) condition per 10,000 live births covered by Medicaid or CHIP, by race and ethnicity of the mother (CMS TAF tabulation).',
                 src, '2020-2022', 'medicaid_maternal', per='per 10,000 Medicaid/CHIP-covered live births', kind='rate', race_basis='nonhispanic_all', race_note=RACE_NOTE, comparable=True)
    for r in sm:
        topic, sub = r['subpopulation_topic'], r['subpopulation'].strip()
        if topic not in ('Race and ethnicity', 'N/A'):
            continue
        race = RACE_MAP.get(sub, 'all')
        n, nm = c.parse_num(r['count_of_deliveries'])
        d, dm = c.parse_num(r['denominator_count_of_deliveries'])
        p, pm = c.parse_num(r['rate_of_deliveries'])
        if r['category'] == 'Live births that were preterm':
            rows.append(c.mkrow(i_pt, p, r['year'], race=race, source=src, num=n, den=d, suppressed=p is None, reason=('source_marker_' + pm) if pm else None))
        elif r['category'] == 'Deliveries with SMM per 10,000 live births':
            rows.append(c.mkrow(i_sm, p, r['year'], race=race, source=src, num=n, den=d, suppressed=p is None, reason=('source_marker_' + pm) if pm else None))

    # ---------------------------------------------------------------- 9. NAS, SMM, pregnancy, behavioral health (state, annual 2017-2021)
    src = f'{SRC_MCD}, T-MSIS Analytic Files aggregate tabulations for the Medicaid and CHIP population (2017-2021)'
    nas = ne_rows('9c9ad0d1')
    raw['nas'] = nas
    i1 = c.reg('nea_mcd_nas_rate_per1000', 'Neonatal abstinence syndrome among Medicaid and CHIP-covered births (per 1,000)', 'rate', 'lower_better',
               'Newborns with neonatal abstinence syndrome (NAS) per 1,000 births whose delivery was covered by Medicaid or CHIP (CMS T-MSIS Analytic Files tabulation).', src + ' (9c9ad0d1)', '2017-2021', 'medicaid_maternal', per='per 1,000 births covered by Medicaid/CHIP', kind='rate')
    i2 = c.reg('nea_mcd_nas_count', 'Newborns with neonatal abstinence syndrome among Medicaid and CHIP-covered births', 'count', 'lower_better',
               'Number of newborns with NAS whose delivery was covered by Medicaid or CHIP.', src + ' (9c9ad0d1)', '2017-2021', 'medicaid_maternal', per='newborns', kind='count')
    for r in nas:
        n, _ = c.parse_num(r['number_of_beneficiaries'])
        p, pm = c.parse_num(r['rate_per_1000_births'])
        s, qf = dq(r.get('data_quality'))
        rows.append(c.mkrow(i1, None if s else p, r['year'], source=src, num=n, suppressed=s or p is None, reason='taf_dq_unusable' if s else None, flag=qf))
        rows.append(c.mkrow(i2, None if s else n, r['year'], source=src, suppressed=s or n is None, reason='taf_dq_unusable' if s else None, flag=qf))
    smm = ne_rows('a7cc2aff')
    raw['smm'] = smm
    i3 = c.reg('nea_mcd_smm_rate_per10k_all', 'Severe maternal morbidity, Medicaid and CHIP-covered deliveries, all races (per 10,000)', 'rate', 'lower_better',
               'Deliveries with any severe maternal morbidity (SMM) condition per 10,000 deliveries to Medicaid and CHIP beneficiaries (CMS T-MSIS Analytic Files tabulation, 2017-2021).', src + ' (a7cc2aff)', '2017-2021', 'medicaid_maternal', per='per 10,000 deliveries', kind='rate')
    i4 = c.reg('nea_mcd_deliveries_count', 'Deliveries to Medicaid and CHIP beneficiaries', 'count', 'neutral',
               'Number of Medicaid and CHIP beneficiaries with a delivery in the year (CMS TAF tabulation).', src + ' (a7cc2aff)', '2017-2021', 'medicaid_maternal', per='beneficiaries', kind='count')
    dels = {}
    for r in smm:
        if r['_condition'].strip() == 'Beneficiaries with a delivery':
            dels[r['year']] = c.parse_num(r['number_of_beneficiaries'])[0]
    for r in smm:
        cnd = r['_condition'].strip()
        s, qf = dq(r.get('data_quality'))
        n, _ = c.parse_num(r['number_of_beneficiaries'])
        if cnd == 'Beneficiaries with any SMM condition':
            p, pm = c.parse_num(r['rate_of_smm_conditions_per_10000_deliveries'])
            rows.append(c.mkrow(i3, None if s else p, r['year'], source=src, num=n, den=dels.get(r['year']), suppressed=s or p is None, reason='taf_dq_unusable' if s else None, flag=qf))
        elif cnd == 'Beneficiaries with a delivery':
            rows.append(c.mkrow(i4, None if s else n, r['year'], source=src, suppressed=s or n is None, reason='taf_dq_unusable' if s else None, flag=qf))
    pp = ne_rows('a4035a82')
    raw['pregnancy'] = pp
    for r in pp:
        cnd = r['_condition'].strip()
        sid = f'nea_mcd_pregnancy_{slug(cnd)}_count'
        c.reg(sid, f'Medicaid and CHIP beneficiaries: {cnd.lower()}', 'count', 'neutral',
              f'Number of Medicaid and CHIP beneficiaries aged 15-44 in the pregnancy category "{cnd}" during the year (CMS TAF tabulation).', src + ' (a4035a82)', '2017-2021', 'medicaid_maternal', per='beneficiaries', kind='count')
        s, qf = dq(r.get('data_quality'))
        n, _ = c.parse_num(r['number_of_beneficiaries'])
        rows.append(c.mkrow(sid, None if s else n, r['year'], source=src, suppressed=s or n is None, reason='taf_dq_unusable' if s else None, flag=qf))
    bh = ne_rows('bb4936ea')
    raw['behavioral'] = bh
    anybh = {r['year']: c.parse_num(r['number_of_beneficiaries'])[0] for r in bh if r['_condition'].strip() == 'Any behavioral health condition'}
    for r in bh:
        cnd = r['_condition'].strip()
        if cnd == 'Any behavioral health condition':
            sid = 'nea_mcd_bh_any_condition_count'
            c.reg(sid, 'Medicaid and CHIP beneficiaries with any behavioral health condition', 'count', 'neutral',
                  'Number of Medicaid and CHIP beneficiaries with at least one behavioral health condition during the year (CMS TAF tabulation).', src + ' (bb4936ea)', '2017-2021', 'medicaid_behavioral_health', per='beneficiaries', kind='count')
            s, qf = dq(r.get('data_quality'))
            n, _ = c.parse_num(r['number_of_beneficiaries'])
            rows.append(c.mkrow(sid, None if s else n, r['year'], source=src, suppressed=s or n is None, reason='taf_dq_unusable' if s else None, flag=qf))
            continue
        sid = f'nea_mcd_bh_{slug(cnd)}_pct'
        c.reg(sid, f'Beneficiaries with a behavioral health condition who have {cnd.lower()} (%)', 'percent', 'neutral',
              f'Among Medicaid and CHIP beneficiaries with any behavioral health condition, the percent with the condition "{cnd}" (CMS TAF tabulation; conditions overlap, so shares do not add to 100%).',
              src + ' (bb4936ea)', '2017-2021', 'medicaid_behavioral_health', per='percent of beneficiaries with any behavioral health condition', kind='share')
        s, qf = dq(r.get('data_quality'))
        n, _ = c.parse_num(r['number_of_beneficiaries'])
        d = anybh.get(r['year'])
        v = (n / d * 100) if (n is not None and d) else None
        rows.append(c.mkrow(sid, None if s else v, r['year'], source=src, num=n, den=d, suppressed=s or v is None, reason='taf_dq_unusable' if s else None, flag=qf))
    ic = ne_rows('905e5046')
    raw['integrated'] = ic
    for r in ic:
        pop = r['population'].strip()
        sid = f'nea_mcd_integrated_{slug(pop)}_count'
        c.reg(sid, f'Medicaid and CHIP beneficiaries who could benefit from integrated care: {pop.lower()}', 'count', 'neutral',
              f'Number of Medicaid and CHIP beneficiaries in the population "{pop}" (CMS TAF tabulation of beneficiaries who could benefit from integrated behavioral and physical health care).', src + ' (905e5046)', '2017-2021', 'medicaid_behavioral_health', per='beneficiaries', kind='count')
        s, qf = dq(r.get('data_quality'))
        n, _ = c.parse_num(r['number_of_beneficiaries'])
        rows.append(c.mkrow(sid, None if s else n, r['year'], source=src, suppressed=s or n is None, reason='taf_dq_unusable' if s else None, flag=qf))

    # ---------------------------------------------------------------- 10. Financial management data (FY2016) and eligibility levels (April 2018)
    src = f'{SRC_MCD}, Medicaid Financial Management Data (5b19d1d4), CMS-64 state expenditure report'
    fm = ne_rows('5b19d1d4')
    raw['financial'] = fm
    for r in fm:
        if r['program'].strip() == 'Medical Assistance Program' and r['service_category'].strip() == 'Total Net Expenditures':
            for col, sid, lab in (('total_computable', 'fy_total_computable', 'Medicaid medical assistance net expenditures, total computable (dollars)'),
                                  ('federal_share', 'fy_federal_share', 'Medicaid medical assistance net expenditures, federal share (dollars)'),
                                  ('state_share', 'fy_state_share', 'Medicaid medical assistance net expenditures, state share (dollars)')):
                i = c.reg('nea_mcd_' + sid, lab, 'usd', 'neutral', 'Net expenditures of the Medicaid medical assistance program reported by Nebraska on the CMS-64 for the federal fiscal year; this CMS open dataset currently holds fiscal year 2016 only.',
                          src, '2016', 'spending', per='dollars', kind='amount')
                v, mk = c.parse_num(r[col])
                if v is not None:
                    rows.append(c.mkrow(i, v, r['year'], source=src, extra={'fiscal_year': True}))
    src = f'{SRC_MCD}, Medicaid CMS-64 New Adult Group Expenditures (00505e90); state-reported CMS-64 quarterly expenditures'
    ex = ne_rows('00505e90')
    raw['cms64_new_adult_expenditures'] = ex
    latestq = {}
    for r in ex:
        uy, um = int(r['updated_year'] or 0), int(r['updated_month'] or 0)
        if uy < 100 and um > 1000:  # some rows carry month and year in swapped columns
            uy, um = um, uy
        q = r['quarter_end_date']
        if q not in latestq or (uy, um) > latestq[q][0]:
            latestq[q] = ((uy, um), r)
    qs = collections.defaultdict(dict)
    for q, (up, r) in latestq.items():
        qs[int(q[:4])][q] = r
    EXC = [('total_computable_all_medical_assistance_expenditures', 'cms64_all_ma_total_computable_year', 'Medicaid medical assistance expenditures, total computable, calendar year (dollars)', 'CMS-64 total computable (state plus federal) expenditures for all Medicaid medical assistance, sum of the four calendar-year quarters (latest state update of each quarter).'),
           ('total_federal_share_all_medical_assistance_expenditures', 'cms64_all_ma_federal_share_year', 'Medicaid medical assistance expenditures, federal share, calendar year (dollars)', 'Federal share of CMS-64 expenditures for all Medicaid medical assistance, sum of four quarters.'),
           ('total_computable_viii_group_expenditures', 'cms64_expansion_adult_total_computable_year', 'Medicaid expansion adult group expenditures, total computable, calendar year (dollars)', 'CMS-64 total computable expenditures for the new adult (expansion) group, sum of four quarters; Nebraska began covering the group in October 2020.'),
           ('total_federal_share_viii_group_expenditures', 'cms64_expansion_adult_federal_share_year', 'Medicaid expansion adult group expenditures, federal share, calendar year (dollars)', 'Federal share of CMS-64 expenditures for the new adult (expansion) group, sum of four quarters.')]
    for col, sid, lab, dfn in EXC:
        i = c.reg('nea_mcd_' + sid, lab, 'usd', 'neutral', dfn + ' Years with fewer than four reported quarters are not staged. Spending is not adjusted for inflation or enrollment.', src, '2014-2025', 'spending', per='dollars', kind='amount')
        for yr, d in sorted(qs.items()):
            if len(d) != 4:
                continue
            vals = [c.parse_num(r[col])[0] for r in d.values()]
            if all(v is not None for v in vals):
                rows.append(c.mkrow(i, sum(vals), yr, source=src, extra={'period': f'{yr}-Q1..{yr}-Q4'}))
    el = ne_rows('d7e4cccb')
    raw['eligibility_levels'] = el
    src = f'{SRC_MCD}, Medicaid and CHIP Eligibility Levels (d7e4cccb), as of April 1, 2018'
    for r in el:
        for col, sid, lab in (('medicaid_ages_01', 'elig_level_children_0_1', 'Medicaid income limit, infants (ages 0-1), percent of poverty'),
                              ('medicaid_ages_15', 'elig_level_children_1_5', 'Medicaid income limit, children ages 1-5, percent of poverty'),
                              ('medicaid_ages_618', 'elig_level_children_6_18', 'Medicaid income limit, children ages 6-18, percent of poverty'),
                              ('separate_chip', 'elig_level_chip_separate', 'Separate CHIP income limit, percent of poverty'),
                              ('pregnant_women_medicaid', 'elig_level_pregnant_medicaid', 'Medicaid income limit, pregnant women, percent of poverty'),
                              ('parentcaretaker', 'elig_level_parents', 'Medicaid income limit, parents and caretakers, percent of poverty')):
            i = c.reg('nea_mcd_' + sid, lab, 'index', 'higher_better',
                      'Income eligibility limit (modified adjusted gross income, percent of the federal poverty level) for the coverage group in Nebraska as of April 1, 2018 (before the 2020 expansion of Medicaid to adults up to 138% of poverty). Only this 2018 table is machine-readable on data.medicaid.gov.',
                      src, '2018', 'eligibility', per='percent of the federal poverty level', kind='value', decimals=0)
            v, mk = c.parse_num(r.get(col))
            if v is not None:
                rows.append(c.mkrow(i, v, 2018, source=src))
    return rows, raw


def main():
    rows, raw = build()
    out = os.path.join(c.OUT, 'geo_indicators_health_insurance_cms_medicaid_state_2013_2026.json')
    # drop exact-duplicate keys (same id, year, race) keeping the first
    seen, keep = set(), []
    for r in rows:
        k = (r['indicator_id'], r['geography_id'], r['year'], r['race_group'])
        if k in seen:
            continue
        seen.add(k)
        keep.append(r)
    c.atomic_write_text(out, json.dumps(keep, separators=(',', ':'), ensure_ascii=False))
    c.dump_json(os.path.join(c.STAGE, 'cms_medicaid_raw_ne.json'), raw)
    c.dump_json(os.path.join(c.STAGE, 'cms_medicaid_meta.json'), c.META, indent=1)
    cnt = collections.Counter(r['indicator_id'] for r in keep)
    print('rows', len(keep), 'ids', len(cnt), 'dropped dup', len(rows) - len(keep))
    print('suppressed', sum(1 for r in keep if r['suppressed']))


if __name__ == '__main__':
    main()
