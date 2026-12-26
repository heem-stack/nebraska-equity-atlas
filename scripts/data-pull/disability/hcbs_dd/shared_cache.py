"""Shared source cache (machine-efficiency protocol rule 3): C:/Users/meeha/gate-scratch/source-cache/<source>/<year>/<name>.
Checked BEFORE any download; the downloader writes to a temp file in the same folder and renames (atomic). Only this module writes the hcbs_dd sources.
"""
import os, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import common as C
SHARED = r'C:\Users\meeha\gate-scratch\source-cache'


def path(source, year, name):
    return os.path.join(SHARED, source, str(year), name)


def _atomic_write(p, data):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + '.tmp'
    with open(tmp, 'wb') as f:
        f.write(data)
    for i in range(5):
        try:
            os.replace(tmp, p)
            return
        except OSError:
            import time; time.sleep(2)
    raise


def shared_get(source, year, url, name, **kw):
    p = path(source, year, name)
    if os.path.exists(p):
        return open(p, 'rb').read()
    raw = os.path.join(C.RAW, name)           # per-repo cache already holds it?
    if os.path.exists(raw):
        b = open(raw, 'rb').read()
    else:
        b = C.dd.get_bytes(url, cache_name=name, **kw)   # <= 4 requests/s, retry/backoff, 401/403/404 raise (never bypassed)
    _atomic_write(p, b)
    return b


def publish_existing():
    """Copy the files fetched earlier today into the shared cache (source/year folders), idempotent."""
    m = {'data_medicaid_gov': [('2026', n) for n in ['medicaid_catalog.json', '1915c_2020_2022.csv', 'cms64_financial_mgmt.csv', 'major_elig_year.csv']],
         'www_medicaid_gov': [('2019', 'medicaid_ltss_ltss-expenditures-user-data-2019-2021.zip'), ('2022', 'medicaid_ltss_ltss-expenditures-user-data-2022.zip'),
                              ('2023', 'medicaid_ltss_ltss-data-notes-taf-users-expenditures-2023.zip'), ('2023', 'medicaid_ltss_data-taf-ltss-expndtrs-usrs-2023.pdf'),
                              ('2022', 'medicaid_ltss_ltss-data-notes-taf-users-expenditures-2022.pdf'), ('2019', 'medicaid_ltss_ltss-data-notes-taf-users-expenditures.pdf'),
                              ('2023', 'medicaid_ltss_ltss-rebalancing-brief-2023.pdf')],
         'dhhs_ne_gov': [('2023', 'ne_ddd_annual_fy2023.pdf'), ('2024', 'ne_ddd_annual_fy2024.pdf'), ('2025', 'ne_ddd_annual_fy2025.pdf'), ('2022', 'ne_ddd_biennial_2021_22.pdf'),
                         ('2024', 'ne_ddd_biennial_2024.pdf'), ('2024', 'ne_dd_waitlist_pres.pdf')],
         'rsa_ed_gov': [('2021', 'rsa_eta9169_py2021_ne.pdf'), ('2022', 'rsa_eta9169_py2022_ne.pdf'), ('2023', 'rsa_eta9169_py2023_ne.pdf'), ('2024', 'rsa_eta9169_py2024_ne.pdf')]}
    n = 0
    for src, items in m.items():
        for yr, name in items:
            p = path(src, yr, name)
            r = os.path.join(C.RAW, name)
            if not os.path.exists(p) and os.path.exists(r):
                _atomic_write(p, open(r, 'rb').read()); n += 1
    return n


if __name__ == '__main__':
    print('published', publish_existing())
