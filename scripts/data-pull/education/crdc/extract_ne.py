"""Step 1 of the CRDC family: stream the Nebraska rows of every SCHOOL-level file of every CRDC collection into a compact intermediate.
Input : the raw ED CRDC public-use zips already downloaded by earlier sessions (never re-downloaded here):
        scripts/data-pull/.cache/justice/crdc/{2015-16,2017-18,2020-21,2021-22}-crdc-data.zip, scripts/data-pull/.cache/crdc_hde/{2011-12,2013-14,2023-24}-crdc-data.zip
Output: C:/Users/meeha/gate-scratch/source-cache/crdc/<year label>/ne/<file stem>.json = {"file","period","cols":[...],"rows":[[...]]}
        (shared source cache per fix-reports/machine-efficiency-protocol.md Rule 3: written to a temp file then renamed; files already present are skipped).
Streaming: CSV files are read row by row (csv module) and filtered on LEA_STATE == 'NE' (a national file is never held in memory);
        XLSX workbooks (2011-12, 2013-14) are parsed with lxml.iterparse straight from the sheet XML (no openpyxl cell objects) and the scan STOPS at the end of the
        contiguous NE block (sheets are sorted by state).
Year label = END year of the school year (2021-22 -> 2022), the convention of the existing nea_edu_crdc_* files.
Usage: python extract_ne.py <year> [more years]   (ONE year per process; one process at a time). Prints per-file wall seconds and rows.
"""
import sys, io, csv, json, zipfile, os, re, time
from pathlib import Path
csv.field_size_limit(10**8)
ROOT = Path(__file__).resolve().parents[4]
CA = ROOT / 'scripts' / 'data-pull' / '.cache'
SC = Path('C:/Users/meeha/gate-scratch/source-cache/crdc')
VINT = {
    2012: (CA / 'crdc_hde' / '2011-12-crdc-data.zip', '2011-12 Public Use File/SCH/', '.xlsx', '2011-12'),
    2014: (CA / 'crdc_hde' / '2013-14-crdc-data.zip', '2013-14 CRDC/School/', '.xlsx', '2013-14'),
    2016: (CA / 'justice' / 'crdc' / '2015-16-crdc-data.zip', 'Data Files and Layouts/CRDC 2015-16 School Data.csv', '.csv', '2015-16'),
    2018: (CA / 'justice' / 'crdc' / '2017-18-crdc-data.zip', '2017-18-crdc-data-corrected-publication 2/2017-18 Public-Use Files/Data/SCH/', '.csv', '2017-18'),
    2021: (CA / 'justice' / 'crdc' / '2020-21-crdc-data.zip', ('CRDC/School/', 'EDFacts/'), '.csv', '2020-21'),
    2022: (CA / 'justice' / 'crdc' / '2021-22-crdc-data.zip', 'SCH/', '.csv', '2021-22'),
    2024: (CA / 'crdc_hde' / '2023-24-crdc-data.zip', 'SCH/', '.csv', '2023-24'),
}
def safe(n): return re.sub(r'[^A-Za-z0-9._-]+', '_', n)[:120]
def ne_csv(zf, name):
    with zf.open(name) as f:
        r = csv.reader(io.TextIOWrapper(f, encoding='latin-1', newline=''), skipinitialspace=True)   # 2017-18 Calculus.csv starts its header with a blank before the first quoted name (' "LEA_STATE",...'): without this the header was not found and the file was skipped (wave3c E2)
        h = next(r); ci = h.index('LEA_STATE'); rows = [row for row in r if len(row) > ci and row[ci] == 'NE']
    return h, rows
def col_idx(ref):
    n = 0
    for ch in re.match(r'[A-Z]+', ref).group(0): n = n * 26 + ord(ch) - 64
    return n - 1
