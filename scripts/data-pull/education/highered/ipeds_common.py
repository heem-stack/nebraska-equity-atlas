"""Shared helpers for the highered family (NCES IPEDS complete data files, cached zips).
Reads the cached key-free public zips (shared cache first, repo cache second), normalises headers (BOM, case), prefers the *_RV (revised) csv,
streams rows and keeps only Nebraska institutions."""
import csv, io, os, zipfile, json, re, time
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
SHARED = r'C:\Users\meeha\gate-scratch\source-cache\ipeds'
REPO_CACHE = os.path.join(ROOT, 'scripts', 'data-pull', '.cache', 'education', 'highered', 'nces_zip')
PUB = os.path.join(ROOT, 'public', 'data')
csv.field_size_limit(10**9)

def clean(h):
    h = h.replace('\ufeff', '').replace('\u00ef\u00bb\u00bf', '')
    return h.strip().upper()

def zpath(name):
    for d in (SHARED, REPO_CACHE):
        p = os.path.join(d, name + '.zip')
        if os.path.exists(p) and os.path.getsize(p) > 0:
            return p
    return None

def pick(z):
    cs = [i for i in z.infolist() if i.filename.lower().endswith('.csv')]
    if not cs:
        return None
    return sorted(cs, key=lambda i: ('_rv' not in i.filename.lower(), i.filename))[0]

def rows(name, keep=None):
    """Yield dict rows with upper-case, BOM-free keys and stripped values. keep(unitid) filters early."""
    p = zpath(name)
    if not p:
        return
    z = zipfile.ZipFile(p)
    f = pick(z)
    with z.open(f) as fh:
        rd = csv.reader(io.TextIOWrapper(fh, encoding='latin-1', newline=''))
        hdr = [clean(h) for h in next(rd)]
        ui = hdr.index('UNITID')
        for r in rd:
            if keep is not None and r[ui].strip() not in keep:
                continue
            yield {hdr[i]: (r[i].strip() if i < len(r) else '') for i in range(len(hdr))}

def header(name):
    p = zpath(name)
    if not p:
        return None
    z = zipfile.ZipFile(p)
    f = pick(z)
    with z.open(f) as fh:
        return [clean(h) for h in next(csv.reader(io.TextIOWrapper(fh, encoding='latin-1', newline='')))]

def num(v):
    """IPEDS numeric cell -> int/float/None. Blank, '.', negative sentinels -> None (not reported)."""
    if v is None:
        return None
    v = str(v).strip()
    if v in ('', '.', '-', '-1', '-2', '-3'):
        return None
    try:
        x = float(v)
    except ValueError:
        return None
    return int(x) if x == int(x) else x

def ne_unitids(years=range(2009, 2025)):
    s = set()
    for y in years:
        for r in rows(f'HD{y}'):
            if r.get('STABBR') == 'NE':
                s.add(r['UNITID'])
    return s

HD_FIXES = []   # evidence of source county-code errors repaired from the same institution in another year

def load_hd(years=range(2009, 2025)):
    """{year: {unitid: attrs}} for Nebraska institutions."""
    out = {}
    for y in years:
        d = {}
        for r in rows(f'HD{y}'):
            if r.get('STABBR') != 'NE':
                continue
            d[r['UNITID']] = dict(name=r.get('INSTNM'), city=r.get('CITY'), zip=(r.get('ZIP') or '')[:5], county=(r.get('COUNTYCD') or '').zfill(5) if r.get('COUNTYCD') else None,
                                  countynm=r.get('COUNTYNM'), control=r.get('CONTROL'), iclevel=r.get('ICLEVEL'), sector=r.get('SECTOR'), locale=r.get('LOCALE'),
                                  hbcu=r.get('HBCU'), tribal=r.get('TRIBAL'), c21=r.get('C21BASIC'), opeid=r.get('OPEID'), cyactive=r.get('CYACTIVE'), deathyr=r.get('DEATHYR'))
        out[y] = d
    # source anomaly (HD2010): Nebraska Indian Community College (Macy, NE) carries COUNTYCD 39113 (Montgomery County, Ohio). Repair from the same unitid in the nearest other year.
    for y, d in out.items():
        for u, a in d.items():
            if not (a['county'] or '').startswith('31'):
                for yy in sorted(out, key=lambda k: abs(k - y)):
                    b = out[yy].get(u)
                    if b and (b['county'] or '').startswith('31'):
                        HD_FIXES.append(dict(year=y, unitid=u, name=a['name'], city=a['city'], hd_county_code=a['county'], hd_county_name=a['countynm'], repaired_to=b['county'], repaired_from_year=yy))
                        a['county'] = b['county']; a['countynm'] = b['countynm']
                        break
    return out
