"""Medicare, Marketplace and Medicaid-prescribing data for Nebraska from the CMS data portal (data.cms.gov data-api v1; no key, public domain).

Datasets:
  d7fabe1e  Medicare Monthly Enrollment (state and county; annual rows 'Year'): beneficiaries by plan type, age group, dual status, race (SSA/CMS race code)
  6219697b  Medicare Geographic Variation - by National, State & County: per-capita Medicare payments, readmissions, ER visits (fee-for-service beneficiaries)
  05979174  Health Insurance Exchanges Annual Effectuated Enrollment (state, HealthCare.gov platform)
  c37ebe6d  Medicaid Opioid Prescribing Rates - by Geography (state, county, ZIP)
Counts of fewer than 11 beneficiaries are masked by CMS ('*'): they become suppressed rows (never 0).
Output: public/data/geo_indicators_health_insurance_cms_medicare_*.json, ..._cms_marketplace_state_*.json, ..._cms_medicaid_opioid_*.json (written only here).
"""
import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

B = 'https://data.cms.gov/data-api/v1/dataset/'
SRC = 'Centers for Medicare & Medicaid Services, data.cms.gov'
MME = 'd7fabe1e-d19b-4333-9eff-e80e0643f2fd'
GV = '6219697b-8f6c-4164-bed4-cd9317c58ebc'
EXCH = '05979174-881c-4504-8d9b-a2edf61d5a47'
OPI = 'c37ebe6d-f54f-4d7d-861f-fefe345554e6'
RACE_NOTE = ('CMS Medicare Enrollment Database race code (SSA records enhanced with a Hispanic/Asian-Pacific Islander name algorithm): mutually exclusive categories '
             '(White, Black, Asian/Pacific Islander, Hispanic, American Indian/Alaska Native, Other); the groups add to the total except beneficiaries with unknown race. '
             'Misclassification is documented (the algorithm under-identifies Hispanic and American Indian and Alaska Native beneficiaries), so shares are approximate; read as administrative counts, not survey estimates.')
RACEMAP = [('WHITE_TOT_BENES', 'white'), ('BLACK_TOT_BENES', 'black'), ('API_TOT_BENES', 'asian'), ('HSPNC_TOT_BENES', 'hispanic'), ('NATIND_TOT_BENES', 'aian'), ('OTHR_TOT_BENES', 'other')]


def fetch(uid, col, val, extra=''):
    out, off = [], 0
    while True:
        u = (f'{B}{uid}/data?size=5000&offset={off}{extra}&filter[{col}][condition][path]={col}&filter[{col}][condition][operator]=STARTS_WITH&filter[{col}][condition][value]={val}')
        d = c.http_json(u)
        out.extend(d)
        if len(d) < 5000:
            return out
        off += 5000


def geo_of(fips):
    if fips == '31':
        return 'state', '31', 'Nebraska'
    try:
        return 'county', fips, c.county_name(fips)
    except KeyError:
        return None  # e.g. 31999 'unknown county' in Medicare files