def ne_xlsx(zf, name):
    """Fast path: inflate the sheet XML once (bytes), locate the contiguous Nebraska row block with a byte regex on the state column (shared-string index of 'NE'),
    and parse only that slice with lxml. Falls back to a full streaming parse when the state cell is not a shared string."""
    from lxml import etree
    X = zipfile.ZipFile(io.BytesIO(zf.read(name)))
    M = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    ss = []
    if 'xl/sharedStrings.xml' in X.namelist():
        with X.open('xl/sharedStrings.xml') as f:
            for _, el in etree.iterparse(f, tag=M + 'si'):
                ss.append(''.join(t.text or '' for t in el.iter(M + 't'))); el.clear()
    sheet = sorted(n for n in X.namelist() if re.match(r'xl/worksheets/sheet\d+\.xml$', n))[0]
    raw = X.read(sheet)
    ne_idx = ss.index('NE') if 'NE' in ss else None
    r0 = raw.find(b'<row'); r1 = raw.find(b'</row>', r0) + 6
    def cells(rowxml):
        rowxml = re.sub(rb' [A-Za-z0-9]+:[A-Za-z0-9]+="[^"]*"', b'', rowxml)
        el = etree.fromstring(b'<r xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + rowxml + b'</r>')
        vals = {}
        for c in el.iter(M + 'c'):
            v = c.find(M + 'v'); t = c.get('t')
            if t == 'inlineStr': txt = ''.join(x.text or '' for x in c.iter(M + 't'))
            elif v is None or v.text is None: continue
            elif t == 's': txt = ss[int(v.text)]
            else: txt = v.text
            vals[col_idx(c.get('r'))] = txt
        return vals
    hv = cells(raw[r0:r1]); n = max(hv) + 1; h = [hv.get(i, '') for i in range(n)]
    if 'LEA_STATE' not in h and 'State' in h:   # 2013-14 EDFacts-merged files use mixed-case headers (State, LEAID, LEA_Name, Combokey, Educational_Environment ...)
        h = [x.upper() for x in h]; h[h.index('STATE')] = 'LEA_STATE'
    ci = h.index('LEA_STATE')
    letters = ''; k = ci + 1
    while k: k, rem = divmod(k - 1, 26); letters = chr(65 + rem) + letters
    pat = re.compile(rb'<c r="' + letters.encode() + rb'\d+"[^>]*?t="s"[^>]*?><v>' + str(ne_idx).encode() + rb'</v>')
    ms = list(pat.finditer(raw))
    if not ms:
        return h, []
    s0 = raw.rfind(b'<row', 0, ms[0].start()); s1 = raw.find(b'</row>', ms[-1].end()) + 6
    rows = []
    for m in re.finditer(rb'<row .*?</row>', raw[s0:s1], re.S):
        vals = cells(m.group(0))
        if vals.get(ci) == 'NE':
            rows.append([vals.get(i, '') for i in range(len(h))])
    return h, rows
def run(y):
    zp, base, ext, period = VINT[y]; zf = zipfile.ZipFile(zp); d = SC / str(y) / 'ne'; d.mkdir(parents=True, exist_ok=True)
    names = [n for n in zf.namelist() if (n == base if (isinstance(base, str) and base.endswith('.csv')) else (n.startswith(base) and n.lower().endswith(ext))) and zf.getinfo(n).file_size > 0 and '~$' not in n and '/$' not in n and not os.path.basename(n).startswith('$')]
    for n in names:
        stem = safe(os.path.splitext(os.path.basename(n))[0]); p = d / (stem + '.json')
        if p.exists(): continue
        t0 = time.time(); c0 = time.process_time()
        try: h, rows = (ne_xlsx if ext == '.xlsx' else ne_csv)(zf, n)
        except Exception as e: print(y, 'FAIL', n, repr(e)[:100], flush=True); continue
        tmp = p.with_suffix('.tmp'); tmp.write_text(json.dumps({'file': n, 'period': period, 'cols': h, 'rows': rows}), encoding='utf8'); tmp.replace(p)
        print(y, stem[:70], len(rows), len(h), f'wall={time.time()-t0:.1f}s cpu={time.process_time()-c0:.1f}s', flush=True)
if __name__ == '__main__':
    for y in [int(x) for x in sys.argv[1:]]: run(y)
