"""Fetch (cached, <= 4 requests/s) every source file used by build_stage.py and record a live probe of the sources that could NOT be used.

    python scripts/data-pull/disability/hcbs_dd/fetch_sources.py            # download + extract + Nebraska cache + probe log
    python scripts/data-pull/disability/hcbs_dd/fetch_sources.py --probe-only

No API key is needed for any source. Raw bytes land in scripts/data-pull/.cache/disability/raw (git-ignored).
"""
import json, os, sys, time, urllib.error, urllib.request, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import common as C  # noqa: E402
import ltss  # noqa: E402

dd = C.dd

RSA_BASE = 'https://rsa.ed.gov/sites/default/files/publications/annual-reports/'
RSA_PDFS = {
    'rsa_eta9169_py2021_ne.pdf': RSA_BASE + '2021/ETA-9169%20AnnualReport-PY2021%20NE.pdf',
    'rsa_eta9169_py2022_ne.pdf': RSA_BASE + '2022/ETA-9169-AnnualReport-PY2022-NE.pdf',
    'rsa_eta9169_py2023_ne.pdf': RSA_BASE + '2023/ETA-9169-AnnualReport-PY2023-NE.pdf',
    'rsa_eta9169_py2024_ne.pdf': RSA_BASE + '2024/ETA-9169-AnnualReport-PY2024-NE.pdf',
}
CMS_FILES = {
    'medicaid_catalog.json': 'https://data.medicaid.gov/api/1/metastore/schemas/dataset/items?show-reference-ids=false',
    '1915c_2020_2022.csv': C.CMS1915C_CSV,
    'cms64_financial_mgmt.csv': 'https://download.medicaid.gov/data/medicaid-financial-management-data.7kua-37xz.csv',
}
LTSS_NOTES = ['data-taf-ltss-expndtrs-usrs-2023.pdf', 'ltss-data-notes-taf-users-expenditures-2022.pdf',
              'ltss-data-notes-taf-users-expenditures.pdf', 'ltss-rebalancing-brief-2023.pdf']

# sources tested and NOT staged: (id, url) -> live status is recorded in the probe log; the reason text is in build_ledger.py
PROBES = [
    ('kff_terms', 'https://www.kff.org/about-us/terms-of-use/'),
    ('kff_waitlist_indicator', 'https://www.kff.org/medicaid/state-indicator/number-of-people-waiting-for-hcbs-by-target-population-and-whether-states-screen-for-eligibility/'),
    ('nci_idd_home', 'https://idd.nationalcoreindicators.org/'),
    ('nci_idd_researchers', 'https://idd.nationalcoreindicators.org/how-to-engage/for-researchers/'),
    ('risp_home', 'https://risp.umn.edu/'),
    ('risp_nebraska_profile', 'https://publications.ici.umn.edu/risp/2018/state-profiles/nebraska'),
    ('state_of_the_states', 'https://stateofthestates.org/'),
    ('disabilitystatistics_home', 'https://www.disabilitystatistics.org/'),
    ('rsa_view_data', 'https://rsa.ed.gov/data/view-data'),
    ('idea_618_state_files', 'https://www2.ed.gov/programs/osepidea/618-data/state-level-data-files/index.html'),
    ('ne_ddd_waitlist_page', 'https://dhhs.ne.gov/Pages/DD-Wait-List.aspx'),
    ('ne_ddd_home_page', 'https://dhhs.ne.gov/Pages/Developmental-Disabilities.aspx'),
    ('ne_open_data_portal', 'https://opendata.nebraska.gov/'),
    ('acl_ddc_ifa_fy2024', 'https://acl.gov/sites/default/files/programs/DD%20Councils/fy2024-dd-council-individuals-family-advocacy-acl.xlsx'),
    ('nasddds_home', 'https://www.nasddds.org/'),
    ('ncbvi_home', 'https://ncbvi.nebraska.gov/'),
    ('edn_public_reporting', 'https://edn.ne.gov/cms/regional-public-reporting-tables'),
    ('data_medicaid_gov_robots', 'https://data.medicaid.gov/robots.txt'),
    ('dhhs_ne_robots', 'https://dhhs.ne.gov/robots.txt'),
]


def probe(url):
    time.sleep(0.3)
    try:
        req = urllib.request.Request(url, headers={'User-Agent': dd.UA, 'Accept': '*/*'}, method='GET')
        with urllib.request.urlopen(req, timeout=40) as r:
            body = r.read(2000)
            return {'status': r.status, 'content_type': r.headers.get('content-type'), 'bytes_read': len(body)}
    except urllib.error.HTTPError as e:
        return {'status': e.code}
    except Exception as e:  # network / DNS
        return {'status': type(e).__name__}


def main():
    probe_only = '--probe-only' in sys.argv
    log = {'run_at': datetime.datetime.utcnow().isoformat(timespec='seconds') + 'Z', 'fetched': {}, 'probes': {}}
    if not probe_only:
        for name, url in CMS_FILES.items():
            log['fetched'][name] = len(dd.get_bytes(url, cache_name=name))
        # data.medicaid.gov datastore API (second access path for the 1915(c) and eligibility-group datasets)
        for ident, nm in [('4d4eaf55-33d3-4468-80b4-63553f4530ae', '1915c_api.json'), ('bffd757a-3ae9-42fc-809a-820c2919496b', 'major_elig_year_api.json')]:
            rows, off = [], 0
            while True:
                j = json.loads(dd.get_bytes(f'https://data.medicaid.gov/api/1/datastore/query/{ident}/0?limit=500&offset={off}&count=true&schema=false',
                                            cache_name=f'{nm}.{off}'))
                rows += j['results']
                off += 500
                if off >= j['count']:
                    break
            with open(os.path.join(C.WORK, nm), 'w', encoding='utf-8') as f:
                json.dump(rows, f)
            log['fetched'][nm] = len(rows)
        for cache_name, (zname, _y) in C.LTSS_ZIPS.items():
            log['fetched'][cache_name] = len(dd.get_bytes(C.LTSS_BASE + zname, cache_name=cache_name))
        for n in LTSS_NOTES:
            log['fetched']['medicaid_ltss_' + n] = len(dd.get_bytes(C.LTSS_BASE + n, cache_name='medicaid_ltss_' + n))
        for name, url in C.NE_DDD_PDFS.items():
            log['fetched'][name] = len(dd.get_bytes(url, cache_name=name, timeout=240))
        for name, url in RSA_PDFS.items():
            log['fetched'][name] = len(dd.get_bytes(url, cache_name=name))
        ltss.extract_all()
        if not os.path.exists(ltss.CACHE_JSON):
            ltss.build_ne_cache()
    for pid, url in PROBES:
        log['probes'][pid] = {'url': url, **probe(url)}
    path = os.path.join(C.VERIFY_DIR, 'fetch_probe_log.json')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(log, f, indent=1)
    print('wrote', path)
    for pid, p in log['probes'].items():
        print(pid, p['status'])


if __name__ == '__main__':
    main()