def medicare_monthly():
    rows = []
    d = c.http_json(f'{B}{MME}/data?size=5000&offset=0&filter[BENE_STATE_ABRVTN]=NE&filter[MONTH]=Year')
    off = 0
    allr = []
    while True:
        d = c.http_json(f'{B}{MME}/data?size=5000&offset={off}&filter[BENE_STATE_ABRVTN]=NE&filter[MONTH]=Year')
        allr.extend(d)
        if len(d) < 5000:
            break
        off += 5000
    src = f'{SRC}, Medicare Monthly Enrollment (d7fabe1e), annual rows'
    V = '2013-2025'
    M = {}
    def reg(sid, lab, unit, direction, definition, kind=None, per='people', race_basis='not_applicable', race_note='All races combined.', comparable=False):
        M[sid] = c.reg(sid, lab, unit, direction, definition, src, V, 'medicare_enrollment', per=per, kind=kind, race_basis=race_basis, race_note=race_note, comparable=comparable)
    reg('nea_medicare_beneficiaries_count', 'Medicare beneficiaries', 'count', 'neutral', 'Number of people enrolled in Medicare (Part A and/or Part B) during the year, CMS Medicare Monthly Enrollment, annual (year-end) figure.', 'count')
    reg('nea_medicare_original_count', 'Medicare beneficiaries in Original (fee-for-service) Medicare', 'count', 'neutral', 'Medicare beneficiaries in Original Medicare (not Medicare Advantage or other health plans).', 'count')
    reg('nea_medicare_advantage_count', 'Medicare beneficiaries in Medicare Advantage and other health plans', 'count', 'neutral', 'Medicare beneficiaries enrolled in Medicare Advantage or other Medicare health plans.', 'count')
    reg('nea_medicare_advantage_share_pct', 'Share of Medicare beneficiaries in Medicare Advantage and other health plans', 'percent', 'neutral', 'Percent of Medicare beneficiaries enrolled in Medicare Advantage or other Medicare health plans (numerator and denominator carried).', 'share', per='percent of Medicare beneficiaries')
    reg('nea_medicare_disabled_count', 'Medicare beneficiaries under 65 with disabilities', 'count', 'neutral', 'Medicare beneficiaries entitled through disability (including end-stage renal disease). Same CMS series as dd.medicare.disabled_beneficiaries, which carries the longer vintage (state 2010-2025, county 2008-2025); this id is superseded by it in the registry.', 'count')
    reg('nea_medicare_disabled_share_pct', 'Share of Medicare beneficiaries entitled through disability', 'percent', 'neutral', 'Percent of Medicare beneficiaries who are under 65 and entitled through disability. Same CMS series as dd.medicare.disabled_beneficiary_share, which carries the longer vintage (state 2010-2025, county 2008-2025); this id is superseded by it in the registry.', 'share', per='percent of Medicare beneficiaries')
    reg('nea_medicare_dual_count', 'Medicare beneficiaries also enrolled in Medicaid (dual eligibles)', 'count', 'neutral', 'Medicare beneficiaries who are also eligible for Medicaid (full or partial dual eligibility, including QMB, SLMB and QI).', 'count')
    reg('nea_medicare_full_dual_count', 'Medicare beneficiaries with full Medicaid benefits (full dual eligibles)', 'count', 'neutral', 'Medicare beneficiaries who also receive full Medicaid benefits.', 'count')
    reg('nea_medicare_dual_share_pct', 'Share of Medicare beneficiaries who are dual eligibles', 'percent', 'neutral', 'Percent of Medicare beneficiaries who are also eligible for Medicaid.', 'share', per='percent of Medicare beneficiaries')
    reg('nea_medicare_beneficiaries_race_count', 'Medicare beneficiaries in each race and ethnicity group', 'count', 'neutral', 'Number of Medicare beneficiaries by race and ethnicity category (CMS Medicare Enrollment Database), annual figure.', 'count', race_basis='nonhispanic_all', race_note=RACE_NOTE)
    reg('nea_medicare_beneficiaries_race_share_pct', 'Share of Medicare beneficiaries by race and ethnicity', 'percent', 'neutral', 'Race and ethnicity category as a percent of all Medicare beneficiaries in the area (composition: tracks population size, not an outcome).', 'share', per='percent of Medicare beneficiaries', race_basis='nonhispanic_all', race_note=RACE_NOTE)
    for r in allr:
        fips = r['BENE_FIPS_CD']
        if not fips.startswith('31') or (len(fips) not in (2, 5)):
            continue
        g_ = geo_of(fips)
        if g_ is None:
            continue
        lvl, gid, gname = g_
        yr = int(r['YEAR'])
        tot, tm = c.parse_num(r['TOT_BENES'])

        def add(sid, col, race='all'):
            v, mk = c.parse_num(r.get(col))
            rows.append(c.mkrow(sid, v, yr, level=lvl, gid=gid, gname=gname, race=race, source=src, suppressed=v is None, reason=('cms_masked_lt11' if mk == '*' else 'source_marker_' + str(mk)) if v is None else None))
            return v

        def pct(sid, ncol, race='all'):
            n, nm = c.parse_num(r.get(ncol))
            if tot and n is not None:
                rows.append(c.mkrow(sid, n / tot * 100, yr, level=lvl, gid=gid, gname=gname, race=race, source=src, num=n, den=tot))
            else:
                rows.append(c.mkrow(sid, None, yr, level=lvl, gid=gid, gname=gname, race=race, source=src, suppressed=True, reason='cms_masked_lt11'))
        add('nea_medicare_beneficiaries_count', 'TOT_BENES')
        add('nea_medicare_original_count', 'ORGNL_MDCR_BENES')
        add('nea_medicare_advantage_count', 'MA_AND_OTH_BENES')
        pct('nea_medicare_advantage_share_pct', 'MA_AND_OTH_BENES')
        add('nea_medicare_disabled_count', 'DSBLD_TOT_BENES')
        pct('nea_medicare_disabled_share_pct', 'DSBLD_TOT_BENES')
        add('nea_medicare_dual_count', 'DUAL_TOT_BENES')
        add('nea_medicare_full_dual_count', 'FULL_DUAL_TOT_BENES')
        pct('nea_medicare_dual_share_pct', 'DUAL_TOT_BENES')
        for col, race in RACEMAP:
            add('nea_medicare_beneficiaries_race_count', col, race)
            pct('nea_medicare_beneficiaries_race_share_pct', col, race)
    return rows, allr


