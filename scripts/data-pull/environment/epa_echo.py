"""ECHO web services (https://echodata.epa.gov/echo/): facility roster for Nebraska with program ids, flags, compliance and enforcement
counts. No key. Query ids (QID) are short-lived and reused, so the QID is never cached: the roster CSV is saved once per snapshot date
under SCRATCH/raw and re-used by later runs of the same snapshot."""
import csv
import datetime
import io
import json
import os
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, UA, SourceError, atomic_write_text  # noqa: E402

RAW = os.path.join(SCRATCH, 'raw')
BASE = 'https://echodata.epa.gov/echo/'
# ECHO facility-download column ids (echo_rest_services.metadata) -> object names
COLS = [1, 2, 3, 5, 6, 7, 9, 11, 15, 17, 19, 20, 21, 23, 24, 25, 26, 27, 28, 32, 33, 34, 36, 38, 39, 40, 41, 43, 45, 46, 47, 48, 51, 52, 53, 54, 56,
        57, 58, 59, 60, 61, 62, 63, 66, 67, 68, 75, 88, 89, 90, 93, 94, 97, 100, 101, 102, 103, 104, 115, 126, 136, 137, 141, 143, 158, 160, 161,
        162, 163, 164, 165, 190]
_last = [0.0]


def get(url, timeout=600, retries=9):
    delay = 4.0
    for i in range(retries):
        w = 1.0 - (time.time() - _last[0])  # ECHO answers HTTP 429 when hit faster than about 1 request per second over a few hundred calls
        if w > 0:
            time.sleep(w)
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            last = type(e).__name__ + str(getattr(e, 'code', ''))
            time.sleep(min(delay, 60))
            delay *= 2
    raise SourceError(0, f'ECHO giving up ({last}) {url[:120]}')


def query(params):
    """echo_rest_services.get_facilities -> (QueryID, summary dict). Summary carries QueryRows and the per-program row counts."""
    q = urllib.parse.urlencode(params)
    d = json.loads(get(BASE + 'echo_rest_services.get_facilities?output=JSON&' + q).decode('utf-8'))
    res = d['Results']
    if res.get('Message') != 'Success':
        raise SourceError(0, 'ECHO: ' + str(res.get('Message')))
    return res['QueryID'], res


def download_csv(qid, cols=COLS):
    b = get(BASE + 'echo_rest_services.get_download?output=csv&qid=' + str(qid) + '&qcolumns=' + ','.join(map(str, cols)))
    return b


def roster_ne(snapshot=None):
    """List of dict rows of every ECHO facility in Nebraska (p_st=NE). Returns (rows, snapshot_date, summary)."""
    os.makedirs(RAW, exist_ok=True)
    if snapshot is None:
        cands = sorted(f for f in os.listdir(RAW) if f.startswith('echo_ne_roster_') and f.endswith('.csv'))
        snapshot = cands[-1][len('echo_ne_roster_'):-4] if cands else datetime.date.today().isoformat()
    p = os.path.join(RAW, f'echo_ne_roster_{snapshot}.csv')
    ps = os.path.join(RAW, f'echo_ne_roster_{snapshot}.summary.json')
    if not os.path.exists(p):
        qid, summ = query({'p_st': 'NE'})
        b = download_csv(qid)
        rows = list(csv.DictReader(io.StringIO(b.decode('utf-8-sig'))))
        if len(rows) != int(summ['QueryRows']) or any(r.get('FacState') not in (None, 'NE') for r in rows):
            raise SourceError(0, f'ECHO roster mismatch: csv {len(rows)} vs QueryRows {summ["QueryRows"]}')
        with open(p, 'wb') as f:
            f.write(b)
        atomic_write_text(ps, json.dumps(summ, indent=1))
    rows = list(csv.DictReader(io.StringIO(open(p, 'rb').read().decode('utf-8-sig'))))
    return rows, snapshot, json.load(open(ps, encoding='utf-8'))


CWA_COLS = [1, 2, 3, 4, 7, 8, 9, 12, 15, 22, 23, 24, 25, 26, 27, 30, 31, 48, 50, 51, 53, 56, 62, 63, 64, 65]


def cwa_roster_ne(snapshot):
    """ICIS-NPDES permit records for Nebraska from the ECHO CWA service (one row per permit / source id), incl. the PermitComponents field
    that flags CAFO permits. Same snapshot-file convention as roster_ne."""
    os.makedirs(RAW, exist_ok=True)
    p = os.path.join(RAW, f'echo_ne_cwa_{snapshot}.csv')
    if not os.path.exists(p):
        d = json.loads(get(BASE + 'cwa_rest_services.get_facilities?output=JSON&p_st=NE').decode('utf-8'))['Results']
        if d.get('Message') != 'Success':
            raise SourceError(0, 'ECHO CWA: ' + str(d.get('Message')))
        b = get(BASE + 'cwa_rest_services.get_download?output=csv&qid=%s&qcolumns=%s' % (d['QueryID'], ','.join(map(str, CWA_COLS))))
        rows = list(csv.DictReader(io.StringIO(b.decode('utf-8-sig'))))
        if len(rows) != int(d['QueryRows']):
            raise SourceError(0, f'ECHO CWA mismatch {len(rows)} vs {d["QueryRows"]}')
        with open(p, 'wb') as f:
            f.write(b)
        atomic_write_text(p.replace('.csv', '.summary.json'), json.dumps(d, indent=1))
    return list(csv.DictReader(io.StringIO(open(p, 'rb').read().decode('utf-8-sig'))))


if __name__ == '__main__':
    rows, snap, summ = roster_ne()
    print(snap, len(rows), summ)
