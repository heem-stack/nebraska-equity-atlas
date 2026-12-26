"""Census ZIP Code Business Patterns detail files (www2.census.gov/programs-surveys/cbp/datasets/<yyyy>/zbp<yy>detail.zip), 2010-2017: establishments by ZIP and NAICS.
Back-fills the ZIP-level County Business Patterns series (the API serves ZIP only from 2018). Raw files go to the shared source cache
C:\\Users\\meeha\\gate-scratch\\source-cache\\census-zbp\\<year>\\ (written to a temp name then renamed); only Nebraska ZIP prefixes 68 and 69 are kept.
Writes SCRATCH/stage/zbp_hist.json = {year: {naics: {zip: establishments}}}."""
import csv, io, json, os, sys, zipfile, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from pull_cbp import NAICS

CACHE = r'C:\Users\meeha\gate-scratch\source-cache\census-zbp'


def fetch(y):
    d = os.path.join(CACHE, str(y)); os.makedirs(d, exist_ok=True)
    p = os.path.join(d, f'zbp{str(y)[2:]}detail.zip')
    if not os.path.exists(p):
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


def main():
    out = {}
    for y in range(2010, 2018):
        z = zipfile.ZipFile(fetch(y))
        name = [n for n in z.namelist() if n.lower().endswith(('.txt', '.csv'))][0]
        cnt = {}
        with z.open(name) as raw:
            rd = csv.DictReader(io.TextIOWrapper(raw, encoding='latin-1', newline=''))
            for r in rd:
                zp = r['zip'].strip('"')
                if not zp.startswith(('68', '69')):
                    continue
                n = code_of(r['naics'].strip('"'))
                if n in NAICS:
                    cnt.setdefault(n, {})[zp] = int(r['est'])
        out[y] = cnt
        print(y, name, {n: len(v) for n, v in list(cnt.items())[:3]}, 'naics', len(cnt), flush=True)
    c.dump_json(os.path.join(c.STAGE, 'zbp_hist.json'), out)


if __name__ == '__main__':
    main()
