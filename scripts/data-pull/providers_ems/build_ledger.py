"""Coverage ledger: fix-reports/coverage-ledger-providers-ems.csv (one row per measure family x geography level x race group x year range) and the
gap ledger (everything wanted by the brief that is not loaded, with the reason). Reads the staged public/data files; writes only the CSVs."""
import csv, glob, json, os, sys, collections
sys.path.insert(0, os.path.dirname(__file__))
import common as c

FIX = r'C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports'
META = json.load(open(os.path.join(c.MANIFEST_DIR, 'providers_ems_indicator_metadata.json'), encoding='utf-8'))

FAMILY = [  # (prefix of indicator_id, family label, source)
    ('nea_prov_npi_', 'NPI-registered providers and provider organisations by taxonomy group (count and per 100,000 residents)', 'CMS NPPES monthly file, December 2026'),
    ('nea_prov_fac_', 'Facilities: hospitals (critical access, beds), clinics, nursing homes, home health, hospice, dialysis, treatment facilities, ambulance suppliers, trauma hospitals', 'CMS data.cms.gov; HRSA; SAMHSA; Nebraska DHHS'),
    ('nea_prov_ems_dhhs_', 'Nebraska licensed EMS providers and services (state totals)', 'Nebraska DHHS EMS Licensing web page (2026-08-14)'),
    ('nea_prov_hpsa_', 'HRSA Health Professional Shortage Areas (primary care, dental, mental health) and derived residents-in-designated-county shares by race', 'HRSA Data Warehouse'),
    ('nea_prov_mua_', 'HRSA Medically Underserved Areas/Populations', 'HRSA Data Warehouse'),
    ('nea_prov_cbp_', 'Health-care establishments and employment (County Business Patterns)', 'Census Bureau CBP'),
    ('nea_prov_access_', 'Straight-line distance to nearest hospital / primary care site / ambulance organisation and share of residents by race beyond 10 and 30 miles (derived)', 'CMS, HRSA, NPPES + Census centers of population'),
]