def geovar():
    rows = []
    allr = fetch(GV, 'BENE_GEO_CD', '31')
    src = f'{SRC}, Medicare Geographic Variation - by National, State & County (6219697b); Original Medicare (fee-for-service) beneficiaries'
    V = '2014-2024'
    spec = [('TOT_MDCR_PYMT_PC', 'nea_medicare_gv_payment_per_capita', 'Medicare actual payment per fee-for-service beneficiary (dollars)', 'usd', 'neutral', 1.0, 'dollars per beneficiary',
             'Average actual Medicare payment per Original Medicare (fee-for-service) beneficiary, all age groups, calendar year (not price- or risk-adjusted; Part A and B).'),
            ('TOT_MDCR_STDZD_PYMT_PC', 'nea_medicare_gv_standardized_payment_per_capita', 'Medicare price-standardized payment per fee-for-service beneficiary (dollars)', 'usd', 'neutral', 1.0, 'dollars per beneficiary',
             'Average price-standardized Medicare payment per Original Medicare beneficiary (removes geographic price differences and policy payments), calendar year.'),
            ('ACUTE_HOSP_READMSN_PCT', 'nea_medicare_gv_readmission_pct', 'Hospital readmissions among Medicare fee-for-service inpatient stays (%)', 'percent', 'lower_better', 100.0, 'percent of acute hospital discharges',
             'Percent of Original Medicare acute-hospital discharges followed by an unplanned readmission within 30 days.'),
            ('ER_VISITS_PER_1000_BENES', 'nea_medicare_gv_er_visits_per1000', 'Emergency department visits per 1,000 Medicare fee-for-service beneficiaries', 'rate', 'lower_better', 1.0, 'per 1,000 Original Medicare beneficiaries',
             'Emergency department visits (not leading to admission) per 1,000 Original Medicare beneficiaries, calendar year.'),
            ('IP_CVRD_STAYS_PER_1000_BENES', 'nea_medicare_gv_ip_stays_per1000', 'Inpatient hospital stays per 1,000 Medicare fee-for-service beneficiaries', 'rate', 'neutral', 1.0, 'per 1,000 Original Medicare beneficiaries',
             'Covered inpatient hospital stays per 1,000 Original Medicare beneficiaries, calendar year.'),
            ('BENE_AVG_AGE', 'nea_medicare_gv_average_age', 'Average age of Medicare beneficiaries (years)', 'years', 'neutral', 1.0, 'years', 'Average age of Original Medicare beneficiaries (all enrolled with Part A and/or B).')]
    for col, sid, lab, unit, direc, scale, per, defn in spec:
        c.reg(sid, lab, unit, direc, defn, src, V, 'medicare_utilization', per=per, kind=('rate' if unit == 'rate' else None), decimals=(0 if unit == 'usd' else 1))
    for r in allr:
        if r['BENE_AGE_LVL'] != 'All' or r['BENE_GEO_LVL'] not in ('State', 'County'):
            continue
        fips = r['BENE_GEO_CD']
        g_ = geo_of(fips)
        if g_ is None:
            continue
        lvl, gid, gname = g_
        for col, sid, lab, unit, direc, scale, per, defn in spec:
            v, mk = c.parse_num(r.get(col))
            rows.append(c.mkrow(sid, None if v is None else v * scale, r['YEAR'], level=lvl, gid=gid, gname=gname, source=src, suppressed=v is None,
                                reason=('cms_masked' if mk else 'source_not_published') if v is None else None, flag=None))
    return [x for x in rows if not (x['value'] is None and x['suppression_reason'] == 'source_not_published')], allr


