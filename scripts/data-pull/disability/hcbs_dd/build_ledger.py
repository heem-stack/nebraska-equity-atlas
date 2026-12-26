"""Coverage ledger partial for the hcbs_dd part: one row per measure x geography level x race group x year range.

    python scripts/data-pull/disability/hcbs_dd/build_ledger.py     # writes scripts/data-pull/.cache/disability/ledger/hcbs_dd.csv via dd_common.append_ledger

Staged measures are summarised from the staged files (status loaded / partially loaded / suppressed); every measure that was tested and could not be
loaded is listed with the reason and the evidence (URL, HTTP status, terms quote). Probe statuses come from fetch_probe_log.json (fetch_sources.py).
"""
import json, os, sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common as C  # noqa: E402

dd = C.dd
TOPIC = 'disability_dd / HCBS and developmental disability services'


def probe_status():
    p = os.path.join(C.VERIFY_DIR, 'fetch_probe_log.json')
    return {k: v.get('status') for k, v in json.load(open(p))['probes'].items()} if os.path.exists(p) else {}


def staged_rows():
    out = []
    meta = json.load(open(os.path.join(C.MANIFEST_DIR, 'disability_hcbs_dd_indicator_metadata.json'), encoding='utf-8'))
    for f in sorted(os.listdir(C.OUT)):
        if f.startswith('geo_indicators_disability_hcbs_dd_'):
            for r in json.load(open(os.path.join(C.OUT, f), encoding='utf-8')):
                out.append((f, r))
    g = defaultdict(list)
    for f, r in out:
        g[(r['indicator_id'], r['geography_level'], r['race_group'])].append(r)
    rows = []
    for (iid, lvl, race), rs in sorted(g.items()):
        years = sorted(int(r['year']) for r in rs)
        n_val = sum(1 for r in rs if not r['suppressed'])
        n_sup = len(rs) - n_val
        status = 'loaded' if n_sup == 0 else ('suppressed' if n_val == 0 else 'partially loaded')
        reasons = sorted({(r.get('suppression_reason') or '')[:110] for r in rs if r['suppressed']})
        note = ''
        if n_sup:
            note = f'{n_val} values, {n_sup} suppressed: ' + ' | '.join(reasons)
        allyrs = list(range(years[0], years[-1] + 1))
        gaps = [y for y in allyrs if y not in set(years)]
        cov = f'first {years[0]}, last {years[-1]}, missing within range: {gaps if gaps else "none"}. '
        stype = meta[iid].get('source_type', '')
        rows.append(dict(topic=TOPIC, measure=f"{iid} - {meta[iid]['label']}", geography_level=lvl, race_group=race, year_range=f'{years[0]}-{years[-1]}' if years[0] != years[-1] else str(years[0]),
                         status=status, n_cells=n_val, source=meta[iid]['source'], note=cov + (f'source_type={stype}. ' if stype else '') + note))
    return rows


