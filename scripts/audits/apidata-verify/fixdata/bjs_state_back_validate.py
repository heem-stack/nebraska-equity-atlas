"""Live re-check of package bjs_state_back: re-download the BJS bundles in memory (not saved), re-parse the Nebraska row independently (csv module, header-name lookup)
and compare to rows.json (counts) + recompute rates from the package denominators. Usage: python -I bjs_state_back_validate.py <package_dir>"""
import csv, io, json, re, sys, zipfile, urllib.request
PK = sys.argv[1]
rows = json.load(open(PK + '/rows.json'))
U = {'p15': 'https://bjs.ojp.gov/content/pub/sheets/p15.zip', 'p16': 'https://bjs.ojp.gov/content/pub/sheets/p16.zip', 'p17': 'https://bjs.ojp.gov/content/pub/sheets/p17.zip',
     'p21st': 'https://bjs.ojp.gov/sites/g/files/xyckuh236/files/media/document/p21st.zip', 'ppus10': 'https://bjs.ojp.gov/content/pub/sheets/ppus10.zip'}
F = {2015: ('p15', 'p15at03.csv'), 2016: ('p16', 'p16t21.csv'), 2017: ('p17', 'p17at02.csv'), 2021: ('p21st', 'p21stat01.csv')}
zips = {k: zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'stat-accuracy-audit/1.0'}), timeout=90).read())) for k, u in U.items()}
def table(z, name):
    n = [x for x in z.namelist() if x.lower().endswith(name.lower())][0]
    return list(csv.reader(io.StringIO(z.read(n).decode('latin-1'))))
def toint(s):
    s = s.strip().replace(',', ''); return int(s) if re.fullmatch(r'\d+', s) else None
cols = {'all': 'Total', 'white': 'White', 'black': 'Black', 'hispanic': 'Hispanic', 'aian': 'American Indian', 'asian': 'Asian', 'nhpi': 'Native Hawaiian', 'multiracial': 'Two or more', 'other': 'Other', 'unknown': ('Unknown', 'Not known')}
res = []; bad = 0
for y, (zk, fn) in F.items():
    t = table(zips[zk], fn); hi = next(i for i, r in enumerate(t) if any(c.strip() == 'Jurisdiction' for c in r)); h = [c.strip() for c in t[hi]]
    ne = next(r for r in t if any(c.strip().startswith('Nebraska') for c in r[:3]))
    for slug, nm in cols.items():
        names = nm if isinstance(nm, tuple) else (nm,); i = next(i for i, c in enumerate(h) if any(c.startswith(n) for n in names)); src = toint(ne[i])
        r = next(x for x in rows if x['indicator_id'] == 'nea_cj_bjs_prisoners_count' and x['year'] == y and x['race_group'] == slug)
        ok = (r['value'] == src) if src is not None else (r['value'] is None and r['suppressed']); bad += (not ok); res.append((f'prisoners {y} {slug}', r['value'], src, ok))
for kind, fn in (('probation', 'ppus10at07.csv'), ('parole', 'ppus10at17.csv')):
    t = table(zips['ppus10'], fn); hi = next(i for i, r in enumerate(t) if any(c.strip() == 'Region and jurisdiction' for c in r)); h = [c.strip() for c in t[hi]]
    ne = next(r for r in t if any(c.strip().startswith('Nebraska') for c in r[:3]))
    for slug, nm in (('all', 'Probation population' if kind == 'probation' else 'Parole population'), ('white', 'White'), ('black', 'Black'), ('hispanic', 'Hispanic'), ('unknown', 'Unknown')):
        i = next(i for i, c in enumerate(h) if c.startswith(nm)); src = toint(ne[i])
        r = next(x for x in rows if x['indicator_id'] == f'nea_cj_bjs_{kind}_count' and x['race_group'] == slug)
        ok = r['value'] == src; bad += (not ok); res.append((f'{kind} 2010 {slug}', r['value'], src, ok))
    # sum identity: components add to the jurisdiction total
    comp = sum(toint(ne[i]) or 0 for i, c in enumerate(h) if c.startswith(('White', 'Black', 'Hispanic', 'American Indian', 'Asian', 'Native Hawaiian', 'Two or more', 'Unknown')))
    tot = toint(ne[next(i for i, c in enumerate(h) if c.startswith(('Probation population', 'Parole population')))])
    res.append((f'{kind} 2010 components sum == total', comp, tot, comp == tot)); bad += (comp != tot)
# rates recomputed from package numerator/denominator
n_rate = 0
for r in rows:
    if r['unit'] == 'per_100k' and r.get('numerator') is not None and not r['suppressed']:
        n_rate += 1
        if abs(round(r['numerator'] / r['denominator'] * 1e5, 1) - r['value']) > 0.051: bad += 1; res.append((f"rate {r['indicator_id']} {r['year']} {r['race_group']}", r['value'], r['numerator'] / r['denominator'] * 1e5, False))
print(json.dumps({'checks': len(res), 'mismatches': bad, 'rates_recomputed': n_rate, 'sample': [f'{a}: package {b} / live {c} {"OK" if d else "BAD"}' for a, b, c, d in res[:60]]}, indent=1))
json.dump({'checks': len(res), 'mismatches': bad, 'rates_recomputed': n_rate, 'detail': [dict(what=a, package=b, source_live=c, match=d) for a, b, c, d in res]}, open(PK + '/validation_live.json', 'w'), indent=1)
