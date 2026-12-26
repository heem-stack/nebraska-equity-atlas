"""Record whether the SSA statistical-compendium pages are programmatically reachable (evidence for the coverage ledger).

One GET per URL, 1 s apart, with the project's honest research User-Agent. A 401/403/robots wall is RECORDED and respected:
this script never retries with a different User-Agent, never uses a browser to get around the block, never uses a proxy or mirror.
Writes ssa_probe.json next to this file.
"""
import datetime, json, os, re, time, urllib.error, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
UA = 'Mozilla/5.0 (compatible; equity-atlas-data-pull/1.0; public-data research)'
URLS = [
    'https://www.ssa.gov/robots.txt',
    'https://www.ssa.gov/',
    'https://www.ssa.gov/policy/docs/statcomps/',
    'https://www.ssa.gov/policy/docs/statcomps/ssi_sc/',
    'https://www.ssa.gov/policy/docs/statcomps/ssi_sc/2023/ne.html',
    'https://www.ssa.gov/policy/docs/statcomps/oasdi_sc/',
    'https://www.ssa.gov/policy/docs/statcomps/oasdi_sc/2023/ne.html',
    'https://www.ssa.gov/policy/docs/statcomps/ssi_zip/',
    'https://www.ssa.gov/policy/docs/statcomps/oasdi_zip/',
    'https://www.ssa.gov/policy/docs/statcomps/supplement/',
    'https://www.ssa.gov/policy/docs/statcomps/ssi_asr/',
    'https://www.ssa.gov/open/',
    'https://data.ssa.gov/',
]


def probe(u):
    t = time.time()
    try:
        r = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': UA, 'Accept': '*/*'}), timeout=60)
        body = r.read(400).decode('utf-8', 'replace')
        return {'url': u, 'status': r.status, 'content_type': r.headers.get('Content-Type'), 'head': re.sub(r'\s+', ' ', body)[:160]}
    except urllib.error.HTTPError as e:
        body = e.read(400).decode('utf-8', 'replace')
        return {'url': u, 'status': e.code, 'head': re.sub(r'\s+', ' ', re.sub(r'&#\d+;|&#x[0-9a-f]+;', '', body))[:160]}
    except Exception as e:
        return {'url': u, 'status': None, 'error': type(e).__name__ + ': ' + str(e)[:120]}


def main():
    res = []
    for u in URLS:
        res.append(probe(u))
        print(res[-1]['status'], u)
        time.sleep(1.0)
    out = {'probed_at': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'user_agent': UA, 'results': res,
           'all_blocked': all(r['status'] in (401, 403, None) for r in res)}
    json.dump(out, open(os.path.join(HERE, 'ssa_probe.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
