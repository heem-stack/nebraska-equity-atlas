"""Census ZIP Code Business Patterns detail files (www2.census.gov/programs-surveys/cbp/datasets/<yyyy>/zbp<yy>detail.zip), 2010-2017: establishments by ZIP and NAICS.
Back-fills the ZIP-level County Business Patterns series (the API serves ZIP only from 2018). Raw files go to the shared source cache
C:\\Users\\meeha\\gate-scratch\\source-cache\\census-zbp\\<year>\\ (written to a temp name then renamed); only Nebraska ZIP prefixes 68 and 69 are kept.
Writes SCRATCH/stage/zbp_hist.json = {year: {naics: {zip: establishments}, '_derived': [naics], '_not_published': {naics: [zip]}}}.

The 2010 and 2011 detail files publish 6-digit and 2-digit NAICS rows ONLY (no 3-, 4- or 5-digit rows; 2012 onward publish every level). A 3- or 4-digit count for those years is therefore the SUM of the 6-digit rows
under the code (NAICS 2007; the codes used here are unchanged from 2007 to 2012). The sum is accepted only where the 6-digit rows of the sector add up to the sector's 2-digit row; a ZIP where they do not is
listed under '_not_published' and the build writes a not-published cell, never a zero. (Before 2026-12-28 these years were written as 0 for every ZIP: 2,536 false zeros.)"""
import csv, io, json, os, sys, zipfile, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from pull_cbp import NAICS

CACHE = r'C:\Users\meeha\gate-scratch\source-cache\census-zbp'


def fetch(y, allow_download=True):
    d = os.path.join(CACHE, str(y)); os.makedirs(d, exist_ok=True)
    p = os.path.join(d, f'zbp{str(y)[2:]}detail.zip')
    if not os.path.exists(p):
        if not allow_download:
            raise FileNotFoundError(f'{p} is not in the local cache and downloads are off')
        req = urllib.request.Request(f'https://www2.census.gov/programs-surveys/cbp/datasets/{y}/zbp{str(y)[2:]}detail.zip', headers={'User-Agent': c.UA})
        with urllib.request.urlopen(req, timeout=600) as r, open(p + '.tmp', 'wb') as f:
            while True:
                b = r.read(1 << 20)
                if not b: break
                f.write(b)
        os.replace(p + '.tmp', p)
    return p


def code_of(naics):
    """'6211//' -> '6211'; '621111' -> '621111'; '62----' -> '62'"""
    return naics.replace('/', '').replace('-', '')


def prefixes_to_derive(exact, naics_list):
    """3-, 4- and 5-digit codes of naics_list that have no exact row set in the year's file (6-digit codes are always published as rows)."""
    return [n for n in naics_list if 3 <= len(n) <= 5 and n not in exact]


def derive_prefix_counts(six, two, prefixes):
    """six: {zip: {code6: est}}, two: {zip: {code2: est}}, prefixes: 3-5 digit codes to derive.
    -> (sums {prefix: {zip: est > 0}}, unformable {prefix: [zip]}). A ZIP whose 6-digit rows under a 2-digit sector do not add up to that sector's 2-digit row is
    unformable for every prefix of the sector (the rows are incomplete there); a ZIP with no row under a prefix is a real zero and is simply absent from the sums."""
    sums = {p: {} for p in prefixes}; bad = {p: set() for p in prefixes}
    sectors = sorted({p[:2] for p in prefixes})
    for z in sorted(set(six) | set(two)):
        rows = six.get(z, {}); tot = two.get(z, {})
        for sec in sectors:
            ok = sum(v for k, v in rows.items() if k.startswith(sec)) == tot.get(sec, 0)
            for p in prefixes:
                if p[:2] != sec: continue
                if not ok: bad[p].add(z); continue
                v = sum(v for k, v in rows.items() if k.startswith(p))
                if v: sums[p][z] = v
    return sums, {p: sorted(b) for p, b in bad.items() if b}


def read_year(y, allow_download=True):
    """-> (exact {naics: {zip: est}} for the wanted codes, six {zip: {code6: est}}, two {zip: {code2: est}}, n_prefix_rows); Nebraska ZIP prefixes 68 and 69 only."""
    z = zipfile.ZipFile(fetch(y, allow_download))
    name = [n for n in z.namelist() if n.lower().endswith(('.txt', '.csv'))][0]
    exact, six, two, n_prefix = {}, {}, {}, 0
    with z.open(name) as raw:
        rd = csv.DictReader(io.TextIOWrapper(raw, encoding='latin-1', newline=''))
        for r in rd:
            zp = r['zip'].strip('"')
            if not zp.startswith(('68', '69')):
                continue
            n = code_of(r['naics'].strip('"'))
            if len(n) == 6: six.setdefault(zp, {})[n] = int(r['est'])
            elif len(n) == 2: two.setdefault(zp, {})[n] = int(r['est'])
            elif 3 <= len(n) <= 5: n_prefix += 1
            if n in NAICS:
                exact.setdefault(n, {})[zp] = int(r['est'])
    return exact, six, two, n_prefix, name


def year_counts(y, allow_download=True):
    """{naics: {zip: est}, '_derived': [...], '_not_published': {...}} for one year; derived only for a year whose file has no 3-5 digit rows at all."""
    exact, six, two, n_prefix, name = read_year(y, allow_download)
    cnt = dict(exact)
    if n_prefix == 0:
        want = prefixes_to_derive(exact, NAICS)
        sums, bad = derive_prefix_counts(six, two, want)
        for n in want: cnt[n] = sums[n]
        cnt['_derived'] = want; cnt['_not_published'] = bad
    return cnt, name


def main():
    out = {}
    for y in range(2010, 2018):
        cnt, name = year_counts(y)
        out[y] = cnt
        print(y, name, {n: len(v) for n, v in list(cnt.items())[:3]}, 'naics', len(cnt), 'derived', cnt.get('_derived', []), 'not published', {k: len(v) for k, v in cnt.get('_not_published', {}).items()}, flush=True)
    c.dump_json(os.path.join(c.STAGE, 'zbp_hist.json'), out)


if __name__ == '__main__':
    main()