def main():
    agg = collections.defaultdict(lambda: {'n': 0, 'sup': 0, 'ids': set(), 'years': set()})
    for f in glob.glob(os.path.join(c.OUT, 'geo_indicators_providers_ems_*.json')):
        for r in json.load(open(f, encoding='utf-8')):
            fam = next(l for p, l, s in FAMILY if r['indicator_id'].startswith(p))
            k = (fam, r['geography_level'], r['race_group'])
            a = agg[k]; a['n'] += 1; a['sup'] += 1 if r['suppressed'] else 0; a['ids'].add(r['indicator_id']); a['years'].add(r['year'])
    rows = []
    src = {l: s for p, l, s in FAMILY}
    for (fam, lvl, race), a in sorted(agg.items()):
        y = sorted(a['years'])
        status = 'loaded' if a['sup'] == 0 else ('partially loaded' if a['sup'] < a['n'] else 'suppressed')
        note = f"{len(a['ids'])} indicator(s)" + (f"; {a['sup']} cells suppressed (group population under 100)" if a['sup'] else '')
        rows.append({'measure': fam, 'geography_level': lvl, 'race_group': race, 'years': f'{y[0]}' if y[0] == y[-1] else f'{y[0]}-{y[-1]}', 'status': status, 'n_cells': a['n'], 'source': src[fam], 'note': note})
    GAPS = [
        ('Physicians by specialty, dentists, hospital beds by county from AHRF (AMA, ADA, AHA data)', 'county', 'all', '', 'restricted',
         'HRSA Area Health Resources Files', 'AHRF user guide: data from the AMA, ADA and AHA are copyright-restricted and may not be copied or reproduced without the owner\'s consent; reproduction for reuse is not authorized without the Bureau\'s permission. File downloaded for reading only; NOT staged. NPPES-based counts are staged instead.'),
        ('County Health Rankings primary care physician, dentist and mental health provider ratios', 'county', 'all', '2010-2025', 'restricted',
         'County Health Rankings & Roadmaps (AMA/ADA-derived through AHRF before 2021)', 'Not staged because the underlying AMA/ADA counts are copyright-restricted; used only as a plausibility cross-check of the NPPES counts.'),
        ('Nebraska licensed physicians, nurses, dentists, pharmacists, behavioral health professionals by county/ZIP', 'county, zcta', 'all', '', 'restricted',
         'Nebraska DHHS Licensure Unit; UNMC Office for Health Workforce Research & Analytics (formerly Health Professions Tracking Service)', 'DHHS publishes licence look-up and sells licence lists/labels; no open licensed-provider table. UNMC provides county data on request (fee). The look-up pages were NOT scraped. NPPES practice-location counts are the open substitute.'),
        ('Nebraska DHHS EMS licensure by county, EMS service roster with addresses', 'county', 'all', '', 'not publicly published',
         'Nebraska DHHS Emergency Medical Services Licensing', 'Only statewide totals are on the page (loaded). The Current On-Site EMS Service Inspection List is a list of service names without addresses; the EMS Roster PDF is not available (404). No county table.'),
        ('EMS response times, 911 call volume, PSAP locations', 'county', 'all', '', 'restricted',
         'FCC Master PSAP Registry; Nebraska Public Service Commission; state EMS data system', 'The FCC registry host returns 403 to automated clients (not worked around). No open source publishes county response times. NEMSIS is national or by data-use request.'),
        ('NEMSIS public-release research data (EMS activations, response intervals by race)', 'state', 'all', '', 'restricted',
         'NEMSIS Technical Assistance Center', 'The public-release research dataset requires a data-use request and is national; NEMSIS dashboards are national. Nebraska-specific, race-specific EMS response data are not openly published.'),
        ('EMS station locations and ambulance service areas', 'county, tract', 'all', '', 'not publicly published',
         'HIFLD EMS Stations (retired, HTTP 410); Nebraska DHHS', 'Distance-to-ambulance uses registered NPI organisation addresses, which are offices not stations; flagged as a proxy.'),
        ('Trauma designations: ACS verification status, trauma registry outcomes', 'hospital', 'all', '', 'not pulled',
         'American College of Surgeons; Nebraska Trauma Registry', 'State designation list loaded; ACS verified-center list is a web directory (not scraped); registry outcomes are not public.'),
        ('Medicaid-participating providers, provider enrollment by county', 'county', 'all', '', 'not pulled',
         'Nebraska Medicaid / CMS PDC', 'Owned by topic-medicaid. The CMS Provider Data Catalog host (data.cms.gov/provider-data) returns 403 to automated clients and was not worked around; data.cms.gov data-api mirrors used where available.'),
        ('Hospital quality, nursing home star ratings, dialysis compare, home health compare', 'facility', 'all', '', 'not pulled',
         'CMS Provider Data Catalog', 'Quality measures are outside supply/access; the catalog host is blocked for automated clients (403).'),
        ('Race of provider (any profession)', 'all', 'all', '', 'not publicly published',
         'NPPES, state boards, CMS', 'No open source publishes the race of providers. NPPES carries provider sex only. Race-specific series in this topic are derived exposure measures built from residents\' race.'),
        ('Health-care practitioners by race of resident (ACS occupations)', 'county, tract', 'black etc.', '', 'not publicly published',
         'Census ACS C24010 iterations', 'Race-iteration occupation tables publish only five major occupation groups (no health-care practitioner row); detail needs PUMS (PUMA/state level). Owned by the workforce/demographics topics.'),
        ('Health-care and social-assistance firms by race of owner', 'state, county', 'all races', '2017-2022', 'not pulled',
         'Census Annual Business Survey', 'Available (state and county, NAICS 62) but belongs to the economic topics; not duplicated here to avoid label collisions.'),
        ('County Business Patterns employment and payroll by ZIP', 'zcta', 'all', '', 'suppressed',
         'Census CBP', 'The Bureau withholds ZIP-level employment and payroll; establishments are loaded.'),
        ('HPSA designations by census tract or ZIP (partial-county designations)', 'tract, zcta', 'all', '', 'partially loaded',
         'HRSA Data Warehouse', 'County-level flags loaded. Sub-county designations are county subdivisions (10-digit FIPS) that do not nest in tracts or ZIP codes; not apportioned.'),
        ('Drive time or road-network distance to care', 'tract', 'all', '', 'not pulled',
         'Routing services', 'Straight-line miles only; no open routing service was used (terms and rate limits).'),
        ('SAMHSA treatment locator history (facility counts before 2026)', 'all', 'all', '', 'not publicly published', 'SAMHSA', 'The locator is a current snapshot only.'),
        ('Provider counts before 2026 (NPPES history)', 'all', 'all', '2005-2025', 'not pulled', 'CMS NPPES archived monthly files', 'Archived monthly files exist (about 1 GB each) but a registry snapshot is not a count of practising clinicians in past years (no deactivation of retirees); single 2026 snapshot staged.'),
        ('Places without a place_fips bridge entry or ACS record (29 of the 622 crosswalk places); ZCTAs without an ACS population (25 of 611)', 'place, zcta', 'all', '2026', 'partially loaded', 'geo_place_bridge.json (593 places); ACS 2020-2024',
         'Place rows exist only for the 593 places in the place bridge (lint requires City:<name> ids from it); the other 29 crosswalk places (mostly unincorporated or newly listed) have no rows. Counts are staged for all 611 ZCTAs; per-100,000 rates only where the ZCTA has an ACS population of at least 1,000.'),
        ('Doulas, community health workers, EMS clinicians with NPI', 'all', 'all', '2026', 'partially loaded', 'CMS NPPES', 'Loaded, but an NPI is optional for these occupations, so counts are lower bounds (EMS clinicians: 52 statewide against 7,305 licensed).'),
    ]
    for m, lvl, race, yrs, status, source, note in GAPS:
        rows.append({'measure': m, 'geography_level': lvl, 'race_group': race, 'years': yrs, 'status': status, 'n_cells': 0, 'source': source, 'note': note})
    out = os.path.join(FIX, 'coverage-ledger-providers-ems.csv')
    with open(out, 'w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=['measure', 'geography_level', 'race_group', 'years', 'status', 'n_cells', 'source', 'note'])
        w.writeheader(); w.writerows(rows)
    # per-indicator x level cell counts (machine-readable gap/coverage detail)
    detail = collections.defaultdict(lambda: collections.Counter())
    for f in glob.glob(os.path.join(c.OUT, 'geo_indicators_providers_ems_*.json')):
        for r in json.load(open(f, encoding='utf-8')):
            detail[(r['indicator_id'], r['geography_level'], r['race_group'])]['n'] += 1
            detail[(r['indicator_id'], r['geography_level'], r['race_group'])]['suppressed'] += 1 if r['suppressed'] else 0
    out2 = os.path.join(FIX, 'coverage-ledger-providers-ems-indicators.csv')
    with open(out2, 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f); w.writerow(['indicator_id', 'geography_level', 'race_group', 'n_cells', 'n_suppressed', 'label'])
        for (i, l, r), cnt in sorted(detail.items()):
            w.writerow([i, l, r, cnt['n'], cnt['suppressed'], META[i]['label']])
    print(len(rows), 'ledger rows;', len(detail), 'indicator-level rows')
    years_ledger()



def reason_missing(ind, lvl, missing):
    """why years 2010..2026 are absent for a series (user directive 2026-12-24: first year, last year, missing years with reasons)"""
    if ind.startswith('nea_prov_cbp_'):
        if lvl == 'zcta' and ind.endswith('_employees'):
            return 'ZIP-level employment is withheld by the Census Bureau (all years)'
        return 'CBP 2024 is not yet on the Census API (HTTP 404 on 2026-12-24); 2025-2026 not published'
    if ind.startswith(('nea_prov_hpsa_', 'nea_prov_mua_')):
        if ind.endswith(('_max_score', '_shortage_fte')):
            return 'HRSA warehouse keeps the current score/shortage only; no score history is published'
        return 'none missing for 2010-2026 (2010-2025 reconstructed at December 31 from designation/withdrawal dates; 2026 observed)'
    if ind.startswith('nea_prov_fac_nursing_homes') and lvl in ('state', 'county'):
        return '2010: no December 2010 Provider of Services version on data.cms.gov (catalog starts 2011-12-31); 2025: the Q4 2025 POS file no longer carries skilled nursing facility records (they moved to the Medicare enrollment files, used for 2026)'
    if ind.startswith('nea_prov_fac_hospitals_reh') and lvl in ('state', 'county'):
        return 'rural emergency hospitals did not exist before 2023-01-01 (rows start with the first year the designation was available); 2010: see hospitals'
    if ind.startswith('nea_prov_fac_') and lvl in ('state', 'county') and any(ind.endswith(x) for x in ('hospitals_count', 'hospitals_acute_count', 'hospitals_cah_count', 'hospitals_reh_count', 'hospital_beds_count', 'rural_health_clinics_count', 'nursing_homes_count', 'dialysis_facilities_count', 'home_health_agencies_count', 'hospices_count')):
        return 'CMS publishes Provider of Services year-end versions from 2011-12-31 on data.cms.gov; no 2010 version in the catalog (NBER archive not pulled)'
    if ind.startswith('nea_prov_fac_') and lvl in ('state', 'county'):
        if 'health_center' in ind or 'samhsa' in ind or 'trauma' in ind or 'opioid' in ind or 'ambulance' in ind or 'nursing_home_residents' in ind:
            return 'source publishes a current snapshot only (HRSA site list, SAMHSA locator, DHHS trauma list, Medicare OTP/ambulance enrollment, nursing home census): no earlier versions available'
        return 'sub-county history not staged: only county and state were back-filled from POS versions'
    if ind.startswith('nea_prov_fac_'):
        return 'sub-county facility counts exist for the 2026 snapshot only (POS history is back-filled for county and state; addresses of earlier versions not geocoded)'
    if ind.startswith('nea_prov_ems_dhhs_'):
        return 'DHHS web page publishes the current totals only; no archived version used'
    if ind.startswith('nea_prov_npi_'):
        return 'NPPES publishes only the current monthly file on download.cms.gov (archived monthly files answer HTTP 404); the registry also keeps retired registrants, so back-cast counts would be invalid'
    if ind.startswith('nea_prov_access_'):
        return 'derived from the 2026 facility snapshots: the ambulance-organisation (NPI) and health-center-site lists have no published history, and the hospital distance history was not computed because the hospital count moved by only 1-5 sites between 2011 and 2025 (see the facility count history)'
    return 'not published'


def years_ledger():
    import collections, csv, glob
    yrs = collections.defaultdict(set)
    for f in glob.glob(os.path.join(c.OUT, 'geo_indicators_providers_ems_*.json')):
        for r in json.load(open(f, encoding='utf-8')):
            yrs[(r['indicator_id'], r['geography_level'])].add(r['year'])
    out = os.path.join(FIX, 'coverage-ledger-providers-ems-years.csv')
    with open(out, 'w', encoding='utf-8', newline='') as f:
        w = csv.writer(f); w.writerow(['indicator_id', 'geography_level', 'first_year', 'last_year', 'n_years', 'missing_years_2010_2026', 'reason_missing', 'label'])
        for (i, l), ys in sorted(yrs.items()):
            miss = [y for y in range(2010, 2027) if y not in ys]
            w.writerow([i, l, min(ys), max(ys), len(ys), ' '.join(map(str, miss)), reason_missing(i, l, miss) if miss else 'complete 2010-2026', META[i]['label']])
    print('years ledger', len(yrs))


if __name__ == '__main__':
    main()
