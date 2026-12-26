"""Build the staged rows + indicator metadata + manifest for the Medicaid HCBS / DD slice (topic-disability-dd, part hcbs_dd).

    python scripts/data-pull/disability/hcbs_dd/build_stage.py

Reads only cached source files (run fetch_sources.py first). Writes ONLY:
  public/data/geo_indicators_disability_hcbs_dd_{taf_ltss_2019_2023,cms_enrollment_2016_2022,nebraska_ddd_fy2023_2025,rsa_vr_2021_2024}.json
  scripts/data-pull/manifests/disability_hcbs_dd.json, disability_hcbs_dd_indicator_metadata.json
  scripts/data-pull/.cache/disability/hcbs_dd/build_notes.json (suppression counts etc.)
Nothing is imputed; suppressed cells are value null + reason. See README.md for the transform and suppression rules.
"""
import csv, datetime, io, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common as C  # noqa: E402
import ltss  # noqa: E402
import ne_values as NV  # noqa: E402
import hist_values as HV  # noqa: E402

dd = C.dd
NOW = datetime.datetime.now().strftime('%Y-%m-%d')

SRC_TAF = ('CMS / Mathematica, Medicaid Long-Term Services and Supports Annual Expenditures and Users data tables '
           '(T-MSIS Analytic Files), medicaid.gov/medicaid/long-term-services-supports/reports-evaluations')
SRC_1915C = 'CMS data.medicaid.gov, Section 1915(c) waiver program participants (T-MSIS Analytic Files, TAF Release 1)'
SRC_ELIG = 'CMS data.medicaid.gov, Major Eligibility Group Information for Medicaid and CHIP Beneficiaries by Year (T-MSIS Analytic Files)'
SRC_DDD = 'Nebraska DHHS Division of Developmental Disabilities, annual and biennial reports (published reports)'
SRC_RSA = 'U.S. Department of Education RSA, ETA-9169 Statewide Performance Report, Title IV Vocational Rehabilitation, Nebraska (published report)'

ROWS = {}      # file -> rows
META = {}      # id -> metadata
NOTES = {'suppressed': {}, 'withheld_2019_2020_spending': 0}


def add_meta(iid, label, unit, kind, decimals, direction, mtype, definition, source, vintage, race_basis, race_basis_note,
             comparable, domain='health', sub='hcbs_dd', per=None, pooled=False, extra=None):
    m = dict(label=label, domain=domain, subTopic=sub, unit=unit, kind=kind, decimals=decimals, direction=direction,
             comparableAcrossRaces=comparable, measureType=mtype, definition=definition, source=source, vintage=vintage,
             pooled=pooled, race_basis=race_basis, race_basis_note=race_basis_note)
    if per:
        m['per'] = per
    if extra:
        m.update(extra)
    META[iid] = m


def row(file, iid, year, value, race='all', num=None, den=None, suppressed=False, reason=None, source=None, period=None, **extra):
    m = META[iid]
    r = dict(indicator_id=iid, indicator=m['label'], domain=m['domain'], **C.GEO, race_group=race,
             raceth_label=C.RACE_LABEL_NH.get(race, race), year=year, value=value, unit=m['unit'])
    if num is not None:
        r['numerator'] = num
    if den is not None:
        r['denominator'] = den
    r['suppressed'] = bool(suppressed)
    if suppressed:
        r['value'] = None
        r['suppression_reason'] = reason
    r['source'] = source or m['source']
    if period:
        r['period'] = period
    for k, v in extra.items():
        if v is not None:
            r[k] = v
    ROWS.setdefault(file, []).append(r)
    return r


# ====================================================================================================================
# 1. CMS / Mathematica TAF LTSS data tables (state, CY2019-2023, by race/ethnicity)
# ====================================================================================================================
F_TAF = 'geo_indicators_disability_hcbs_dd_taf_ltss_2019_2023.json'
TAF_RACE_BASIS_NOTE = ('Race groups are non-Hispanic single race (White, Black, American Indian and Alaska Native, Asian and Pacific Islander combined, '
                       'Multiracial) plus Hispanic of any race: mutually exclusive. Race and ethnicity come from state-reported T-MSIS values where they are '
                       'present and of good quality and are otherwise imputed (Bayesian surname-geocoding companion file), so race-specific counts and '
                       'amounts are approximations (CMS/Mathematica data tables introduction). The Asian group includes Native Hawaiian and Pacific Islander; '
                       'there is no separate NHPI group. Race-unknown users are not shown, so race groups do not sum exactly to the all-race total.')
SPEND_WITHHELD = ('CMS/Mathematica data notes (2019-2021 release, Nebraska): the state reported that its 2019 and 2020 section 1915(c) waiver expenditures were '
                  'lower than expected and may be underestimated in T-MSIS; spending amounts and shares for that year are withheld.')
MIN_DEN = 100   # STATS.MIN_DENOMINATOR (scripts/data-quality/standard.mjs): a share whose denominator is below 100 is suppressed
MIN_MEAN_N = 30  # a per-user mean built on fewer than 30 users is suppressed (sample size below 30)
DS_REASON = 'Suppressed by the source (DS): small cell (1 to 10 users) or a cell from which a small cell could be derived.'


def dq_flag(cache, kind, year):
    if year != 2023:
        return 'taf_dq_ratings_in_data_notes'
    d = cache.get(f'{kind}|2023|DQ') or {}
    short = {'Institutional LTSS FFS Users Rating': 'inst_ffs', 'Institutional LTSS MC Users Rating': 'inst_mc',
             'HCBS FFS Users Rating': 'hcbs_ffs', 'HCBS MC Users Rating': 'hcbs_mc',
             'Institutional LTSS FFS Expenditures Rating': 'inst_ffs', 'Institutional LTSS MC Expenditures Rating': 'inst_mc',
             'HCBS FFS Expenditures Rating': 'hcbs_ffs', 'HCBS MC Expenditures Rating': 'hcbs_mc'}
    return 'taf_dq_2023:' + ';'.join(f"{short.get(k, k)}={v.replace(' Concern', '').lower()}" for k, v in d.items())


def race_cols(header, kind_total):
    """Map race slug -> (total_col, pct_col) for C-table race sheets; header strings are matched exactly (never by position)."""
    out = {}
    for src, slug in C.TAF_RACE.items():
        t = next(i for i, h in enumerate(header) if h == f'{src} (total)')
        out[slug] = t
    return out


def taf_counts(cache, kind, year, suffix):
    """{race: (value or None, flag)} from a C1/C2 race sheet; 'all' is the '<X> (total)' column."""
    rec = cache[f'{kind}|{year}|{suffix}']
    h, r = rec['header'], rec['Nebraska']
    out = {'all': C.num(r[1])}
    for slug, i in race_cols(h, None).items():
        out[slug] = C.num(r[i])
    return out, rec


