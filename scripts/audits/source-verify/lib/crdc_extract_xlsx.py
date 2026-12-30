"""source-verify / lib / crdc_extract_xlsx.py   (Wave 2B, ED CRDC, collections published as Excel workbooks: 2011-12 and 2013-14)
Reads the ORIGINAL national CRDC zip (https://civilrightsdata.ed.gov/assets/ocr/docs/<period>-crdc-data.zip) whose school-level members are .xlsx workbooks (one per question) and
writes ONE compact Nebraska cache per collection, in the same shape as crdc_extract.py: every school-level workbook reduced to the rows with LEA_STATE == 'NE', cell text as stored in
the workbook (shared strings resolved, numbers as written; a trailing '.0' of an integral number is dropped). Standard library only (zipfile + xml.etree), no workbook library, no
interpretation of the cells. The zip and its workbooks are parsed as DATA only. Run as `python -I crdc_extract_xlsx.py <zip-dir> <out-dir> <year> [<year> ...]`, year in 2012, 2014.
"""
import hashlib, html, io, json, os, re, sys, zipfile
import xml.etree.ElementTree as ET

NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
RNS = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
CFG = {
    2012: ('crdc_hde/2011-12-crdc-data.zip', '2011-12', lambda n: n.endswith('.xlsx') and '/SCH/CRDC-collected data file for schools/' in n and '/~$' not in n and '/$' not in n),
    2014: ('crdc_hde/2013-14-crdc-data.zip', '2013-14', lambda n: n.endswith('.xlsx') and ('/School/CRDC-collected data file for Schools/' in n or '/School/CRDC-plus EDFacts data file for Schools/' in n) and '/~$' not in n),
}


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        while True:
            b = f.read(1 << 22)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def col_index(ref):
    n = 0
    for ch in ref:
        if ch.isalpha():
            n = n * 26 + (ord(ch.upper()) - 64)
        else:
            break
    return n - 1


def clean(v):
    if v is None:
        return ''
    if re.fullmatch(r'-?\d+\.0', v):
        return v[:-2]
    return v


def shared_strings(zf):
    if 'xl/sharedStrings.xml' not in zf.namelist():
        return []
    out = []
    with zf.open('xl/sharedStrings.xml') as f:
        for _, el in ET.iterparse(f, events=('end',)):
            if el.tag == NS + 'si':
                out.append(''.join(t.text or '' for t in el.iter(NS + 't')))
                el.clear()
    return out


def first_sheet(zf):
    wb = ET.fromstring(zf.read('xl/workbook.xml'))
    sheet = wb.find(NS + 'sheets')[0]
    rid = sheet.attrib[RNS + 'id']
    rels = ET.fromstring(zf.read('xl/_rels/workbook.xml.rels'))
    for r in rels:
        if r.attrib['Id'] == rid:
            t = r.attrib['Target']
            return t.lstrip('/') if t.startswith('/') else 'xl/' + t
    raise ValueError('no sheet')


ROW_RX = re.compile(rb'<row\b[^>]*?(?:/>|>(.*?)</row>)', re.S)
CELL_RX = re.compile(rb'<c\b([^>]*?)(?:/>|>(.*?)</c>)', re.S)
REF_RX = re.compile(rb'\br="([A-Z]+)\d+"')
T_RX = re.compile(rb'\bt="(\w+)"')
V_RX = re.compile(rb'<v>(.*?)</v>', re.S)
IS_RX = re.compile(rb'<t[^>]*>(.*?)</t>', re.S)


def cell_text(attrs, body, ss):
    tm = T_RX.search(attrs)
    t = tm.group(1) if tm else b''
    if body is None:
        return ''
    if t == b'inlineStr':
        return html.unescape(''.join(x.decode('utf8') for x in IS_RX.findall(body)))
    vm = V_RX.search(body)
    if not vm:
        return ''
    v = vm.group(1).decode('utf8')
    if t == b's':
        return ss[int(v)]
    return clean(html.unescape(v))


def row_cells(body, ss):
    out = {}
    for m in CELL_RX.finditer(body or b''):
        rm = REF_RX.search(m.group(1))
        if rm:
            out[col_index(rm.group(1).decode())] = cell_text(m.group(1), m.group(2), ss)
    return out


