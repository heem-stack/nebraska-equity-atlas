"""Stream the CMS NPPES monthly dissemination file (V2) and keep rows whose BUSINESS PRACTICE LOCATION state is NE.
Individual names are NOT kept (only NPI, entity type, organisation name for NPI-2, credential, sex, dates, practice address, taxonomies).
Output (key-free): SCRATCH/stage/nppes_ne.jsonl  (one JSON object per line) + nppes_ne_meta.json (file name, rows read, rows kept)."""
import csv, io, json, os, sys, zipfile, time
sys.path.insert(0, os.path.dirname(__file__))
import common as c

ZIP = os.path.join(c.SCRATCH, 'raw', 'nppes', 'NPPES_Dec2026_V2.zip')
csv.field_size_limit(10**8)


def main():
    z = zipfile.ZipFile(ZIP)
    name = [i.filename for i in z.infolist() if i.filename.lower().startswith('npidata_pfile') and 'fileheader' not in i.filename.lower()][0]
    os.makedirs(c.STAGE, exist_ok=True)
    out = open(os.path.join(c.STAGE, 'nppes_ne.jsonl'), 'w', encoding='utf-8')
    read = kept = 0
    t0 = time.time()
    with z.open(name) as raw:
        rd = csv.reader(io.TextIOWrapper(raw, encoding='utf-8', newline=''))
        h = next(rd)
        ix = {n: i for i, n in enumerate(h)}
        iS = ix['Provider Business Practice Location Address State Name']
        tax = [(ix[f'Healthcare Provider Taxonomy Code_{k}'], ix[f'Healthcare Provider Primary Taxonomy Switch_{k}'], ix[f'Provider License Number State Code_{k}']) for k in range(1, 16)]
        g = lambda r, n: r[ix[n]]
        for r in rd:
            read += 1
            if r[iS] != 'NE':
                continue
            kept += 1
            ent = g(r, 'Entity Type Code')
            rec = {
                'npi': g(r, 'NPI'), 'ent': ent,
                'org': g(r, 'Provider Organization Name (Legal Business Name)') if ent == '2' else '',
                'cred': g(r, 'Provider Credential Text'), 'sex': g(r, 'Provider Sex Code'),
                'enum': g(r, 'Provider Enumeration Date'), 'upd': g(r, 'Last Update Date'),
                'deact': g(r, 'NPI Deactivation Date'), 'react': g(r, 'NPI Reactivation Date'),
                'a1': g(r, 'Provider First Line Business Practice Location Address'), 'a2': g(r, 'Provider Second Line Business Practice Location Address'),
                'city': g(r, 'Provider Business Practice Location Address City Name'), 'zip': g(r, 'Provider Business Practice Location Address Postal Code'),
                'tax': [(r[a], r[b], r[cc]) for a, b, cc in tax if r[a]],
            }
            out.write(json.dumps(rec, ensure_ascii=False) + '\n')
            if read % 1000000 == 0:
                print(read, kept, int(time.time() - t0), 's', flush=True)
    out.close()
    c.dump_json(os.path.join(c.STAGE, 'nppes_ne_meta.json'), {'file': name, 'zip': os.path.basename(ZIP), 'rows_read': read, 'rows_kept_ne': kept, 'extracted_at': c.pulled_at()})
    print('done', read, kept)


if __name__ == '__main__':
    main()