def taf_pcts(cache, kind, year):
    """{race: value} from B1/B2 BalanceByRaceEthn ('% HCBS' and '% HCBS for <race>')."""
    rec = cache[f'{kind}|{year}|BalanceByRaceEthn']
    h, r = rec['header'], rec['Nebraska']
    out = {'all': C.num(r[h.index('% HCBS')])}
    norm = [x.lower().replace('% hcbs for ', '').strip() for x in h]
    for short, slug in C.TAF_RACE_B.items():
        out[slug] = C.num(r[norm.index(short.lower())])
    return out, rec


def build_taf():
    cache = ltss.load_ne_cache()
    yrs = C.LTSS_YEARS
    mt_race = dict(race_basis='nonhispanic_all', race_basis_note=TAF_RACE_BASIS_NOTE)
    vint = '2019-2023'
    # --- metadata ---
    cnt = [('ltss_users', 'Medicaid long-term services and supports users (T-MSIS)', 'LTSSByRaceEthn',
            'Unduplicated Medicaid beneficiaries with at least one paid long-term services and supports (LTSS) claim or encounter in the calendar year: institutional (nursing facility, ICF/IID, mental health facility) plus home and community-based services (HCBS).'),
           ('hcbs_users', 'Medicaid home and community-based services users (T-MSIS)', 'HCBSByRaceEthn',
            'Unduplicated Medicaid beneficiaries with at least one paid home and community-based services (HCBS) claim or encounter in the calendar year: 1915(c) waivers, 1915(i), 1915(j), 1915(k), PACE, personal care, home health, rehabilitative services, case management and private duty nursing. Money Follows the Person is excluded from the total.'),
           ('institutional_users', 'Medicaid institutional long-term care users (T-MSIS)', 'INSTByRaceEthn',
            'Unduplicated Medicaid beneficiaries with at least one paid nursing facility, ICF/IID or mental health facility claim in the calendar year.'),
           ('nursing_facility_users', 'Medicaid nursing facility users (T-MSIS)', 'NFByRaceEthn',
            'Unduplicated Medicaid beneficiaries with at least one paid nursing facility claim in the calendar year.'),
           ('icf_iid_users', 'Medicaid ICF/IID users, intermediate care facilities for people with intellectual disabilities (T-MSIS)', 'ICFByRaceEthn',
            'Unduplicated Medicaid beneficiaries with at least one paid intermediate care facility for individuals with intellectual disabilities (ICF/IID) claim in the calendar year. Small groups are suppressed by the source.'),
           ('waiver_1915c_users', 'Medicaid 1915(c) HCBS waiver users with a paid claim (T-MSIS)', '1915CByRaceEthn',
            'Unduplicated Medicaid beneficiaries with at least one paid section 1915(c) home and community-based waiver claim in the calendar year (claims-based; differs from the enrollment-based count of waiver enrollees).')]
    spd = [('ltss_spending', 'Medicaid long-term services and supports spending (T-MSIS)', 'LTSSByRaceEthn', 'Total Medicaid LTSS expenditures in the calendar year (fee-for-service, managed care payments to providers, supplemental payments).'),
           ('hcbs_spending', 'Medicaid home and community-based services spending (T-MSIS)', 'HCBSByRaceEthn', 'Medicaid HCBS expenditures in the calendar year.'),
           ('waiver_1915c_spending', 'Medicaid 1915(c) HCBS waiver spending (T-MSIS)', '1915CByRaceEthn', 'Medicaid section 1915(c) waiver expenditures in the calendar year.'),
           ('icf_iid_spending', 'Medicaid ICF/IID spending (T-MSIS)', 'ICFByRaceEthn', 'Medicaid intermediate care facility for individuals with intellectual disabilities (ICF/IID) expenditures in the calendar year. Small groups are suppressed by the source.')]
    for iid, lab, suf, d in cnt:
        add_meta('dd.hcbs.' + iid, lab, 'count', 'count', 0, 'neutral', 'count', d + ' Counts of people; race groups use approximate (partly imputed) race.',
                 SRC_TAF, vint, comparable=False, **mt_race, extra={'source_type': 'open_data_download'})
    for iid, lab, suf, d in spd:
        add_meta('dd.hcbs.' + iid, lab, 'usd', 'amount', 0, 'neutral', 'total', d + ' Calendar-year dollars, not inflation-adjusted. Nebraska 2019 and 2020 amounts are withheld (state-reported underestimate).',
                 SRC_TAF, vint, comparable=False, **mt_race, extra={'source_type': 'open_data_download'})
    add_meta('dd.hcbs.hcbs_share_users', 'Share of Medicaid long-term services and supports users receiving home and community-based services (T-MSIS)', 'percent_0_100', 'share', 1,
             'higher_better', 'share', 'HCBS users divided by all LTSS users (the CMS user-based rebalancing measure), by race and ethnicity. Higher means more people are served at home or in the community rather than in an institution.',
             SRC_TAF, vint, comparable=True, **mt_race, extra={'source_type': 'open_data_download'})
    add_meta('dd.hcbs.hcbs_share_spending', 'Share of Medicaid long-term services and supports spending on home and community-based services (T-MSIS)', 'percent_0_100', 'share', 1,
             'higher_better', 'share', 'HCBS expenditures divided by all LTSS expenditures (the CMS expenditure-based rebalancing measure), by race and ethnicity. Nebraska 2019 and 2020 are withheld (state-reported underestimate of waiver expenditures).',
             SRC_TAF, vint, comparable=True, **mt_race, extra={'source_type': 'open_data_download'})
    for iid, lab, d in [('waiver_1915c_spending_per_user', 'Medicaid 1915(c) HCBS waiver spending per user (T-MSIS)', '1915(c) waiver expenditures divided by 1915(c) waiver users'),
                        ('hcbs_spending_per_user', 'Medicaid home and community-based services spending per user (T-MSIS)', 'HCBS expenditures divided by HCBS users')]:
        add_meta('dd.hcbs.' + iid, lab, 'usd', 'amount', 0, 'neutral', 'mean', d + ' (calendar year; Medicaid dollars per person who used the service, not per enrollee). Computed here from two published columns; Nebraska 2019 and 2020 withheld.',
                 SRC_TAF, vint, comparable=True, **mt_race, extra={'source_type': 'open_data_download', 'derived_from': 'published numerator and denominator columns'})
    # IDD subpopulation + urban/rural (all-race; the source publishes no race split for these)
    nr = dict(race_basis='not_applicable', race_basis_note='All-race statewide measure: the source publishes this split without a race breakdown.')
    add_meta('dd.hcbs.hcbs_share_users_idd', 'Share of Medicaid long-term services and supports users with autism, intellectual or developmental disabilities receiving home and community-based services (T-MSIS)',
             'percent_0_100', 'share', 1, 'higher_better', 'share', 'HCBS users divided by all LTSS users within the T-MSIS claims-based subpopulation "people with autism spectrum disorder, intellectual disabilities, or developmental disabilities". Published for 2022 and 2023 only.',
             SRC_TAF, '2022-2023', comparable=True, **nr, extra={'source_type': 'open_data_download'})
    add_meta('dd.hcbs.hcbs_spending_share_idd', 'Share of Medicaid long-term services and supports spending on home and community-based services for people with autism, intellectual or developmental disabilities (T-MSIS)',
             'percent_0_100', 'share', 1, 'higher_better', 'share', 'HCBS expenditures divided by all LTSS expenditures within the T-MSIS claims-based subpopulation "people with autism spectrum disorder, intellectual disabilities, or developmental disabilities". Published for 2022 and 2023 only.',
             SRC_TAF, '2022-2023', comparable=True, **nr, extra={'source_type': 'open_data_download'})
    add_meta('dd.hcbs.waiver_1915c_users_idd', 'Medicaid 1915(c) HCBS waiver users with autism, intellectual or developmental disabilities (T-MSIS)', 'count', 'count', 0, 'neutral', 'count',
             '1915(c) waiver users in the T-MSIS claims-based subpopulation "people with autism spectrum disorder, intellectual disabilities, or developmental disabilities" (2023 only; the 2022 release has no user-count table by subpopulation).',
             SRC_TAF, '2023', comparable=False, **nr, extra={'source_type': 'open_data_download'})
    for res in ('urban', 'rural'):
        add_meta(f'dd.hcbs.hcbs_share_users_{res}', f'Share of Medicaid long-term services and supports users receiving home and community-based services, {res} residents (T-MSIS)',
                 'percent_0_100', 'share', 1, 'higher_better', 'share', f'HCBS users divided by all LTSS users among beneficiaries whose ZIP code is classified {res} (RUCA-based), all races combined.',
                 SRC_TAF, vint, comparable=True, **nr, extra={'source_type': 'open_data_download', 'geography_basis': f'{res} residence of beneficiary (state-level split, not a place)'})
        add_meta(f'dd.hcbs.hcbs_share_spending_{res}', f'Share of Medicaid long-term services and supports spending on home and community-based services, {res} residents (T-MSIS)',
                 'percent_0_100', 'share', 1, 'higher_better', 'share', f'HCBS expenditures divided by all LTSS expenditures among beneficiaries whose ZIP code is classified {res} (RUCA-based), all races combined. Nebraska 2019 and 2020 are withheld.',
                 SRC_TAF, vint, comparable=True, **nr, extra={'source_type': 'open_data_download', 'geography_basis': f'{res} residence of beneficiary (state-level split, not a place)'})

    def withheld(year):
        return year in (2019, 2020)

    def mk_count(iid, kind, suffix, year, spending=False):
        counts, rec = taf_counts(cache, kind, year, suffix)
        for race, (v, flag) in counts.items():
            if spending and withheld(year):
                NOTES['withheld_2019_2020_spending'] += 1
                row(F_TAF, iid, year, None, race, suppressed=True, reason=SPEND_WITHHELD, period=f'CY{year}', quality_flag='state_reported_underestimate', source_flag=flag)
            elif v is None:
                NOTES['suppressed'][iid] = NOTES['suppressed'].get(iid, 0) + 1
                row(F_TAF, iid, year, None, race, suppressed=True, reason=DS_REASON if flag == 'DS' else f'Not reported by the source ({flag}).', period=f'CY{year}',
                    quality_flag=dq_flag(cache, 'A2' if spending else 'A1', year), source_flag=flag)
            else:
                row(F_TAF, iid, year, v, race, period=f'CY{year}', quality_flag=dq_flag(cache, 'A2' if spending else 'A1', year))
        return counts

    store = {}
    for y in yrs:
        for iid, _l, suf, _d in cnt:
            store[('u', iid, y)] = mk_count('dd.hcbs.' + iid, 'C1', suf, y)
        for iid, _l, suf, _d in spd:
            store[('s', iid, y)] = mk_count('dd.hcbs.' + iid, 'C2', suf, y, spending=True)

    # shares by race, numerator/denominator from the matching C tables
    for y in yrs:
        for which, kind, num_key, den_key, iid, spending in [('u', 'B1', 'hcbs_users', 'ltss_users', 'dd.hcbs.hcbs_share_users', False),
                                                            ('s', 'B2', 'hcbs_spending', 'ltss_spending', 'dd.hcbs.hcbs_share_spending', True)]:
            pct, rec = taf_pcts(cache, kind, y)
            nums, dens = store[(which, num_key, y)], store[(which, den_key, y)]
            for race, (v, flag) in pct.items():
                n, _ = nums.get(race, (None, None))
                dn, _ = dens.get(race, (None, None))
                if spending and withheld(y):
                    NOTES['withheld_2019_2020_spending'] += 1
                    row(F_TAF, iid, y, None, race, suppressed=True, reason=SPEND_WITHHELD, period=f'CY{y}', quality_flag='state_reported_underestimate')
                elif v is None:
                    NOTES['suppressed'][iid] = NOTES['suppressed'].get(iid, 0) + 1
                    row(F_TAF, iid, y, None, race, suppressed=True, reason=f'Not reported by the source ({flag}).', period=f'CY{y}', source_flag=flag)
                elif dn is not None and dn < MIN_DEN and spending is False:
                    NOTES['min_denominator'] = NOTES.get('min_denominator', 0) + 1
                    row(F_TAF, iid, y, None, race, num=n, den=dn, suppressed=True, reason=f'Denominator below {MIN_DEN} users ({dn}): project minimum for a share (reliability standard); the source publishes {v}.', period=f'CY{y}')
                else:
                    row(F_TAF, iid, y, v, race, num=n, den=dn, period=f'CY{y}', quality_flag=dq_flag(cache, 'A2' if spending else 'A1', y))

    # per-user spending
    for y in yrs:
        for iid, sk, uk in [('dd.hcbs.waiver_1915c_spending_per_user', 'waiver_1915c_spending', 'waiver_1915c_users'),
                            ('dd.hcbs.hcbs_spending_per_user', 'hcbs_spending', 'hcbs_users')]:
            sp, us = store[('s', sk, y)], store[('u', uk, y)]
            for race in ['all'] + list(C.TAF_RACE.values()):
                (s, _), (u, _) = sp[race], us[race]
                if withheld(y):
                    NOTES['withheld_2019_2020_spending'] += 1
                    row(F_TAF, iid, y, None, race, suppressed=True, reason=SPEND_WITHHELD, period=f'CY{y}', quality_flag='state_reported_underestimate')
                elif u is not None and 0 < u < MIN_MEAN_N:
                    NOTES['min_n_mean'] = NOTES.get('min_n_mean', 0) + 1
                    row(F_TAF, iid, y, None, race, num=s, den=u, suppressed=True, reason=f'Fewer than {MIN_MEAN_N} users ({u}): per-user amount suppressed (sample size below 30).', period=f'CY{y}')
                elif s is None or u is None or u == 0:
                    row(F_TAF, iid, y, None, race, suppressed=True, reason='Spending or user count suppressed or zero in the source, so the per-user amount cannot be computed.', period=f'CY{y}')
                else:
                    row(F_TAF, iid, y, round(s / u, 2), race, num=s, den=u, period=f'CY{y}', quality_flag=dq_flag(cache, 'A2', y))

    # IDD subpopulation shares
    for y in (2022, 2023):
        for kind, iid, spending in [('B1', 'dd.hcbs.hcbs_share_users_idd', False), ('B2', 'dd.hcbs.hcbs_spending_share_idd', True)]:
            rec = cache[f'{kind}|{y}|BalanceBySubpop']
            h, r = rec['header'], rec['Nebraska']
            col = next(i for i, x in enumerate(h) if 'autism' in x)
            v, flag = C.num(r[col])
            n = d_ = None
            if y == 2023 and not spending:
                hc = cache['C1|2023|HCBSBySubpop']; lc = cache['C1|2023|LTSSBySubpop']
                ci = next(i for i, x in enumerate(hc['header']) if x.startswith('People with autism') and x.endswith('(total)'))
                cl = next(i for i, x in enumerate(lc['header']) if x.startswith('People with autism') and x.endswith('(total)'))
                n, d_ = C.num(hc['Nebraska'][ci])[0], C.num(lc['Nebraska'][cl])[0]
            row(F_TAF, iid, y, v, 'all', num=n, den=d_, period=f'CY{y}', quality_flag=dq_flag(cache, 'A2' if spending else 'A1', y))
    cc = cache['C1|2023|1915CBySubpop']
    ci = next(i for i, x in enumerate(cc['header']) if x.startswith('People with autism') and x.endswith('(total)'))
    v, _ = C.num(cc['Nebraska'][ci])
    row(F_TAF, 'dd.hcbs.waiver_1915c_users_idd', 2023, v, 'all', period='CY2023', quality_flag=dq_flag(cache, 'A1', 2023))

    # urban / rural shares (all races)
    for y in yrs:
        for kind, ck_h, ck_l, base, spending in [('B1', 'C1', 'C1', 'dd.hcbs.hcbs_share_users_', False), ('B2', 'C2', 'C2', 'dd.hcbs.hcbs_share_spending_', True)]:
            rec = cache[f'{kind}|{y}|BalanceByResidence']
            h, r = rec['header'], rec['Nebraska']
            hc = cache[f'{ck_h}|{y}|HCBSByResidence']; lc = cache[f'{ck_l}|{y}|LTSSByResidence']
            for res in ('urban', 'rural'):
                col = next(i for i, x in enumerate(h) if res in x.lower())
                v, flag = C.num(r[col])
                hcol = next(i for i, x in enumerate(hc['header']) if x == f'{res.capitalize()} residence (total)')
                lcol = next(i for i, x in enumerate(lc['header']) if x == f'{res.capitalize()} residence (total)')
                n, dn = C.num(hc['Nebraska'][hcol])[0], C.num(lc['Nebraska'][lcol])[0]
                if spending and withheld(y):
                    NOTES['withheld_2019_2020_spending'] += 1
                    row(F_TAF, base + res, y, None, 'all', suppressed=True, reason=SPEND_WITHHELD, period=f'CY{y}', quality_flag='state_reported_underestimate')
                else:
                    row(F_TAF, base + res, y, v, 'all', num=n, den=dn, period=f'CY{y}', quality_flag=dq_flag(cache, 'A2' if spending else 'A1', y))


