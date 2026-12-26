"""NSCH public-use topical files (Stata .zip) 2016-2025 + topical variable lists + Title V code -> SHARED source cache + unzip dirs.

Source: U.S. Census Bureau (sponsor: HRSA MCHB), https://www.census.gov/programs-surveys/nsch/data/datasets.html
census.gov robots.txt (checked 2026-12-23): Crawl-delay 3 s for all agents; /programs-surveys/ and www2.census.gov file paths are not disallowed.
This script waits 3 s between requests (the stated crawl delay, stricter than the project's 4 req/s cap) and downloads each file ONCE into the shared
source cache C:/Users/meeha/gate-scratch/source-cache/nsch/<year>/ (machine-efficiency-protocol Rule 3: checked before any download, written to a temp
file then renamed). Microdata never goes under public/ or scripts/. Extraction goes to
C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/nsch/<year>/ (own empty dir; never run python from inside it).
Pre-2016 NSCH files (2011/12, 2007) are NOT fetched: they are published only on ftp.cdc.gov (robots.txt `Disallow: /`) and
childhealthdata.org/dataset/download (HTTP 403 / robots disallow for AI agents); see README.
Usage: python nsch_download.py [--years 2016 2017 ...]
"""
import os, sys, time, zipfile, json, hashlib, urllib.request, urllib.error
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as d  # noqa: E402

BASE = 'https://www2.census.gov/programs-surveys/nsch'
SHARED = r'C:\Users\meeha\gate-scratch\source-cache\nsch'
SCRATCH = os.path.join(d.VERIFY_CACHE, 'nsch')
YEARS = list(range(2016, 2026))
CRAWL_DELAY = 3.0


def topical_url(y):
    tag = '2023e' if y == 2023 else str(y)
    return f'{BASE}/datasets/{y}/nsch_{tag}_topical_Stata.zip'


def varlist_url(y):
    return f'{BASE}/technical-documentation/codebook/{y}-NSCH-Topical-Variable-List.pdf'


TITLE_V = [(f'{BASE}/datasets/Title%20_V_Code_Stata.zip', 'title_v/Title_V_Code_Stata.zip'), (f'{BASE}/datasets/Title%20_V_Code_SAS.zip', 'title_v/Title_V_Code_SAS.zip')]
GUIDES = [(f'{BASE}/technical-documentation/methodology/NSCH-Guide-to-Multi-Year-Estimates.pdf', 'docs/NSCH-Guide-to-Multi-Year-Estimates.pdf'),
          (f'{BASE}/technical-documentation/methodology/NSCH-Analytic-Guide.pdf', 'docs/NSCH-Analytic-Guide.pdf')]


def fetch(url, rel):
    """-> (bytes, downloaded_now). Shared-cache first; otherwise polite GET, temp file, atomic rename."""
    path = os.path.join(SHARED, rel)
    if os.path.exists(path):
        return open(path, 'rb').read(), False
    os.makedirs(os.path.dirname(path), exist_ok=True)
    delay, last = 2.0, None
    for _ in range(4):
        time.sleep(CRAWL_DELAY)
        try:
            req = urllib.request.Request(url, headers={'User-Agent': d.UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read()
            tmp = path + '.part'
            with open(tmp, 'wb') as f:
                f.write(body)
            os.replace(tmp, path)
            return body, True
        except urllib.error.HTTPError as e:
            last = f'HTTP {e.code}'
            if e.code in (400, 401, 403, 404, 410):
                raise RuntimeError(f'{last} for {url}')   # never retry a 403 with another identity
        except Exception as e:
            last = type(e).__name__
        time.sleep(delay)
        delay *= 2
    raise RuntimeError(f'giving up ({last}) for {url}')


def main(years):
    log = {}
    for y in years:
        entry = {}
        for kind, url in (('topical_stata_zip', topical_url(y)), ('topical_variable_list_pdf', varlist_url(y))):
            rel = f'{y}/' + url.rsplit('/', 1)[1]
            try:
                b, fresh = fetch(url, rel)
                entry[kind] = dict(url=url, bytes=len(b), sha1=hashlib.sha1(b).hexdigest(), downloaded_now=fresh, cache=os.path.join(SHARED, rel))
            except Exception as e:  # keep going: a missing year must not stop the rest
                entry[kind] = dict(url=url, error=str(e))
                print('FAILED', y, kind, e)
        z = entry.get('topical_stata_zip', {})
        if 'bytes' in z:
            out = os.path.join(SCRATCH, str(y))
            os.makedirs(out, exist_ok=True)
            if not os.listdir(out):
                with zipfile.ZipFile(z['cache']) as zf:
                    entry['members'] = [(i.filename, i.file_size) for i in zf.infolist()]
                    zf.extractall(out)
            else:
                entry['members'] = [(f, os.path.getsize(os.path.join(out, f))) for f in os.listdir(out)]
        log[y] = entry
        print(y, {k: (v.get('bytes') or v.get('error')) for k, v in entry.items() if isinstance(v, dict)})
    docs = {}
    for url, rel in TITLE_V + GUIDES:
        try:
            b, fresh = fetch(url, rel)
            docs[rel] = dict(url=url, bytes=len(b), sha1=hashlib.sha1(b).hexdigest(), downloaded_now=fresh)
        except Exception as e:
            docs[rel] = dict(url=url, error=str(e))
    log['docs'] = docs
    os.makedirs(os.path.join(d.CACHE, 'out'), exist_ok=True)
    tmp = os.path.join(d.CACHE, 'out', 'nsch_download_log.json.part')
    json.dump(log, open(tmp, 'w'), indent=1)
    os.replace(tmp, os.path.join(d.CACHE, 'out', 'nsch_download_log.json'))


if __name__ == '__main__':
    ys = YEARS
    if '--years' in sys.argv:
        ys = [int(a) for a in sys.argv[sys.argv.index('--years') + 1:]]
    main(ys)
