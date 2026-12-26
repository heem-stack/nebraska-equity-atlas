"""Fetch the IDEA Section 618 *static tables* (XLSX, all states, a second published form of the same collection) for Part B
child count / educational environments and Part C child count / settings. Used ONLY by verify_idea.py as an independent
cross-check of the staged state totals. Reuses the catalog index of fetch_idea.py's search.
Run: python -I scripts/data-pull/disability/idea/fetch_static.py
"""
import json, os, re, sys, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..'))
import dd_common as dd  # noqa: E402

VER = os.path.join(dd.VERIFY_CACHE, 'idea', 'static')
os.makedirs(VER, exist_ok=True)
CATALOG = 'https://catalog.data.gov/search?'


def pages(q):
    after, seen = None, {}
    for _ in range(40):
        p = {'q': q, 'per_page': 100}
        if after:
            p['after'] = after
        d = dd.get_json(CATALOG + urllib.parse.urlencode(p))
        for r in d.get('results', []):
            seen[r['slug']] = r
        after = d.get('after')
        if not d.get('results') or not after:
            break
    return seen


def main():
    seen = {}
    for q in ('IDEA Section 618',):
        seen.update(pages(q))
    n = 0
    for slug, r in sorted(seen.items()):
        t = r['dcat']['title']
        if not re.search(r'Static Tables \(Part (B Child Count|C Child Count)', t):
            continue
        for x in r['dcat'].get('distribution', []):
            u = x.get('downloadURL')
            if not u:
                continue
            fn = os.path.basename(urllib.parse.urlsplit(u).path)
            try:
                b = dd.get_bytes(u, cache_name='static_' + fn)
            except Exception as ex:
                print('FAIL', fn, ex)
                continue
            with open(os.path.join(VER, t.split(' ')[0] + '_' + ('B' if 'Part B' in t else 'C') + '_' + fn), 'wb') as f:
                f.write(b)
            n += 1
    print('static files', n)


if __name__ == '__main__':
    main()
