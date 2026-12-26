"""Fetch the IDEA Section 618 data products (state-level + local-level data files) from the U.S. Department of
Education Open Data Platform, discovered through the catalog.data.gov search JSON (no key, no login).

Outputs
  scripts/data-pull/.cache/disability/raw/<name>           (raw cached bytes, via dd_common.get_bytes)
  scripts/data-pull/.cache/disability/idea/index.json      (dataset slug -> title, license, modified, download urls)
  C:/Users/meeha/gate-scratch/stat-verify/topic-disability-dd/idea/*.csv   (key-free copy used by verify_idea.py)

Only files whose catalog title says "State Level Data File ..." or "Local Level Data File ..." are fetched.
<= 4 requests/s (dd_common), cached, no key is used by this source.
Run:  python -I scripts/data-pull/disability/idea/fetch_idea.py
"""
import json, os, re, sys, urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as dd  # noqa: E402

IDX_DIR = os.path.join(dd.CACHE, 'idea')
VER_DIR = os.path.join(dd.VERIFY_CACHE, 'idea')
os.makedirs(IDX_DIR, exist_ok=True)
os.makedirs(VER_DIR, exist_ok=True)
CATALOG = 'https://catalog.data.gov/search?'


def catalog_pages(q):
    after, seen = None, {}
    for _ in range(40):
        params = {'q': q, 'per_page': 100}
        if after:
            params['after'] = after
        d = dd.get_json(CATALOG + urllib.parse.urlencode(params))
        for r in d.get('results', []):
            seen[r['slug']] = r
        after = d.get('after')
        if not d.get('results') or not after:
            break
    return seen


def main():
    seen = {}
    for q in ('IDEA Section 618', 'IDEA Section 618 State Level Data File', 'IDEA Section 618 Local Level Data File'):
        seen.update(catalog_pages(q))
    index = {}
    for slug, r in sorted(seen.items()):
        dc = r['dcat']
        title = dc.get('title', '')
        if not re.search(r'(State|Local) Level Data File', title):
            continue
        dists = [{'title': x.get('title'), 'mediaType': x.get('mediaType'), 'downloadURL': x.get('downloadURL')}
                 for x in dc.get('distribution', []) if x.get('downloadURL')]
        index[slug] = {'title': title, 'license': dc.get('license'), 'modified': dc.get('modified'), 'landingPage': dc.get('landingPage'),
                       'description': dc.get('description'), 'distribution': dists}
    with open(os.path.join(IDX_DIR, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(index, f, indent=1)
    n = 0
    files = {}
    for slug, e in index.items():
        for x in e['distribution']:
            u = x['downloadURL']
            fn = os.path.basename(urllib.parse.urlsplit(u).path)
            try:
                b = dd.get_bytes(u, cache_name='idea_' + fn)
            except Exception as ex:  # keep going; record failure
                files[fn] = {'slug': slug, 'url': u, 'error': str(ex)}
                print('FAIL', fn, ex)
                continue
            with open(os.path.join(VER_DIR, fn), 'wb') as f:
                f.write(b)
            files[fn] = {'slug': slug, 'url': u, 'bytes': len(b), 'title': e['title'], 'license': e['license'], 'modified': e['modified']}
            n += 1
    with open(os.path.join(IDX_DIR, 'files.json'), 'w', encoding='utf-8') as f:
        json.dump(files, f, indent=1)
    print('datasets', len(index), 'files', n)


if __name__ == '__main__':
    main()
