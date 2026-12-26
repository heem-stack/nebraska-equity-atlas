"""HRSA Data Warehouse open downloads (data.hrsa.gov/DataDownload/DD_Files): HPSA (primary care, dental, mental health), MUA/P and
Health Center (FQHC + look-alike) service delivery sites. Files are national; this keeps Nebraska rows only.
Writes SCRATCH/stage/hrsa_ne.json. No key needed. The raw national CSVs are cached (gitignored scratch) with the download date."""
import csv, io, json, os, sys, urllib.request, datetime
sys.path.insert(0, os.path.dirname(__file__))
import common as c

BASE = 'https://data.hrsa.gov/DataDownload/DD_Files/'
FILES = {
    'hpsa_pc': 'BCD_HPSA_FCT_DET_PC.csv', 'hpsa_dh': 'BCD_HPSA_FCT_DET_DH.csv', 'hpsa_mh': 'BCD_HPSA_FCT_DET_MH.csv',
    'mua': 'MUA_DET.csv', 'hc_sites': 'Health_Center_Service_Delivery_and_LookAlike_Sites.csv',
}
RAW = os.path.join(c.SCRATCH, 'raw', 'hrsa')


def fetch(name):
    os.makedirs(RAW, exist_ok=True)
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        req = urllib.request.Request(BASE + name, headers={'User-Agent': c.UA})
        with urllib.request.urlopen(req, timeout=600) as r, open(p + '.tmp', 'wb') as f:
            while True:
                b = r.read(1 << 20)
                if not b:
                    break
                f.write(b)
        os.replace(p + '.tmp', p)
    return p


def ne_rows(path, state_cols):
    with open(path, encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            if any(r.get(k) == 'NE' for k in state_cols):
                yield {k: v for k, v in r.items() if k}


def main():
    out = {'pulled_at': c.pulled_at(), 'source_files': {}}
    for key_, fn in FILES.items():
        p = fetch(fn)
        cols = ['Primary State Abbreviation'] if key_.startswith('hpsa') else (['State Abbreviation'] if key_ == 'mua' else ['Site State Abbreviation'])
        out[key_] = list(ne_rows(p, cols))
        out['source_files'][key_] = {'file': fn, 'bytes': os.path.getsize(p), 'ne_rows': len(out[key_]),
                                     'downloaded': datetime.datetime.fromtimestamp(os.path.getmtime(p)).strftime('%Y-%m-%d')}
        print(key_, len(out[key_]), flush=True)
    os.makedirs(c.STAGE, exist_ok=True)
    c.dump_json(os.path.join(c.STAGE, 'hrsa_ne.json'), out)


if __name__ == '__main__':
    main()