def marketplace():
    rows = []
    d = c.http_json(f'{B}{EXCH}/data?size=5000&offset=0&filter[State]=NE')
    src = f'{SRC}, Health Insurance Exchanges Annual Effectuated Enrollment (05979174), HealthCare.gov platform'
    i1 = c.reg('nea_hi_marketplace_effectuated_enrollment', 'Marketplace plan enrollees with paid premiums (HealthCare.gov)', 'count', 'neutral',
               'People enrolled in a Marketplace (HealthCare.gov) qualified health plan who had paid their premium (effectuated enrollment), February snapshot of the plan year. Nebraska uses the federal HealthCare.gov platform.', src, '2016-2026', 'marketplace', per='people', kind='count')
    i2 = c.reg('nea_hi_marketplace_aptc_share_pct', 'Share of Marketplace enrollees receiving advance premium tax credits', 'percent', 'neutral',
               'Percent of effectuated Marketplace enrollees receiving an advance premium tax credit (APTC), plan year snapshot.', src, '2016-2026', 'marketplace', per='percent of Marketplace enrollees', kind='share')
    i3 = c.reg('nea_hi_marketplace_avg_premium_after_aptc', 'Average monthly Marketplace premium after tax credits (dollars)', 'usd', 'lower_better',
               'Average monthly premium paid by enrollees after the advance premium tax credit, among enrollees with a tax credit or all enrollees as published (plan year snapshot).', src, '2016-2026', 'marketplace', per='dollars per month', kind='amount')
    for r in d:
        yr = r['Year']
        e, em = c.parse_num(r['Effectuated_Enr'])
        a, am = c.parse_num(r['APTC_Enr'])
        p, pm = c.parse_num(r['Avg_Prm_Aft_APTC'])
        if e is not None:
            rows.append(c.mkrow(i1, e, yr, source=src))
            if a is not None:
                rows.append(c.mkrow(i2, a / e * 100, yr, source=src, num=a, den=e))
        if p is not None:
            rows.append(c.mkrow(i3, p, yr, source=src))
    return rows, d