def not_loaded():
    ps = probe_status()
    def st(k):
        return f'HTTP {ps.get(k)}' if k in ps else 'not probed'
    R = []
    def add(measure, level, race, yr, status, source, note):
        R.append(dict(topic=TOPIC, measure=measure, geography_level=level, race_group=race, year_range=yr, status=status, n_cells=0, source=source, note=note))
    add('KFF State Health Facts: Medicaid HCBS waiver waiting lists and participants', 'state', 'all', '2016-2026', 'restricted',
        'https://www.kff.org/about-us/terms-of-use/ ; https://www.kff.org/medicaid/state-indicator/number-of-people-waiting-for-hcbs-by-target-population-and-whether-states-screen-for-eligibility/',
        f'Not loaded. KFF terms ({st("kff_terms")}): content is "licensed under a Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International" licence; "Use any robot, spider, scraper, or other automated means to access the KFF Services" is prohibited without written permission; some State Health Facts data are copyrighted. No KFF figure is used anywhere in the staged data. Need: KFF written permission or the state agency figures (already staged from DHHS).')
    add('NCI-IDD (National Core Indicators, IDD) Nebraska in-person survey indicators', 'state', 'all', '2018-2023', 'restricted',
        'https://idd.nationalcoreindicators.org/how-to-engage/for-researchers/',
        f'Not loaded. HTTP 200 home/researchers pages, but the site publishes no open Nebraska data file or API; the researchers page says researchers "must review documented policies and procedures and complete a request and use agreement" and only approved organisations may use NCI-IDD data; "Chart Generator" menu link resolves to a site-notice page. Stopped at the data-use-agreement requirement. Nebraska DDD annual reports quote a few NCI-IDD percentages in infographics; not staged (survey-year labelling ambiguous).')
    add('RISP (Univ. of Minnesota) Nebraska state profile: IDD agency caseload, LTSS recipients, waiver waiting list FY2018-FY2023', 'state', 'all', '2018-2023', 'restricted',
        'https://publications.ici.umn.edu/risp/2018/state-profiles/nebraska ; https://risp.umn.edu/products/state-profiles',
        f'Not loaded. Page is viewable (HTTP {ps.get("risp_nebraska_profile")}) but states "(c) 2026 Regents of the University of Minnesota. All rights reserved." with only a citation request ("Please cite as Residential Information Systems Project (2024)"); no reuse licence, no downloadable table. Held for permission. Cross-check only: RISP FY2022 waiver waiting list 2,649 equals the DDD registry count for July 2022. Race values are chart-only (collected since FY2022). No county detail.')
    add('State of the States in Intellectual and Developmental Disabilities (Braddock et al.)', 'state', 'all', 'n/a', 'restricted', 'https://stateofthestates.org/',
        f'Not loaded. {st("state_of_the_states")} to the automated client (403 Forbidden): access wall not bypassed. No open download located.')
    add('Cornell StatsRRTC / disabilitystatistics.org Annual Disability Statistics (Nebraska)', 'state', 'all', '2008-2023', 'restricted', 'https://www.disabilitystatistics.org/',
        f'Not loaded. {st("disabilitystatistics_home")}; site content is built from ACS (custom 1-year PUMS runs and Census 5-year tables), offers HTML/PDF reports and sortable chart tables but no CSV, bulk download or API; footer "Copyright (c) Cornell University 2026. All rights reserved"; no reuse licence. The underlying ACS disability tables are pulled from the Census API by the ACS disability part of this topic.')
    add('RSA-911 case-service microdata: VR participants, employment outcomes by race/ethnicity and disability type', 'state', 'all', '2016-2025', 'restricted',
        'https://rsa.ed.gov/data/view-data',
        f'Not loaded. RSA View Data ({st("rsa_view_data")}) lists grantee reports (RSA-2, RSA-17 ...) as view pages without file downloads; RSA-911 data "requests" go to RSAData@ed.gov under a data use agreement. Only the public ETA-9169 statewide performance report PDFs were used (served and exited counts by race).')
    add('RSA ETA-9169 Title IV: employment rate (Q2/Q4), median earnings, credential rate by race', 'state', 'all', 'PY2021-PY2024', 'not yet pulled',
        'https://rsa.ed.gov/sites/default/files/publications/annual-reports/2024/ETA-9169-AnnualReport-PY2024-NE.pdf',
        'Not staged. Published in the same PDFs, but the PY2021-PY2023 forms print different column sets and cohort periods (some denominators merged away: PY2023 race rows show only some columns), so only PY2024 is cleanly tabular; a single-year series would not be comparable. Counts served and exited were staged instead. Next step: ask RSA which cohort periods apply or parse the PY2024 table (e.g. Black participants Q2 employment 51/89 = 57.3%).')
    add('Nebraska Commission for the Blind and Visually Impaired (NCBVI) VR counts', 'state', 'all', '2020-2025', 'not yet pulled',
        'https://ncbvi.nebraska.gov/sites/default/files/doc/2024%20Annual%20Report%20-%20NCBVI.pdf ; https://nebraskalegislature.gov/FloorDocs/109/PDF/Agencies/Blind_and_Visually_Impaired__Commission_for_the/141_20251216-161012.pdf',
        f'PDF annual reports exist (search result); NCBVI home page probe returned {st("ncbvi_home")}. Not opened or parsed in this pass; the RSA statewide Title IV table staged here does not say whether it combines Nebraska VR and NCBVI.')
    add('Nebraska VR (Department of Education) individuals served and employed, State Rehabilitation Council fact sheet', 'state', 'all', '2023-2024', 'not yet pulled',
        'https://nylc.nebraska.gov/src/pdf/SRC_Fact_Sheet.pdf', 'SRC fact sheet shows 2,279 received services and 1,617 successfully employed (search snippet); no race breakdown; not staged (not opened for page-level verification).')
    add('ACL Administration on Developmental Disabilities: State DD Council performance measures', 'state', 'all', 'FY2020-FY2025', 'not publicly published',
        'https://acl.gov/sites/default/files/programs/DD%20Councils/fy2024-dd-council-individuals-family-advocacy-acl.xlsx',
        f'Downloaded the FY2024 individuals-and-family-advocacy workbook ({st("acl_ddc_ifa_fy2024")}): a single 14-row sheet of NATIONAL totals (for example 112,682 stakeholders), no state rows, so no Nebraska figure exists. The other fiscal-year workbooks listed on the ACL page were not opened.')
    add('Nebraska DHHS "DD Wait List" web page', 'state', 'all', '2024', 'restricted', 'https://dhhs.ne.gov/Pages/DD-Wait-List.aspx',
        f'{st("ne_ddd_waitlist_page")} Unauthorized to the automated client: wall not bypassed. The same counts come from the published PDFs (biennial letters, FY2023-FY2025 annual reports, 2024 waiting-list presentation).')
    add('Nebraska DD waiting list by age, sex, services received (April 1, 2024 snapshot)', 'state', 'all', '2024', 'not yet pulled', 'https://dhhs.ne.gov/DD%20Documents/DD%20Waiting%20List%20Presentation.pdf',
        'Slide 3 of the presentation has the total (2,712) plus age bands, sex and services-received chart labels; the chart labels were read from the PDF text layer only and not eye-verified against the rendered slide (label-to-bar order is ambiguous in the text), so only the total is used (as a dated waiting-list observation).')
    add('Nebraska DD waiting list and HCBS waiver participants by race and ethnicity, by waiver', 'state', 'all', 'all', 'not publicly published',
        'https://dhhs.ne.gov/Reports/ (DDD reports)', 'DDD publishes race only as whole-percent shares of all people served (staged). No race breakdown exists for the waiting list or for individual waivers in any report found (FY2023-FY2025 annual reports, biennial letters, 2024 presentation).')
    add('Nebraska DD / HCBS waiver participants and waiting list by county, city or ZIP', 'county', 'all', 'all', 'not publicly published', 'https://dhhs.ne.gov/Reports/',
        'No county, planning-region or ZIP table found in DDD reports; the CMS tables are state-level only; the opendata.nebraska.gov portal (HTTP 200) is not a Socrata catalog (api/catalog/v1 returns 404) and no DDD dataset surfaced in searches. Statewide only.')
    add('CMS-372 waiver-level participants and expenditures (Nebraska 1915(c) waivers, per waiver)', 'state', 'all', 'n/a', 'not publicly published',
        'https://www.medicaid.gov/medicaid/long-term-services-supports/reports-evaluations',
        'The CMS-372(S) annual reports sit in the Waiver Management System / waiver PDFs, not in an open dataset; data.medicaid.gov catalogue (568 datasets) has only "Section 1915(c) waiver program participants" (all-state enrollee counts, no per-waiver rows). Waiver-level counts come from the DDD reports instead.')
    add('Medicaid Financial Management Data (CMS-64) HCBS waiver, ICF/IID, personal care, nursing facility lines', 'state', 'all', '2016', 'not yet pulled',
        'https://download.medicaid.gov/data/medicaid-financial-management-data.7kua-37xz.csv',
        'The open dataset (15,511 rows, modified 2024-12) holds only year 2016 for Nebraska (277 rows incl. "Home & Community-Based Services - Reg. Pay. (Waiv)", "Intermediate Care Facility - Individuals with Intellectual Disabilities"). A single stale year; HCBS spending trend is covered by the TAF LTSS tables 2019-2023. Overlaps topic-medicaid (owns CMS-64).')
    add('Managed LTSS (MLTSS) enrollees, Nebraska', 'state', 'all', '2016-2024', 'not publicly published',
        'https://data.medicaid.gov/api/1/datastore/query/5394bcab-c748-5e4b-af07-b5bf77ed3aa3/0',
        'Nebraska row is 0 for 2016-2018, 2023 and 2024 and "--" (state does not operate the program type) for other years: nothing to chart. Dataset shared with topic-medicaid; not staged here.')
    add('Medicaid Scorecard HCBS measure EX.4 (LTSS expenditures on HCBS)', 'state', 'all', '2021-2023', 'not yet pulled',
        'https://www.medicaid.gov/state-overviews/scorecard/measure/Medicaid-Long-Term-Services-and-Supports-Expenditures-on-Home-and-Community-Based-Services',
        'Same source data as dd.hcbs.hcbs_share_spending (TAF LTSS annual expenditures); the scorecard datasets are owned by topic-medicaid. Not duplicated here.')
    add('State plan options 1915(i), 1915(j), 1915(k) users and spending, personal care users', 'state', 'all', '2019-2023', 'not publicly published',
        'A1/A2 "All-HCBS" sheets of the TAF LTSS workbooks',
        'Nebraska shows 0 users and $0 for 1915(i), 1915(j) and 1915(k) in every year (2023 A1: 0/0/0) and $0 / 0 users for state-plan personal care, which the data notes say is a TAF claim-classification gap (state estimates about $10 million a year), not zero use. Not staged; a zero would read as a finding.')
    add('Home health, rehabilitative services, PACE users and spending (Nebraska)', 'state', 'all', '2019-2023', 'not yet pulled',
        'A1/A2 "All-HCBS" sheets of the TAF LTSS workbooks',
        'Available in the cached workbooks (2023: home health spending $10,794,988, rehabilitative $10,510,923, PACE $11,478,281) but not staged in this pass; no race detail in these tables.')
    add('Early Development Network (IDEA Part C) children served and IFSP counts, by race', 'state', 'all', '2015-2024', 'restricted',
        'https://www2.ed.gov/programs/osepidea/618-data/state-level-data-files/index.html ; https://edn.ne.gov/cms/regional-public-reporting-tables',
        f'IDEA 618 state data files page returned {st("idea_618_state_files")} to the automated client (not bypassed). EDN public reporting page {st("edn_public_reporting")} lists SPP/APR PDFs (percent indicators) rather than child counts; not parsed. IDEA Part B/C counts by race are expected from the education/IDEA part of this topic.')
    add('Nebraska Council on Developmental Disabilities / Planning Council program data', 'state', 'all', 'n/a', 'not publicly published', 'https://acl.gov/programs/aging-and-disability-networks/state-councils-developmental-disabilities',
        'No Nebraska-specific numeric table found; the ACL workbooks are national only. Council reports are narrative.')
    add('NASDDDS state DD agency data', 'state', 'all', 'n/a', 'not yet pulled', 'https://www.nasddds.org/',
        f'Home page {st("nasddds_home")}; NASDDDS publications (for example the National Core Indicators and state profile products) were not found as open data tables. Not staged.')
    add('Medicaid LTSS users by race for HCBS subpopulations other than DD (older adults, mental health) and by age, sex, dual status, language', 'state', 'all', '2019-2023', 'not yet pulled',
        'C1/C2 workbooks C.n.* sheets', 'In the cached workbooks but outside the disability/DD slice or without a race dimension; not staged in this pass.')
    add('Newest releases checked 2026-12-24: CMS Medicaid LTSS tables CY2024; data.medicaid.gov 1915(c) enrollees 2023+; Major Eligibility Group 2023+; DHHS DDD FY2026 annual report; RSA PY2025', 'state', 'all', '2023-2026', 'not publicly published',
        'https://www.medicaid.gov/medicaid/long-term-services-supports/reports-evaluations ; https://data.medicaid.gov/api/1/metastore/schemas/dataset/items',
        'Newest LTSS data tables on the reports page are "Data Tables, 2023" (no 2024 release listed); the 1915(c) participants dataset (modified 2025-01-17) still has 450 rows for CY2020-2022; the eligibility-group dataset (modified 2025-10-20) ends at 2022 (588 monthly Nebraska rows = Jan 2016-Dec 2022); DDD FY2026 report URLs (three patterns) return HTTP 404; RSA PY2025 (Jul 2025-Jun 2026) exists and is staged.')
    add('Nebraska DD waiting list before July 2020 (annual counts 2010-2019)', 'state', 'all', '2010-2019', 'not publicly published',
        'https://dhhs.ne.gov/DD%20Documents/DD%20Waiting%20List%20Presentation.pdf ; https://dhhs.ne.gov/DD%20Council%20Resources/Family%20Supports%20Project%20Report%205-14.pdf',
        'No openly downloadable DHHS, Legislature or DD Council table with annual counts was found (web search plus the HCBS Waiver Transformation Blueprint Table 1, which starts July 2020). Isolated points exist but use other definitions: 3,465 on the Registry of Unmet Needs on 11/14/2008 (presentation p2) and 1,775 people "past their date of need" in 2013 (DD Council family-supports report, p17-18). Not staged. Statutory letters to the Legislature (Aug 2023 2,545; Aug 2024 2,848) seen only as search snippets, different basis, not staged.')
    add('Beatrice State Developmental Center census series before FY2023', 'state', 'all', '2010-2022', 'not publicly published',
        'https://dhhs.ne.gov/Pages/Beatrice-State-Developmental-Center.aspx ; https://publications.ici.umn.edu/risp/state-profiles/nebraska',
        'DDD annual reports print the end-of-year census only from FY2023 (77, 81, 73). RISP lists people in large state IDD facilities for FY2018-FY2023 (restricted, all rights reserved, not used). DOJ Olmstead / Legislature documents were not opened; no openly downloadable census table for FY2010-FY2022 found.')
    add('DDD people served by waiver, expenditures and cost per person before FY2023 (FY2010-FY2022)', 'state', 'all', '2010-2022', 'not publicly published',
        'https://dhhs.ne.gov/Reports/', 'Annual reports before FY2023 were not found at dhhs.ne.gov/Reports (only the FY2021-22 biennial letter, which has the registry count). CMS-372 summaries (staged) cover waiver participants and average spending per participant for report years 2010-2019 and the CMS-64 reports cover spending FY2010-FY2020.')
    add('CMS-372: Nebraska per-waiver participants and expenditures, report years 2010-2014 (waiver rows)', 'state', 'all', '2010-2014', 'not yet pulled',
        'https://Medicaid.gov/sites/default/files/2019-12/cms-372-report-2011.pdf (and 2010-2014 siblings)',
        'Per-waiver rows exist in the PDFs (for example 2010 waiver 0187 5,746 participants) but the PDF layout interleaves waiver identifiers across years (waiver numbers changed 0394/0396/4154); only the state-total and target-group tables were staged. 2016-2019 per-waiver rows are in the Excel appendices (cached), also not staged.')
    add('CMS-372 DD participants and average spending, report year 2014', 'state', 'all', '2014', 'suppressed',
        'https://Medicaid.gov/sites/default/files/2019-12/cms-372-report-2014.pdf p62 and footnote 7 (printed on p61 of the file index)',
        'CMS footnote 7: "One or more CMS 372s for 2014 were not submitted for this state. Data from the CMS 372 for 2013 are included in this table." The row repeats 2013 exactly (0.0 percent change in every column), so it is withheld.')
    add('RSA vocational rehabilitation participants by race, PY2010-PY2016', 'state', 'all', '2010-2016', 'not publicly published',
        'https://rsa.ed.gov/sites/default/files/publications/annual-reports/2016/ETA-9169-AnnualReport-PY2016-NE.pdf',
        'ETA-9169 statewide reports exist from PY2017 (HTTP 200 for 2017-2020 and 2025); PY2016 URL patterns return HTTP 404; WIOA reporting began in PY2016. Pre-WIOA RSA-911 data are under data use agreement; data.gov lists VR agency data tables only for FY1998-FY2005 (search result, not state race tables).')
    return R


def main():
    rows = staged_rows() + not_loaded()
    p = dd.append_ledger('hcbs_dd', rows)
    print('ledger partial:', p, len(rows), 'rows')
    from collections import Counter
    print(Counter(r['status'] for r in rows))


if __name__ == '__main__':
    main()