def read_ne(data):
    """-> (header, ne_rows) of the first sheet of one workbook given as bytes. The sheet xml is scanned as text (a row of another state costs one regex test of its first cell)."""
    zf = zipfile.ZipFile(io.BytesIO(data))
    ss = shared_strings(zf)
    ne_ix = ss.index('NE') if 'NE' in ss else -1
    first_rx = re.compile(rb'<c\b[^>]*?\br="A\d+"[^>]*?>\s*<v>(\d+)</v>')   # only used for a shared-string first cell
    header = None; ncols = 0; state_ix = -1; rows = []; seen = False; buf = b''
    with zf.open(first_sheet(zf)) as f:
        done = False
        while not done:
            chunk = f.read(1 << 24)
            buf += chunk
            last = 0
            for m in ROW_RX.finditer(buf):
                last = m.end()
                body = m.group(1)
                if header is None:
                    cells = row_cells(body, ss)
                    ncols = max(cells) + 1
                    header = [cells.get(i, '') for i in range(ncols)]
                    header[0] = header[0].replace('\ufeff', '')
                    name = 'LEA_STATE' if 'LEA_STATE' in header else ('State' if 'State' in header else None)   # the 2013-14 EDFacts workbooks call the state column 'State'
                    if name is None:
                        return header, []
                    state_ix = header.index(name)
                    continue
                if body is None:
                    continue
                if state_ix == 0:
                    fm = first_rx.match(body)
                    isne = bool(fm) and int(fm.group(1)) == ne_ix and b't="s"' in body[:80]
                else:
                    isne = row_cells(body, ss).get(state_ix, '') == 'NE'
                if isne:
                    seen = True
                    cells = row_cells(body, ss)
                    rows.append([cells.get(i, '') for i in range(ncols)])
                elif seen:
                    done = True
                    break
            buf = buf[last:]
            if not chunk:
                break
    return header, rows


def slug(member):
    base = os.path.basename(member)[:-5]
    return re.sub(r'[^A-Za-z0-9_.-]+', '_', base).strip('_')[:120]


def main():
    zdir, out = sys.argv[1], sys.argv[2]
    for y in [int(x) for x in sys.argv[3:]]:
        rel, period, sel = CFG[y]
        dest = os.path.join(out, str(y))
        if os.path.exists(os.path.join(dest, '_source.json')):
            print(y, 'already extracted, skipped', flush=True)
            continue
        os.makedirs(dest, exist_ok=True)
        zp = os.path.join(zdir, rel)
        zf = zipfile.ZipFile(zp)
        meta = {'year': y, 'period': period, 'zip': os.path.basename(zp), 'zip_size': os.path.getsize(zp), 'zip_sha256': sha256_of(zp), 'members': []}
        used = set()
        for info in zf.infolist():
            if not sel(info.filename) or info.file_size < 1000:   # empty folders and the 165-byte Office lock files ('~$...', '$05 ...') are not workbooks
                continue
            name = slug(info.filename)
            assert name not in used, name
            used.add(name)
            done_file = os.path.join(dest, name + '.json')
            if os.path.exists(done_file):   # resume after an interrupted run: members already cut are kept as they are
                with open(done_file, encoding='utf8') as fh:
                    j = json.load(fh)
                meta['members'].append({'member': info.filename, 'file': name + '.json', 'member_size': info.file_size, 'ne_rows': len(j['rows']), 'columns': len(j['cols'])})
                print(y, 'kept', info.filename[-60:], flush=True)
                continue
            header, rows = read_ne(zf.read(info))
            if header is None or ('LEA_STATE' not in header and 'State' not in header):   # a workbook without a state column (the EDFacts Title I status list) holds no school rows to cut
                meta['members'].append({'member': info.filename, 'file': None, 'member_size': info.file_size, 'ne_rows': 0, 'columns': len(header or []), 'skipped': 'no LEA_STATE column'})
                print(y, 'skipped (no LEA_STATE column)', info.filename[-60:], flush=True)
                continue
            with open(os.path.join(dest, name + '.json.tmp'), 'w', encoding='utf8', newline='\n') as o:
                json.dump({'member': info.filename, 'cols': header, 'rows': rows}, o, separators=(',', ':'))
            os.replace(os.path.join(dest, name + '.json.tmp'), os.path.join(dest, name + '.json'))
            meta['members'].append({'member': info.filename, 'file': name + '.json', 'member_size': info.file_size, 'ne_rows': len(rows), 'columns': len(header)})
            print(y, info.filename[-90:], len(rows), flush=True)
        with open(os.path.join(dest, '_source.json'), 'w', encoding='utf8', newline='\n') as o:
            json.dump(meta, o, indent=1)
        print(y, 'done', meta['zip_size'], meta['zip_sha256'], flush=True)


if __name__ == '__main__':
    main()