# ====================================================================================================================
# 2. CMS data.medicaid.gov: 1915(c) waiver enrollees (2020-2022) and 'persons with disabilities' eligibility group (2016-2022)
# ====================================================================================================================
F_CMS = 'geo_indicators_disability_hcbs_dd_cms_enrollment_2016_2022.json'


def build_cms():
    nr = dict(race_basis='not_applicable', race_basis_note='All-race statewide measure. The dataset also has race and ethnicity subpopulation rows for some topics, but the 1915(c) waiver file carries only the all-enrollee row for Nebraska.')
    add_meta('dd.hcbs.medicaid_enrolled_1915c_count', 'Medicaid enrollees enrolled in a 1915(c) HCBS waiver (T-MSIS enrollment)', 'count', 'count', 0, 'neutral', 'count',
             'Medicaid enrollees (comprehensive benefits, full year) who were enrolled in a section 1915(c) home and community-based services waiver program during the calendar year, from T-MSIS Analytic Files Release 1.',
             SRC_1915C, '2020-2022', comparable=False, **nr, extra={'source_type': 'open_data_download'})
    add_meta('dd.hcbs.medicaid_enrolled_1915c_share', 'Share of Medicaid enrollees enrolled in a 1915(c) HCBS waiver (T-MSIS enrollment)', 'percent_0_100', 'share', 1, 'neutral', 'share',
             'Enrolled in a 1915(c) waiver divided by all Medicaid enrollees in the file universe (the published denominator). A larger share is not better or worse: it depends on the state benefit design.',
             SRC_1915C, '2020-2022', comparable=True, **nr, extra={'source_type': 'open_data_download'})
    nrb = dict(race_basis='not_applicable', race_basis_note='All-race statewide count by eligibility group; the source publishes no race split for it.')
    add_meta('dd.hcbs.medicaid_disability_group_ever_enrolled', 'Medicaid and CHIP beneficiaries ever enrolled in the disability eligibility group (T-MSIS)', 'count', 'count', 0, 'neutral', 'count',
             'Beneficiaries ever enrolled during the year in the major eligibility group "Persons with disabilities" (duplicated count: a person who changes group is counted in each).',
             SRC_ELIG, '2016-2022', comparable=False, domain='health_insurance', sub='medicaid_disability', **nrb, extra={'source_type': 'open_data_download'})
    add_meta('dd.hcbs.medicaid_disability_group_avg_monthly', 'Medicaid and CHIP average monthly enrollment in the disability eligibility group (T-MSIS)', 'count', 'count', 0, 'neutral', 'count',
             'Average monthly enrollment in the major eligibility group "Persons with disabilities".',
             SRC_ELIG, '2016-2022', comparable=False, domain='health_insurance', sub='medicaid_disability', **nrb, extra={'source_type': 'open_data_download'})
    # 1915(c): API rows (primary path = downloadable CSV; the API is the verifier's second path)
    b = dd.get_bytes(C.CMS1915C_CSV, cache_name='1915c_2020_2022.csv')
    for r in csv.DictReader(io.StringIO(b.decode('utf-8-sig'))):
        if r['Geography'] != C.STATE_NAME or r['Category'] != 'Enrolled in 1915(c) waiver':
            continue
        y = int(r['Year'])
        n, _ = C.num(r['Count of enrollees']); d, _ = C.num(r['Denominator count of enrollees'])
        row(F_CMS, 'dd.hcbs.medicaid_enrolled_1915c_count', y, n, 'all', period=f'CY{y}')
        row(F_CMS, 'dd.hcbs.medicaid_enrolled_1915c_share', y, round(100 * n / d, 6), 'all', num=n, den=d, period=f'CY{y}', published_percent=float(r['Percentage of enrollees']))
    # eligibility group: from the downloaded API pages
    j = json.load(open(os.path.join(C.WORK, 'major_elig_year_api.json'), encoding='utf-8'))
    for r in j:
        if r['state'] != C.STATE_NAME or r['majoreligibility_group'] != 'Persons with disabilities':
            continue
        y = int(r['year'])
        for iid, col in [('dd.hcbs.medicaid_disability_group_ever_enrolled', 'countever_enrolled'), ('dd.hcbs.medicaid_disability_group_avg_monthly', 'averageenrollmentpermonth')]:
            v, flag = C.num(r[col])
            if v is None:
                row(F_CMS, iid, y, None, 'all', suppressed=True, reason='Suppressed by the source (DS): fewer than 11 beneficiaries.', period=f'CY{y}', source_flag=flag)
            else:
                row(F_CMS, iid, y, v, 'all', period=f'CY{y}', quality_flag=('dq_atlas_unusable' if r.get('dunusable') else None))


