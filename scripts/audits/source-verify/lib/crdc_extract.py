"""source-verify / lib / crdc_extract.py   (Wave 2B, ED CRDC)
Reads the ORIGINAL national CRDC public-use zips (U.S. Department of Education Office for Civil Rights, https://civilrightsdata.ed.gov/assets/ocr/docs/<period>-crdc-data.zip)
and writes ONE compact Nebraska cache per collection year: every school-level csv member (and the EDFacts school files that ship inside the zip) reduced to the rows whose
LEA_STATE column is 'NE', all columns kept as the raw text of the file. Nothing is interpreted here (no reserve-code logic, no aggregation): that is the backend's job.
The zip is parsed as DATA only. Run as `python -I crdc_extract.py <zip-dir> <out-dir> <year> [<year> ...]` (year = END year of the school year: 2016, 2018, 2021, 2022, 2024).
Each <out>/<year>/_source.json records the zip name, size, sha256 and the member list, so a rerun of the backend can prove the cache belongs to the zip on disk.
"""
import csv, hashlib, io, json, os, sys, zipfile

csv.field_size_limit(10 ** 8)

# year -> (zip path relative to <zip-dir>, period, member selector)
CFG = {
    2016: ('justice/crdc/2015-16-crdc-data.zip', '2015-16', lambda n: n == 'Data Files and Layouts/CRDC 2015-16 School Data.csv'),
    2018: ('justice/crdc/2017-18-crdc-data.zip', '2017-18', lambda n: n.endswith('.csv') and ('/Data/SCH/CRDC/CSV/' in n or '/Data/SCH/EDFacts/CSV/' in n)),
    2021: ('justice/crdc/2020-21-crdc-data.zip', '2020-21', lambda n: n.endswith('.csv') and (n.startswith('CRDC/School/') or n.startswith('EDFacts/'))),
    2022: ('justice/crdc/2021-22-crdc-data.zip', '2021-22', lambda n: n.endswith('.csv') and n.startswith('SCH/')),
    2024: ('crdc_hde/2023-24-crdc-data.zip', '2023-24', lambda n: n.endswith('.csv') and n.startswith('SCH/')),
}
LAYOUT_2016 = 'Data Files and Layouts/CRDC 2015-16 School Data Record Layout.csv'


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        while True:
            b = f.read(1 << 22)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def slug(member):
    base = os.path.basename(member)
    return base[:-4].replace(' ', '_').replace('/', '_')


def main():
    zdir, out = sys.argv[1], sys.argv[2]
    for y in [int(x) for x in sys.argv[3:]]:
        rel, period, sel = CFG[y]
        if os.path.exists(os.path.join(out, str(y), '_source.json')):
            print(y, 'already extracted, skipped', flush=True)
            continue
        zp = os.path.join(zdir, rel)
        dest = os.path.join(out, str(y))
        os.makedirs(dest, exist_ok=True)
        size = os.path.getsize(zp)
        zf = zipfile.ZipFile(zp)
        members = [i for i in zf.infolist() if sel(i.filename)]
        meta = {'year': y, 'period': period, 'zip': os.path.basename(zp), 'zip_size': size, 'zip_sha256': sha256_of(zp), 'members': []}
        for info in members:
            with zf.open(info) as f:
                r = csv.reader(io.TextIOWrapper(f, encoding='latin-1', newline=''), skipinitialspace=True)   # one member has a blank before the first quoted header name
                head = next(r)
                head[0] = head[0].replace('\u00ef\u00bb\u00bf', '').replace('\ufeff', '')   # a utf-8 byte-order mark read as latin-1 stays attached to the first column name of some members
                ci = head.index('LEA_STATE')
                rows = [row for row in r if len(row) > ci and row[ci] == 'NE']
            name = slug(info.filename) + '.json'
            with open(os.path.join(dest, name + '.tmp'), 'w', encoding='utf8', newline='\n') as o:
                json.dump({'member': info.filename, 'cols': head, 'rows': rows}, o, separators=(',', ':'))
            os.replace(os.path.join(dest, name + '.tmp'), os.path.join(dest, name))
            meta['members'].append({'member': info.filename, 'file': name, 'member_size': info.file_size, 'ne_rows': len(rows), 'columns': len(head)})
            print(y, info.filename, len(rows), flush=True)
        if y == 2016:   # the publisher's own column dictionary of the wide file (used to sanity-check column choices)
            with zf.open(LAYOUT_2016) as f:
                lay = list(csv.reader(io.TextIOWrapper(f, encoding='latin-1', newline='')))
            with open(os.path.join(dest, '_layout.json'), 'w', encoding='utf8', newline='\n') as o:
                json.dump(lay, o, separators=(',', ':'))
        with open(os.path.join(dest, '_source.json'), 'w', encoding='utf8', newline='\n') as o:
            json.dump(meta, o, indent=1)
        print(y, 'done', size, meta['zip_sha256'], flush=True)


if __name__ == '__main__':
    main()
