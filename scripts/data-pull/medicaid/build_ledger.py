"""Coverage ledger for topic-medicaid: one row per measure x geography level x race group (years range) from the staged files, plus the documented-unavailable rows.
Outputs (fix-reports): coverage-ledger-medicaid.csv, coverage-ledger-medicaid-gaps.csv (headline series: every county / place / ZCTA / tract with no valued year; Medicare race counts by county).
Also prints the shard cost (rows per level and an estimate of gzip KB at the measured bytes per row of the existing shards)."""
import collections
import csv
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

FR = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
BYTES_PER_ROW = {'state': 7.1, 'county': 7.5, 'place': 8.4, 'zcta': 9.0, 'tract': 9.0}
HEAD = ['nea_hi_acs_medicaid_u19_pct', 'nea_hi_acs_medicaid_a19_64_pct', 'nea_hi_acs_uninsured_pov_lt138_a19_64_pct', 'nea_hi_acs_medicare_a65_pct', 'nea_hi_acs_employer_all_pct']


def main():
    meta = json.load(open(os.path.join(c.MANIFEST_DIR, 'health_insurance_medicaid_indicator_metadata.json'), encoding='utf-8'))
    agg = {}
    reasons = collections.defaultdict(collections.Counter)
    yv = collections.defaultdict(set)
    ys = collections.defaultdict(set)
    srcs = collections.defaultdict(set)
    valued_geo = collections.defaultdict(set)
    ldr = collections.Counter()
    for f in sorted(glob.glob(os.path.join(c.OUT, 'geo_indicators_health_insurance_*.json'))):
        if 'fold' in f:
            continue
        for r in json.load(open(f, encoding='utf-8')):
            k = (r['indicator_id'], r['geography_level'], r['race_group'])
            a = agg.setdefault(k, {'y0': 9999, 'y1': 0, 'v': 0, 's': 0})
            a['y0'] = min(a['y0'], r['year'])
            a['y1'] = max(a['y1'], r['year'])
            (ys if r['suppressed'] else yv)[k].add(r['year'])
            if r['suppressed']:
                a['s'] += 1
                reasons[k][r.get('suppression_reason') or 'unspecified'] += 1
            else:
                a['v'] += 1
                ldr[r['geography_level']] += 1
                if r['indicator_id'] in HEAD or r['indicator_id'] == 'nea_medicare_beneficiaries_race_count':
                    valued_geo[(r['indicator_id'], r['geography_level'], r['race_group'])].add(r['geography_id'])
            if len(srcs[k]) < 2:
                srcs[k].add(r['source'][:40])
    rows = []
    for (i, lvl, race), a in sorted(agg.items()):
        m = meta.get(i) or {}
        status = 'loaded' if a['s'] == 0 else ('suppressed' if a['v'] == 0 else 'partially loaded')
        note = '; '.join(f'{k}: {v}' for k, v in reasons[(i, lvl, race)].most_common(4))
        have = yv[(i, lvl, race)]
        first, last = (min(have), max(have)) if have else ('', '')
        miss = [y for y in range(first, last + 1) if y not in have] if have else []
        mr = []
        for y in miss:
            if y == 2020 and (i.startswith('nea_hi_acs1_')):
                mr.append(f'{y}: ACS 1-year standard 2020 file not released')
            elif y in ys[(i, lvl, race)]:
                mr.append(f'{y}: suppressed')
            elif i.startswith('nea_mcd_cs_') or i.startswith('nea_mcd_cqh_') or i.startswith('nea_mcd_sc_'):
                mr.append(f'{y}: state did not report / not published')
            else:
                mr.append(f'{y}: not published by the source for this geography')
        rows.append([m.get('label', i), i, lvl, race, f"{a['y0']}-{a['y1']}", status, a['v'], a['s'], (m.get('source') or '')[:120], note, first, last, ' '.join(str(y) for y in miss), '; '.join(mr)[:300]])
    un = [
        ('Medicaid and CHIP enrollment by county', '', 'county', 'all', '', 'not publicly published', 0, 0, 'CMS data.medicaid.gov; Nebraska DHHS', 'CMS publishes state totals only; Nebraska DHHS withdrew county child enrollment in 2019 (Kids COUNT note); the CMS Medicaid managed care by county data set (data.cms.gov 4e00993e) holds only Arizona and Michigan; Medicare enrollment by county IS loaded'),
        ('Medicaid and CHIP enrollment by race and ethnicity, Nebraska', '', 'state', 'by race', '', 'not publicly published', 0, 0, 'CMS data.medicaid.gov TAF tabulations', 'CMS race-stratified TAF tabulations (1915(c) waiver, well-child, MH/SUD, SMM, preterm) carry race only for the national row; Nebraska rows are totals. Race-level Medicaid enrollment counts need T-MSIS research files (restricted, data-use agreement): NOT used. ACS PUMS Medicaid coverage share by race at state level is already on the site (health_pums, 2015-2024)'),
        ('Race and ethnicity data-quality flags (T-MSIS DQ Atlas)', 'nea_mcd_dq_race_missing_pct', 'state', 'all', '2024', 'partially loaded', 1, 0, 'Medicaid and CHIP Scorecard DS.3', 'DQ Atlas pages return HTTP 403 to automated clients; the Scorecard publishes the race and ethnicity assessment for 2024 only (Nebraska: low concern, 5.3% missing)'),
        ('Medicaid income eligibility thresholds after April 2018', '', 'state', 'all', '2019-2026', 'not publicly published', 0, 0, 'CMS data.medicaid.gov Medicaid and CHIP Eligibility Levels', 'the only machine-readable table is as of 2018-04-01 (staged); later thresholds exist only in PDFs and in KFF tables (no open licence). Expansion in effect from 2020-10-01 is evidenced by the CMS performance-indicator flag state_expanded_medicaid (first Y = 2020-10)'),
        ('Medicaid-to-Medicare fee index and provider participation rates', '', 'state', 'all', '', 'restricted', 0, 0, 'KFF / Urban Institute; MACPAC', 'KFF publishes the fee index (2019, 2024) without an open data licence or API; MACPAC publishes only a 2022 inpatient hospital payment index as a PDF; Medicaid physician participation rates are not published by CMS or Nebraska DHHS'),
        ('Medicaid spending per enrollee', '', 'state', 'all', '2023-2024', 'partially loaded', 12, 0, 'Scorecard EX.5; CMS-64', 'Per-capita expenditure by eligibility group staged for 2023-2024 (Scorecard EX.5); CMS-64 state totals staged by calendar year; KFF per-enrollee tables not used (no open licence)'),
        ('Medicaid drug utilization at drug level', '', 'state', 'all', '1992-2025', 'not yet pulled', 0, 0, 'data.medicaid.gov SDUD', 'annual state totals loaded; drug (NDC) level detail is about 60,000 records per year and exceeds the state shard budget; available on request through the same script'),
        ('Race-stratified Medicaid and CHIP Core Set quality measures, Nebraska', '', 'state', 'by race', '', 'not publicly published', 0, 0, 'Medicaid and CHIP Core Set', 'state values are not race-stratified in the published Core Set and Scorecard files; stratified reporting for 2025 is a national summary'),
        ('Monthly enrollment series', '', 'state', 'all', '2017-2026', 'partially loaded', 0, 0, 'CMS performance indicators', 'the site stores one value per year: December (year-end) values staged; the full Nebraska monthly series (112 months) is in fix-reports/medicaid-monthly-nebraska.csv'),
        ('Application processing times, call center and monthly demographic enrollment (Scorecard EE.4, EE.7, EE.8, FS.8)', '', 'state', 'all', '2018-2025', 'not yet pulled', 0, 0, 'Medicaid and CHIP Scorecard', 'monthly granularity does not fit the annual row model; enrollment totals are covered by the performance indicator series'),
        ('Marketplace (HealthCare.gov) enrollment by county', '', 'county', 'all', '', 'not yet pulled', 0, 0, 'CMS Marketplace open enrollment PUF', 'state-level effectuated enrollment loaded; the county public use file is a separate download and was not pulled in this session'),
        ('Medicaid HCBS waiting lists and disability-specific waiver counts', '', 'state', 'all', '', 'not publicly published', 0, 0, 'owned by topic-disability-dd', '1915(c) participant counts and shares are loaded here; waiting-list data are not published by CMS'),
        ('ACS Medicaid coverage by race (C27007 iterations)', '', 'state/county/place/zcta/tract', 'by race', '', 'not publicly published', 0, 0, 'Census ACS', 'the Census publishes no race iteration of C27007 or any table other than C27001 (groups/<table>A..I returns 404); state-level race rows from PUMS already exist on the site'),
        ('ACS health coverage C27001 iterations, vintages 2010-2011', '', 'all', 'by race', '2010-2011', 'not publicly published', 0, 0, 'Census ACS', 'table not published for these vintages; 2012-2014 loaded for all ages only because the age cut is 18 (not comparable with the under-19 and 19-64 series)'),
        ('ACS 5-year health insurance tables, vintages 2010-2011', '', 'all', 'all', '2010-2011', 'not publicly published', 0, 0, 'Census API acs/acs5', 'the 5-year API vintages 2010 and 2011 carry no health-insurance table (unknown variable B27001_001E); ACS 1-year 2010-2011 is staged for Nebraska, Douglas, Lancaster, Sarpy, Omaha, Lincoln'),
        ('ACS 5-year 2025 vintage (2021-2025)', '', 'all', 'all', '2025', 'not publicly published', 0, 0, 'Census API', 'not released yet (API returns 404); latest 5-year is 2024; ACS 1-year 2025 (released September 2026) is staged'),
        ('SAHIE 2025', '', 'state/county', 'all', '2025', 'not publicly published', 0, 0, 'Census SAHIE API', 'not released yet; latest SAHIE year is 2024; SAHIE starts in 2006'),
        ('CMS Medicaid/CHIP performance indicators, Oct 2013 to May 2017', '', 'state', 'all', '2013-2017', 'not publicly published', 0, 0, 'data.medicaid.gov 6165f45b, 50a46484, eba2c172', 'Nebraska has no performance-indicator report between September 2013 and June 2017 in any CMS file; CMS-64 enrollment (staged) covers 2014-2016'),
        ('Medicaid managed care enrollment before 2016', '', 'state', 'all', '2010-2015', 'not publicly published', 0, 0, 'CMS Medicaid Managed Care Enrollment Reports 2010-2015', 'published as PDF reports only (Mathematica; the 2015 edition was reissued after errors); no machine-readable file: not transcribed'),
        ('Medicare enrollment before 2013 and geographic variation before 2014', '', 'state/county', 'all', '2010-2013', 'not publicly published', 0, 0, 'data.cms.gov', 'the Medicare Monthly Enrollment and Geographic Variation data sets start in 2013 and 2014; program statistics for earlier years are raw downloads without API'),
        ('Marketplace enrollment 2014-2015', '', 'state', 'all', '2014-2015', 'not publicly published', 0, 0, 'data.cms.gov exchange effectuated enrollment', 'the open data set starts with plan year 2016'),
        ('Core Set quality measures before FFY 2014', '', 'state', 'all', '2010-2013', 'not publicly published', 0, 0, 'data.medicaid.gov', 'the first Core Set state performance file is federal fiscal year 2014 (Nebraska reported two measures)'),
        ('T-MSIS research identifiable and limited data sets', '', 'state/county', 'by race', '', 'restricted', 0, 0, 'CMS ResDAC', 'restricted-access (data-use agreement); not used'),
    ]
    for u in un:
        rows.append(list(u) + ['', '', '', ''])
    with open(os.path.join(FR, 'coverage-ledger-medicaid.csv'), 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['measure', 'indicator_id', 'geography_level', 'race_group', 'years', 'status', 'n_cells_valued', 'n_cells_suppressed', 'source', 'note', 'first_year', 'last_year', 'missing_years', 'missing_reason'])
        w.writerows(rows)
    # gaps: geographies of the site with no valued year for headline series
    cw = json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    sites = collections.defaultdict(dict)
    for x in cw:
        if x['geography_type'] in ('county', 'zcta', 'tract'):
            sites[x['geography_type']][x['geography_id']] = x['name']
    pm = c.place_map()
    sites['place'] = {v['city_id']: v['name'] for v in pm.values()}
    gaps = []
    for (i, lvl, race), have in sorted(valued_geo.items()):
        if i == 'nea_medicare_beneficiaries_race_count':
            if lvl != 'county':
                continue
        for gid, nm in sorted(sites.get(lvl, {}).items()):
            if gid not in have:
                gaps.append([i, lvl, race, gid, nm, 'no valued year (suppressed by the source or the 100-person universe rule, or not published)'])
    with open(os.path.join(FR, 'coverage-ledger-medicaid-gaps.csv'), 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['indicator_id', 'geography_level', 'race_group', 'geography_id', 'geography_name', 'reason'])
        w.writerows(gaps)
    print('ledger rows', len(rows), 'gap rows', len(gaps))
    tot = sum(ldr.values())
    print('valued rows by level', dict(ldr), 'total valued', tot)
    print('est gz KB state', round(ldr['state'] * BYTES_PER_ROW['state'] / 1024, 1))
    print('est gz KB total county (all shards)', round(ldr['county'] * BYTES_PER_ROW['county'] / 1024, 1))


if __name__ == '__main__':
    main()