# ====================================================================================================================
# 3. Nebraska DHHS DDD published reports
# ====================================================================================================================
F_DDD = 'geo_indicators_disability_hcbs_dd_nebraska_ddd_fy2023_2025.json'
DDD_FLAG = {2023: 'FY2023 report title "Division of Developmental Disabilities Demographics"; FY2024 and FY2025 titled "Medicaid HCBS Waiver Demographics". Counts not strictly comparable across the three reports.'}


def build_ddd():
    nr = dict(race_basis='not_applicable', race_basis_note='All-race statewide count. The DDD reports publish race only as whole-percent shares of people served (separate measure).')
    st = dict(source_type='published_report')
    FY = 'July 1 - June 30 state fiscal year'
    defs = {
        'served_total': ('People served by Nebraska DHHS HCBS waivers and programs (annual report)', 'Total people served in the fiscal year by the Division of Developmental Disabilities as printed in the annual report: FY2023 "People Served" (Division demographics), FY2024 and FY2025 "People Served" (Medicaid HCBS waiver demographics). People who move between waivers are counted once in the total but in each waiver below, so waiver counts add to more than the total in FY2024 and FY2025.'),
        'served_cdd_waiver': ('People served by the Nebraska Comprehensive Developmental Disabilities waiver (annual report)', 'People served in the fiscal year under the Comprehensive Developmental Disabilities (CDD) 1915(c) waiver. FY2025 is printed as people "with a service authorization".'),
        'served_ddad_waiver': ('People served by the Nebraska Developmental Disabilities Adult Day waiver (annual report)', 'People served in the fiscal year under the Developmental Disabilities Adult Day (DDAD) 1915(c) waiver, ages 21 and over. FY2025 is printed as people "with a service authorization".'),
        'served_family_support_waiver': ('People served by the Nebraska Family Support waiver (annual report)', 'People served in the fiscal year under the Family Support Waiver (FSW) for children and youth with developmental disabilities (approved by CMS March 1, 2024; first reported in FY2024).'),
        'served_ad_waiver': ('People served by the Nebraska Aged and Disabled waiver (annual report)', 'People served in the fiscal year under the Aged and Disabled (AD) 1915(c) waiver: people age 65 and older and people of all ages with disabilities who meet nursing facility level of care. Not specific to developmental disability.'),
        'served_tbi_waiver': ('People served by the Nebraska Traumatic Brain Injury waiver (annual report)', 'People served in the fiscal year under the Traumatic Brain Injury (TBI) 1915(c) waiver.'),
        'bsdc_census': ('Residents of Beatrice State Developmental Center at fiscal year end (annual report)', 'Census of the Beatrice State Developmental Center (state-run ICF/IID, including the Crisis Stabilization Unit) at the end of the fiscal year.'),
        'applications_dd_waivers': ('Applications processed for Nebraska developmental disabilities waivers (annual report)', 'Applications processed by the Eligibility and Enrollment team for the DD waivers in the fiscal year.'),
        'applications_ad_waiver': ('Applications processed for the Nebraska Aged and Disabled waiver (annual report)', 'Applications processed by the Eligibility and Enrollment team for the Aged and Disabled waiver in the fiscal year.'),
        'dd_funding_offers': ('People offered Nebraska developmental disabilities waiver funding in the year (annual report)', 'People who received a funding offer for a developmental disabilities waiver in the fiscal year (a person can receive offers for more than one waiver, so the by-waiver offers in the report add to more than this total).'),
    }
    for sfx, (lab, d) in defs.items():
        add_meta('dd.nebraska_ddd.' + sfx, lab, 'count', 'count', 0, 'neutral', 'count', d + f' State fiscal year {FY}. Source type: published report (PDF).',
                 SRC_DDD, 'FY2023-FY2025', comparable=False, **nr, extra=st)
    for sfx, lab, d in [('expenditure_total', 'Nebraska DHHS developmental disabilities division spending, all programs (annual report)', 'Total funds expended through the Division of Developmental Disabilities in the fiscal year (waivers plus Beatrice State Developmental Center).'),
                        ('expenditure_cdd_waiver', 'Nebraska Comprehensive Developmental Disabilities waiver spending (annual report)', 'Funds expended on the CDD waiver in the fiscal year.'),
                        ('expenditure_ddad_waiver', 'Nebraska Developmental Disabilities Adult Day waiver spending (annual report)', 'Funds expended on the DDAD waiver in the fiscal year.'),
                        ('expenditure_tbi_waiver', 'Nebraska Traumatic Brain Injury waiver spending (annual report)', 'Funds expended on the TBI waiver in the fiscal year.'),
                        ('expenditure_ad_waiver', 'Nebraska Aged and Disabled waiver spending (annual report)', 'Funds expended on the Aged and Disabled waiver in the fiscal year.'),
                        ('expenditure_bsdc', 'Beatrice State Developmental Center spending (annual report)', 'Funds expended on the Beatrice State Developmental Center in the fiscal year.')]:
        add_meta('dd.nebraska_ddd.' + sfx, lab, 'usd', 'amount', 0, 'neutral', 'total', d + f' State and federal funds, dollars, fiscal year {FY}. Published for FY2023 and FY2024 only.',
                 SRC_DDD, 'FY2023-FY2024', comparable=False, **nr, extra=st)
    for sfx, lab, d in [('cost_per_person_cdd_waiver', 'Nebraska Comprehensive Developmental Disabilities waiver average annual cost per person (annual report)', 'Average annual cost per person on the CDD waiver.'),
                        ('cost_per_person_ddad_waiver', 'Nebraska Developmental Disabilities Adult Day waiver average annual cost per person (annual report)', 'Average annual cost per person on the DDAD waiver.'),
                        ('cost_per_person_ad_waiver', 'Nebraska Aged and Disabled waiver average annual cost per person (annual report)', 'Average annual cost per person on the AD waiver.'),
                        ('cost_per_person_tbi_waiver', 'Nebraska Traumatic Brain Injury waiver average annual cost per person (annual report)', 'Average annual cost per person on the TBI waiver.'),
                        ('cost_per_person_bsdc', 'Beatrice State Developmental Center average annual cost per resident (annual report)', 'Average annual cost per person at the Beatrice State Developmental Center.')]:
        add_meta('dd.nebraska_ddd.' + sfx, lab, 'usd', 'amount', 0, 'neutral', 'mean', d + f' Dollars, fiscal year {FY}. Published for FY2023 and FY2024 only. The Family Support waiver cost of $0 in FY2024 (new waiver) is not staged.',
                 SRC_DDD, 'FY2023-FY2024', comparable=False, **nr, extra=st)
    add_meta('dd.nebraska_ddd.dd_waitlist_count', 'People on the Nebraska developmental disabilities waiver waiting list (registry)', 'count', 'count', 0, 'lower_better', 'count',
             'People eligible for DD waiver services and waiting for a funding offer (the DDD "registry" / "waitlist"), a point-in-time count. One value per calendar year: the latest dated count published in that year (as-of date in the period field). '
             'Dates and definitions vary (registry vs. "true" waiting list; many listed people already receive state-funded services). DDD declared the waitlist ended in FY2025 and publishes no count after November 1, 2024. Counts before July 2020 are not in any openly downloadable DDD report found (2008: 3,465 and a 2013 figure of 1,775 "past date of need" use other definitions and are not staged).',
             SRC_DDD, '2020-2024', comparable=False, **nr, extra=st)
    add_meta('dd.nebraska_ddd.served_race_share', 'Share of people served by Nebraska DHHS HCBS waivers, by race and ethnicity (annual report)', 'percent_0_100', 'share', 0, 'neutral', 'composition',
             'Whole-percent share of people served in the fiscal year, by race and ethnicity as printed in the annual report (infographic). Whole-percent rounding: shares add to 99-101. Not a rate: compare with population shares, not with each other.',
             SRC_DDD, 'FY2023-FY2025', comparable=False, race_basis='mixed',
             race_basis_note='Categories as printed: American Indian or Alaska Native, Asian or Pacific Islander, Black or African American, Hispanic or Latino, Two or More, Unknown, White (Not Hispanic). They add to about 100, so they appear mutually exclusive, but the report states only that White is not Hispanic; how Hispanic origin is assigned for the other race categories is not stated. Asian and Pacific Islander are combined. "Unknown" is not staged as a race row.',
             extra=st)
    # rows
    for sfx, y, v, pdf, pg, how, quote in NV.DDD_COUNTS + NV.DDD_USD:
        iid = 'dd.nebraska_ddd.' + sfx
        extra = dict(source_type='published_report', source_pdf=pdf, source_page=pg)
        if sfx == 'served_total' and y == 2023:
            extra['quality_flag'] = DDD_FLAG[2023]
        row(F_DDD, iid, y, v, 'all', period=f'FY{y}', **extra)
    obs = {o[0]: o for o in NV.WAITLIST_OBS}
    by_year = {}
    for o in NV.WAITLIST_OBS:
        by_year.setdefault(int(re.search(r'(19|20)\d\d', o[0]).group(0)), []).append(o)   # WAITLIST_OBS is in chronological order
    for y in NV.WAITLIST_STAGED_YEARS:
        o = by_year[y][-1]
        row(F_DDD, 'dd.nebraska_ddd.dd_waitlist_count', y, o[1], 'all', period=o[0], source_type='published_report', source_pdf=o[2], source_page=o[3],
            quality_flag='definition varies across dated counts (registry vs true waiting list)')
    for y, (pcts, tot, pdf, pg) in NV.DDD_RACE.items():
        for race, p in pcts.items():
            if race == 'unknown':
                continue
            row(F_DDD, 'dd.nebraska_ddd.served_race_share', y, p, race, den=tot, period=f'FY{y}', source_type='published_report', source_pdf=pdf, source_page=pg,
                quality_flag='whole_percent_rounding_plus_minus_0.5')