def opioid():
    rows = []
    zs = set(c.ne_zctas())
    allr = fetch(OPI, 'Geo_Cd', '31', '&filter[Plan_Type]=All&filter[Geo_Lvl]=State') + fetch(OPI, 'Geo_Cd', '31', '&filter[Plan_Type]=All&filter[Geo_Lvl]=County')
    for pre in ('68', '69'):
        allr += [x for x in fetch(OPI, 'Geo_Cd', pre, '&filter[Plan_Type]=All&filter[Geo_Lvl]=ZIP') if x['Geo_Cd'] in zs]
    src = f'{SRC}, Medicaid Opioid Prescribing Rates - by Geography (c37ebe6d); Medicaid prescription drug claims'
    i1 = c.reg('nea_mcd_opioid_claims_rate_pct', 'Opioid share of Medicaid outpatient prescription claims (%)', 'percent', 'lower_better',
               'Opioid prescription claims as a percent of all Medicaid outpatient prescription claims for the geography and year (CMS; numerator and denominator are claims, not people). A prescribing-volume measure, not a measure of misuse.',
               src, '2013-2024', 'medicaid_prescribing', per='percent of Medicaid prescription claims', kind='share')
    i2 = c.reg('nea_mcd_opioid_long_acting_rate_pct', 'Long-acting opioid share of Medicaid opioid prescription claims (%)', 'percent', 'lower_better',
               'Long-acting opioid claims as a percent of all Medicaid opioid prescription claims (CMS).', src, '2013-2024', 'medicaid_prescribing', per='percent of Medicaid opioid claims', kind='share')
    i3 = c.reg('nea_mcd_total_rx_claims', 'Medicaid outpatient prescription claims', 'count', 'neutral',
               'Total Medicaid outpatient prescription drug claims in the geography and year (CMS); suppressed when too few claims.', src, '2013-2024', 'medicaid_prescribing', per='claims', kind='count',
               geo_note='State rows are published for 2013-2024; county rows for 2018-2020 only. CMS tabulates the state and county levels separately (beneficiary state and beneficiary county of residence), and the county rows do not reconcile with the state row: county sums are 93.8% (2018), 93.2% (2019) and 102.7% (2020) of the published state total, with no county masked. Do not add counties to reach the state figure.')
    for r in allr:
        lvl = {'State': 'state', 'County': 'county', 'ZIP': 'zcta'}[r['Geo_Lvl']]
        gid = r['Geo_Cd']
        gname = 'Nebraska' if lvl == 'state' else (c.county_name(gid) if lvl == 'county' else f'ZCTA5 {gid}')
        yr = r['Year']
        tc, tcm = c.parse_num(r['Tot_Clms'])
        oc, ocm = c.parse_num(r['Tot_Opioid_Clms'])
        rate, rm = c.parse_num(r['Opioid_Prscrbng_Rate'])
        la, lam = c.parse_num(r['LA_Opioid_Prscrbng_Rate'])
        miss = (lambda mk: 'cms_masked' if mk else 'source_not_published')
        rows.append(c.mkrow(i3, tc, yr, level=lvl, gid=gid, gname=gname, source=src, suppressed=tc is None, reason=miss(tcm) if tc is None else None))
        rows.append(c.mkrow(i1, rate, yr, level=lvl, gid=gid, gname=gname, source=src, num=oc, den=tc, suppressed=rate is None, reason=miss(rm) if rate is None else None))
        rows.append(c.mkrow(i2, la, yr, level=lvl, gid=gid, gname=gname, source=src, suppressed=la is None, reason=miss(lam) if la is None else None))
    return [x for x in rows if not (x['value'] is None and x['suppression_reason'] == 'source_not_published')], allr


def write(name, rows):
    seen, keep = set(), []
    for r in rows:
        k = (r['indicator_id'], r['geography_id'], r['year'], r['race_group'])
        if k in seen:
            continue
        seen.add(k)
        keep.append(r)
    c.atomic_write_text(os.path.join(c.OUT, name), json.dumps(keep, separators=(',', ':'), ensure_ascii=False))
    print('wrote', name, len(keep), 'suppressed', sum(1 for r in keep if r['suppressed']))
    return keep


def main():
    raw = {}
    rows, raw['medicare_monthly'] = medicare_monthly()
    write('geo_indicators_health_insurance_cms_medicare_enrollment_state_county_2013_2025.json', rows)
    rows, raw['geovar'] = geovar()
    write('geo_indicators_health_insurance_cms_medicare_geovar_state_county_2014_2024.json', rows)
    rows, raw['marketplace'] = marketplace()
    write('geo_indicators_health_insurance_cms_marketplace_state_2016_2026.json', rows)
    rows, raw['opioid'] = opioid()
    st = [r for r in rows if r['geography_level'] != 'zcta']
    write('geo_indicators_health_insurance_cms_medicaid_opioid_state_county_2013_2024.json', st)
    write('geo_indicators_health_insurance_cms_medicaid_opioid_zcta_2013_2024.json', [r for r in rows if r['geography_level'] == 'zcta'])
    c.dump_json(os.path.join(c.STAGE, 'cms_medicare_meta.json'), c.META, indent=1)
    c.dump_json(os.path.join(c.STAGE, 'cms_medicare_raw_ne.json'), raw)


if __name__ == '__main__':
    main()
