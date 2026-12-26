"""Minimal streaming .xlsx reader (zipfile + ElementTree iterparse). Used by the HUD Picture of Subsidized Households fetcher.

It is deliberately independent of openpyxl/pandas so that verify_benefits.py can re-read the same files through a
different code path (pandas + openpyxl) and compare values.
Yields one dict per data row keyed by the header row of the first worksheet. Values: str for text cells, float/int for numbers.
"""
import re, zipfile
from lxml import etree as ET

NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def _col(ref):
    m = re.match(r'([A-Z]+)', ref)
    n = 0
    for ch in m.group(1):
        n = n * 26 + ord(ch) - 64
    return n - 1


def _shared(z):
    out = []
    if 'xl/sharedStrings.xml' not in z.namelist():
        return out
    with z.open('xl/sharedStrings.xml') as f:
        txt = []
        for ev, el in ET.iterparse(f, events=('end',), tag=NS + 'si'):
            out.append(''.join(t.text or '' for t in el.iter(NS + 't')))
            el.clear()
    return out


def first_sheet_path(z):
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
    rid = wb.find(NS + 'sheets')[0].attrib['{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id']
    for r in rels:
        if r.attrib['Id'] == rid:
            t = r.attrib['Target']
            return t.lstrip('/') if t.startswith('/') else 'xl/' + t
    raise RuntimeError('worksheet not found')


def iter_rows(path_or_bytes, prefilter=None):
    """prefilter=(column_name, prefix): rows whose cell in that column does not start with prefix are skipped cheaply."""
    import io
    z = zipfile.ZipFile(io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, (bytes, bytearray)) else path_or_bytes)
    sst = _shared(z)
    header = None
    with z.open(first_sheet_path(z)) as f:
        pf_idx = None
        for ev, row in ET.iterparse(f, events=('end',), tag=NS + 'row'):
            if header is not None and prefilter is not None:
                if pf_idx is None:
                    pf_idx = header.index(prefilter[0])
                keep = False
                for c in row.iterchildren(NS + 'c'):
                    ci = _col(c.attrib['r'])
                    if ci == pf_idx:
                        v = c.find(NS + 'v')
                        if c.attrib.get('t') == 'inlineStr':
                            txt = ''.join(x.text or '' for x in c.iter(NS + 't'))
                            keep = txt.startswith(prefilter[1])
                        elif v is not None and v.text is not None:
                            txt = sst[int(v.text)] if c.attrib.get('t') == 's' else v.text
                            keep = str(txt).startswith(prefilter[1])
                        break
                    if ci > pf_idx:
                        break
                if not keep:
                    row.clear()
                    while row.getprevious() is not None:
                        del row.getparent()[0]
                    continue
            vals = {}
            for c in row.findall(NS + 'c'):
                t = c.attrib.get('t')
                v = c.find(NS + 'v')
                if t == 'inlineStr':
                    val = ''.join(x.text or '' for x in c.iter(NS + 't'))
                elif v is None or v.text is None:
                    continue
                elif t == 's':
                    val = sst[int(v.text)]
                elif t in ('str', 'e', 'b'):
                    val = v.text
                else:
                    x = float(v.text)
                    val = int(x) if x == int(x) else x
                vals[_col(c.attrib['r'])] = val
            row.clear()
            while row.getprevious() is not None:
                del row.getparent()[0]
            if header is None:
                header = [vals.get(i) for i in range(max(vals) + 1)]
                continue
            yield {header[i]: vals.get(i) for i in range(len(header)) if header[i]}


def sheet_list(path_or_bytes):
    """[(sheet name, worksheet part path)] in workbook order."""
    import io
    z = zipfile.ZipFile(io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, (bytes, bytearray)) else path_or_bytes)
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rels = {r.attrib['Id']: r.attrib['Target'] for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    rid_attr = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
    out = []
    for s in wb.find(NS + 'sheets'):
        t = rels[s.attrib[rid_attr]]
        out.append((s.attrib['name'], t.lstrip('/') if t.startswith('/') else 'xl/' + t))
    return out


def raw_rows(path_or_bytes, sheet_part, max_cols=None):
    """Yield (row_number, [cell values by column index]) for one worksheet part; empty cells are None."""
    import io
    z = zipfile.ZipFile(io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, (bytes, bytearray)) else path_or_bytes)
    sst = _shared(z)
    with z.open(sheet_part) as f:
        for ev, row in ET.iterparse(f, events=('end',), tag=NS + 'row'):
            vals = {}
            for c in row.findall(NS + 'c'):
                t = c.attrib.get('t')
                v = c.find(NS + 'v')
                if t == 'inlineStr':
                    val = ''.join(x.text or '' for x in c.iter(NS + 't'))
                elif v is None or v.text is None:
                    continue
                elif t == 's':
                    val = sst[int(v.text)]
                elif t in ('str', 'e', 'b'):
                    val = v.text
                else:
                    x = float(v.text)
                    val = int(x) if x == int(x) else x
                vals[_col(c.attrib['r'])] = val
            rn = int(row.attrib.get('r', 0))
            row.clear()
            while row.getprevious() is not None:
                del row.getparent()[0]
            n = (max(vals) + 1) if vals else 0
            if max_cols:
                n = max(n, max_cols)
            yield rn, [vals.get(i) for i in range(n)]