# ====================================================================================================================
# 4. RSA ETA-9169 Title IV statewide performance report (vocational rehabilitation) by race/ethnicity
# ====================================================================================================================
F_RSA = 'geo_indicators_disability_hcbs_dd_rsa_vr_2017_2025.json'


def build_rsa():
    basis = ('Participants report ethnicity (Hispanic or Latino, any race) and race separately; the report prints one row per race category and one row for Hispanic or Latino. '
             'A participant may be counted in several rows (the race and ethnicity rows add to more than the statewide total: PY2024 4,535 against 3,957), so groups overlap and must never be summed.')
    rb = dict(race_basis='mixed', race_basis_note=basis)
    add_meta('dd.rsa_vr.participants_served', 'Vocational rehabilitation participants served in Nebraska (RSA statewide report)', 'count', 'count', 0, 'neutral', 'count',
             'Total participants served by the Title IV vocational rehabilitation program (Nebraska statewide report, ETA-9169) in the program year, by participant race and ethnicity. Program year PY2021 = July 1 2021 to June 30 2022 (PY2025 = July 2025 to June 2026). PY2017 and PY2018 form a series break (totals far above PY2019-PY2022; reason not stated). Race rows overlap (multiple selection) and exclude people who did not self-identify.',
             SRC_RSA, 'PY2017-PY2025', comparable=False, **rb, extra={'source_type': 'published_report'})
    add_meta('dd.rsa_vr.participants_exited', 'Vocational rehabilitation participants who exited in Nebraska (RSA statewide report)', 'count', 'count', 0, 'neutral', 'count',
             'Participants who exited the Title IV vocational rehabilitation program in the program year (Nebraska statewide report, ETA-9169), by participant race and ethnicity. A source value of "-" is suppressed.',
             SRC_RSA, 'PY2017-PY2025', comparable=False, **rb, extra={'source_type': 'published_report'})
    for y, d in NV.RSA_VR.items():
        for race, (served, exited) in d.items():
            qf = NV.RSA_BREAK_FLAG if y in (2017, 2018) else None
            row(F_RSA, 'dd.rsa_vr.participants_served', y, served, race, period=NV.RSA_PERIOD[y], source_type='published_report', source_pdf=NV.RSA_PDF[y], quality_flag=qf)
            if exited is None:
                row(F_RSA, 'dd.rsa_vr.participants_exited', y, None, race, suppressed=True, reason='Suppressed by the source: the report prints "-" in this cell.', period=NV.RSA_PERIOD[y],
                    source_type='published_report', source_pdf=NV.RSA_PDF[y])
            else:
                row(F_RSA, 'dd.rsa_vr.participants_exited', y, exited, race, period=NV.RSA_PERIOD[y], source_type='published_report', source_pdf=NV.RSA_PDF[y], quality_flag=qf)


