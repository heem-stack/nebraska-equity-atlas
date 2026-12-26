"""Census Geocoder batch (public, free; geocoding.geo.census.gov, benchmark Public_AR_Current, vintage Census2020_Current, geographies endpoint:
returns coordinates plus the 2020 state/county/tract FIPS of the matched address) for the practice-location
addresses of Nebraska NPIs and of CMS-enrolled facilities. Addresses of NPI registrants are public NPPES data.
Reads  SCRATCH/stage/{nppes_ne.jsonl, cms_ne.json}; writes SCRATCH/stage/geocode.json {addr_key: [lon, lat, 'Exact'|'Non_Exact', county3, tract6] | null}.
addr_key = 'STREET|CITY|ZIP5' upper-case. Re-runnable: already-geocoded keys are skipped."""
import csv, io, json, os, re, sys, time, uuid, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
import common as c

URL = 'https://geocoding.geo.census.gov/geocoder/geographies/addressbatch'
BATCH = 5000


def norm(s):
    return re.sub(r'\s+', ' ', (s or '').upper().replace(',', ' ').replace('"', '')).strip()


def akey(street, city, zip5):
    return f'{norm(street)}|{norm(city)}|{(zip5 or "")[:5]}'


def collect():
    keys = set()
    for l in open(os.path.join(c.STAGE, 'nppes_ne.jsonl'), encoding='utf-8'):
        r = json.loads(l)
        if r['a1']:
            keys.add(akey(r['a1'], r['city'], r['zip']))
    cms = json.load(open(os.path.join(c.STAGE, 'cms_ne.json'), encoding='utf-8'))['datasets']
    for k in ('enr_hospital', 'enr_rhc', 'enr_fqhc', 'enr_snf', 'enr_hha', 'enr_hospice'):
        for r in cms[k]['rows']:
            keys.add(akey(r.get('ADDRESS LINE 1'), r.get('CITY'), r.get('ZIP CODE')))
    for r in cms['otp']['rows']:
        keys.add(akey(r.get('ADDRESS LINE 1'), r.get('CITY'), r.get('ZIP')))
    for r in cms['pos_hospital']['rows']:
        keys.add(akey(r.get('ST_ADR'), r.get('CITY_NAME'), r.get('ZIP_CD')))
    keys.discard('||')
    return sorted(k for k in keys if k.split('|')[0])


def post_batch(items):
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\n')
    for i, k in items:
        st, city, z = k.split('|')
        w.writerow([i, st, city, 'NE', z])
    boundary = uuid.uuid4().hex
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="benchmark"\r\n\r\nPublic_AR_Current\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="vintage"\r\n\r\nCensus2020_Current\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="addressFile"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n{buf.getvalue()}\r\n'
            f'--{boundary}--\r\n').encode('utf-8')
    for attempt in range(5):
        try:
            req = urllib.request.Request(URL, data=body, headers={'Content-Type': f'multipart/form-data; boundary={boundary}', 'User-Agent': c.UA})
            with urllib.request.urlopen(req, timeout=900) as r:
                return r.read().decode('utf-8', 'replace')
        except Exception as e:
            print('retry', attempt, type(e).__name__, flush=True)
            time.sleep(10 * (attempt + 1))
    raise SystemExit('geocoder batch failed')


def main():
    path = os.path.join(c.STAGE, 'geocode_geo.json')
    done = json.load(open(path, encoding='utf-8')) if os.path.exists(path) else {}
    todo = [k for k in collect() if k not in done]
    print('unique addresses to geocode', len(todo), 'already', len(done), flush=True)
    for s in range(0, len(todo), BATCH):
        chunk = list(enumerate(todo[s:s + BATCH]))
        out = post_batch(chunk)
        for row in csv.reader(io.StringIO(out)):
            if len(row) < 3:
                continue
            i = int(row[0]); k = chunk[i][1]
            if row[2] == 'Match' and len(row) >= 6 and row[5]:
                lon, lat = (float(x) for x in row[5].split(','))
                done[k] = [lon, lat, row[3], row[9] if len(row) > 10 else '', row[10] if len(row) > 10 else '']
            else:
                done[k] = None
        c.dump_json(path, done)
        print(s + len(chunk), 'of', len(todo), 'matched', sum(1 for v in done.values() if v), flush=True)


if __name__ == '__main__':
    main()