# ====================================================================================================================
# 5. Back-fill to FY2010: CMS-64 based LTSS expenditure reports and CMS-372 1915(c) summaries (published reports)
# ====================================================================================================================
F_OLD = 'geo_indicators_disability_hcbs_dd_cms64_ltss_fy2010_2020.json'
F_372 = 'geo_indicators_disability_hcbs_dd_cms372_waiver_2010_2019.json'
SRC_LTSS_OLD = ('CMS, Medicaid Long-Term Services and Supports Annual Expenditures reports (Truven Health Analytics, then Mathematica; CMS-64 based), FFY2010-FFY2020, '
                'medicaid.gov/medicaid/long-term-services-supports/reports-evaluations')
SRC_372 = 'CMS, Medicaid 1915(c) waiver program CMS-372 annual report summaries, report years 2010-2019 (medicaid.gov, Truven Health Analytics / Mathematica)'


def build_hist():
    nr = dict(race_basis='not_applicable', race_basis_note='All-race statewide measure; these reports publish no race breakdown.')
    pr = dict(source_type='published_report')
    ld = 'Federal fiscal year (October-September); CMS-64 expenditure reports, not T-MSIS claims, so values are not comparable with the T-MSIS (TAF) series from 2019. Each year uses the newest report that publishes it (CMS revises earlier years).'
    add_meta('dd.hcbs.cms64_ltss_spending', 'Medicaid long-term services and supports spending, federal fiscal year (CMS-64 expenditure reports)', 'usd', 'amount', 0, 'neutral', 'total',
             'Total Medicaid LTSS expenditures (institutional plus HCBS), ' + ld, SRC_LTSS_OLD, 'FY2010-FY2020', comparable=False, **nr, extra=pr)
    add_meta('dd.hcbs.cms64_hcbs_spending', 'Medicaid home and community-based services spending, federal fiscal year (CMS-64 expenditure reports)', 'usd', 'amount', 0, 'neutral', 'total',
             'Total Medicaid HCBS expenditures (1915(c) waivers, personal care, home health, case management, PACE and other HCBS), ' + ld, SRC_LTSS_OLD, 'FY2010-FY2020', comparable=False, **nr, extra=pr)
    add_meta('dd.hcbs.cms64_hcbs_share_ltss_spending', 'Share of Medicaid long-term services and supports spending on home and community-based services, federal fiscal year (CMS-64 expenditure reports)',
             'percent_0_100', 'share', 1, 'higher_better', 'share', 'HCBS expenditures divided by total LTSS expenditures (the CMS expenditure rebalancing measure; published to one decimal). ' + ld
             + ' The T-MSIS series dd.hcbs.hcbs_share_spending starts in 2019 and shows 13.5 percent for Nebraska 2019 (withheld) where this CMS-64 series shows 54.8 percent.',
             SRC_LTSS_OLD, 'FY2010-FY2020', comparable=True, **nr, extra=pr)
    add_meta('dd.hcbs.cms64_hcbs_share_ltss_spending_idd', 'Share of Medicaid long-term services and supports spending for people with developmental disabilities that is home and community-based, federal fiscal year (CMS-64 expenditure reports)',
             'percent_0_100', 'share', 1, 'higher_better', 'share', 'HCBS expenditures for the population group "people with developmental disabilities" (people with autism spectrum disorder, intellectual or developmental disabilities from FY2016) divided by that group\'s LTSS expenditures; ICF/IID and other institutional care is the remainder. ' + ld
             + ' The reports for FY2019 and FY2020 give no population breakdown, so the series ends in FY2018.', SRC_LTSS_OLD, 'FY2010-FY2018', comparable=True, **nr, extra=pr)
    add_meta('dd.hcbs.cms64_waiver_1915c_dd_spending', 'Medicaid 1915(c) waiver spending for people with developmental disabilities, federal fiscal year (CMS-64 expenditure reports)', 'usd', 'amount', 0, 'neutral', 'total',
             'Expenditures on section 1915(c) waivers targeting people with developmental disabilities (including intellectual disability and autism). ' + ld + ' FY2016 comes from the FY2016 report; later reports publish no population breakdown of waiver spending.',
             SRC_LTSS_OLD, 'FY2010-FY2016', comparable=False, **nr, extra=pr)
    c372 = 'CMS-372 annual reports from states for section 1915(c) waivers. The year is the report year (waiver years run on different 12-month periods). '
    add_meta('dd.hcbs.cms372_waiver_participants', 'Medicaid 1915(c) waiver participants, all Nebraska waivers (CMS-372 report)', 'count', 'count', 0, 'neutral', 'count',
             'Total participants across all Nebraska 1915(c) waivers (a person in two waivers is counted in each). ' + c372, SRC_372, '2010-2019', comparable=False, **nr, extra=pr)
    add_meta('dd.hcbs.cms372_waiver_participants_dd', 'Medicaid 1915(c) waiver participants in waivers for people with developmental disabilities (CMS-372 report)', 'count', 'count', 0, 'neutral', 'count',
             'Participants in waivers whose target group is people with developmental disabilities (including ID and ASD). ' + c372 + 'The 2014 value is withheld: CMS repeated the 2013 data because Nebraska did not submit an accepted 2014 CMS-372.', SRC_372, '2010-2019', comparable=False, **nr, extra=pr)
    add_meta('dd.hcbs.cms372_waiver_spending_per_participant', 'Average Medicaid 1915(c) waiver spending per participant, all Nebraska waivers (CMS-372 report)', 'usd', 'amount', 0, 'neutral', 'mean',
             'Average waiver-program expenditures per participant across all Nebraska 1915(c) waivers. ' + c372, SRC_372, '2010-2019', comparable=False, **nr, extra=pr)
    add_meta('dd.hcbs.cms372_waiver_spending_per_participant_dd', 'Average Medicaid 1915(c) waiver spending per participant in waivers for people with developmental disabilities (CMS-372 report)', 'usd', 'amount', 0, 'neutral', 'mean',
             'Average waiver-program expenditures per participant in waivers targeting people with developmental disabilities. ' + c372 + 'The 2014 value is withheld (2013 data repeated).', SRC_372, '2010-2019', comparable=False, **nr, extra=pr)
    # --- CMS-64 rows
    for fy, d in HV.LTSS_OLD.items():
        per = f'FFY{fy} (Oct {fy - 1} - Sep {fy})'
        def pg(k):
            return d[k][1], d[k][2]
        for key, iid in [('ltss', 'dd.hcbs.cms64_ltss_spending'), ('hcbs', 'dd.hcbs.cms64_hcbs_spending'), ('ddw', 'dd.hcbs.cms64_waiver_1915c_dd_spending'), ('idd', 'dd.hcbs.cms64_hcbs_share_ltss_spending_idd')]:
            if key not in d:
                continue
            v, rk, page = d[key]
            row(F_OLD, iid, fy, v, 'all', period=per, source_type='published_report', source_pdf=HV.LTSS_REPORTS[rk][1].replace('ltss_', '', 1), source_page=page,
                quality_flag=('FY2016 spending revised between the FY2016 report and the FY2017-2018 report (LTSS $884.3M vs $867.7M); the DD waiver amount is from the FY2016 report' if (fy == 2016 and key == 'ddw') else None))
        v, rk, page = d['share']
        row(F_OLD, 'dd.hcbs.cms64_hcbs_share_ltss_spending', fy, v, 'all', num=d['hcbs'][0], den=d['ltss'][0], period=per, source_type='published_report',
            source_pdf=HV.LTSS_REPORTS[rk][1].replace('ltss_', '', 1), source_page=page)
    # --- CMS-372 rows
    spec = [('all', 'dd.hcbs.cms372_waiver_participants'), ('dd', 'dd.hcbs.cms372_waiver_participants_dd'), ('avg', 'dd.hcbs.cms372_waiver_spending_per_participant'), ('avgdd', 'dd.hcbs.cms372_waiver_spending_per_participant_dd')]
    for fy, d in HV.CMS372.items():
        for key, iid in spec:
            v, kind, folder, name, loc = d[key]
            src = dict(source_type='published_report', source_file=name.replace('cms372_', '', 1))
            src['source_page' if kind == 'pdf' else 'source_sheet'] = loc
            flag = HV.CMS372_FLAGS.get((fy, 'dd' if key in ('dd', 'avgdd') else key)) if key != 'avgdd' or fy == 2018 else None
            if v is None:
                row(F_372, iid, fy, None, 'all', suppressed=True, period=f'CMS 372 report year {fy}', reason='CMS table footnote: Nebraska did not submit an accepted 2014 CMS-372, so the 2013 data are repeated in the 2014 table (0.0 percent change in every column); value withheld.', **src)
            else:
                row(F_372, iid, fy, v, 'all', period=f'CMS 372 report year {fy}', quality_flag=flag, **src)


# ====================================================================================================================
def finalize():
    # unique labels across the registry (case-insensitive) and within this build
    reg = json.load(open(os.path.join(C.OUT, 'indicator_registry.json'), encoding='utf-8-sig'))['indicators']
    taken = {str(v.get('label', '')).strip().lower() for k, v in reg.items() if k not in META}   # ids of this build may already be merged into the registry
    mine = {}
    for iid, m in META.items():
        k = m['label'].strip().lower()
        assert k not in taken, f'label collides with registry: {m["label"]}'
        assert k not in mine, f'duplicate label in build: {m["label"]} ({iid} / {mine[k]})'
        mine[k] = iid
    for iid, m in META.items():
        assert not any(c in m['label'] for c in '%'), iid
    paths = {}
    for f, rows in ROWS.items():
        p, nbytes = dd.write_staged(f, rows)
        paths[f] = (p, nbytes, len(rows))
        print(f, len(rows), 'rows', nbytes, 'bytes')
    with open(os.path.join(C.MANIFEST_DIR, 'disability_hcbs_dd_indicator_metadata.json'), 'w', encoding='utf-8') as f:
        json.dump(META, f, indent=1, ensure_ascii=False)
    ids_by_file = {f: sorted({r['indicator_id'] for r in rows}) for f, rows in ROWS.items()}
    srcs = {F_TAF: ('CMS/Mathematica Medicaid LTSS Annual Expenditures and Users data tables (T-MSIS Analytic Files)', ['A1/A2/B1/B2/C1/C2 Excel workbooks 2019-2023'], 'CY2019-CY2023'),
            F_CMS: ('CMS data.medicaid.gov T-MSIS datasets', ['Section 1915(c) waiver program participants (4d4eaf55-33d3-4468-80b4-63553f4530ae)', 'Major Eligibility Group Information for Medicaid and CHIP Beneficiaries by Year (bffd757a-3ae9-42fc-809a-820c2919496b)'], 'CY2016-CY2022'),
            F_DDD: ('Nebraska DHHS Division of Developmental Disabilities published reports', list(C.NE_DDD_PDFS), 'FY2023-FY2025 (waiting list 2020-2024)'),
            F_RSA: ('U.S. Department of Education RSA ETA-9169 statewide performance reports, Nebraska', list(NV.RSA_PDF.values()), 'PY2017-PY2025'),
            F_OLD: ('CMS Medicaid LTSS Annual Expenditures reports (CMS-64 based)', [v[1] for v in HV.LTSS_REPORTS.values()], 'FFY2010-FFY2020'),
            F_372: ('CMS CMS-372 1915(c) waiver annual report summaries', sorted({v[3] for d in HV.CMS372.values() for k, v in d.items()}), 'report years 2010-2019')}
    man = {'domain': 'health (subTopic hcbs_dd) and health_insurance (subTopic medicaid_disability)',
           'script': 'scripts/data-pull/disability/hcbs_dd/build_stage.py (fetch_sources.py first)',
           'pulled_at': NOW, 'note': 'Nebraska state level only (no county or place table exists for these sources). Suppressed cells are null + reason. Nebraska 2019 and 2020 LTSS spending is withheld (state-reported underestimate). See README.md.',
           'files': {}}
    for f, rows in ROWS.items():
        races = sorted({r['race_group'] for r in rows}); years = sorted({str(r['year']) for r in rows})
        man['files'][f] = dict(output_file=f, source=srcs[f][0], tables=srcs[f][1], vintages=srcs[f][2], geo_levels=['state'], indicators=ids_by_file[f],
                               indicator_ids=len(ids_by_file[f]), rows=len(rows), races=races, years=years, script='scripts/data-pull/disability/hcbs_dd/build_stage.py',
                               pulled_at=NOW, suppressed_rows=sum(1 for r in rows if r['suppressed']))
    with open(os.path.join(C.MANIFEST_DIR, 'disability_hcbs_dd.json'), 'w', encoding='utf-8') as f:
        json.dump(man, f, indent=1)
    json.dump(NOTES, open(os.path.join(C.WORK, 'build_notes.json'), 'w'), indent=1)
    return paths


if __name__ == '__main__':
    build_taf()
    build_cms()
    build_ddd()
    build_rsa()
    build_hist()
    finalize()
    print(NOTES)
