"""Independent second path for SDWIS verification: the EPA Envirofacts REST API (https://data.epa.gov/efservice, no key) tables for
Nebraska (PWSID begins with NE), saved as JSON under <scratch>/water/envirofacts/<TABLE>.json. Different endpoint, different
field names and a different parser from the ECHO bulk CSVs used by pull_water_sdwa.py. <= 4 requests/s via common.http_bytes (cached)."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, atomic_write_text, http_bytes  # noqa: E402

B = 'https://data.epa.gov/efservice'
OUTD = os.path.join(SCRATCH, 'water', 'envirofacts')
TABLES = ['WATER_SYSTEM', 'GEOGRAPHIC_AREA', 'VIOLATION', 'LCR_SAMPLE', 'LCR_SAMPLE_RESULT', 'ENFORCEMENT_ACTION', 'SERVICE_AREA']
PAGE = 1000


def fetch(t):
    n = json.loads(http_bytes(f'{B}/{t}/PWSID/BEGINNING/NE/COUNT/JSON'))[0]['TOTALQUERYRESULTS']
    rows = []

    def page(a, b):  # inclusive row range; on a server error split the range in two
        try:
            return json.loads(http_bytes(f'{B}/{t}/PWSID/BEGINNING/NE/rows/{a}:{b}/JSON', retries=3))
        except Exception:
            if a == b:
                raise
            m = (a + b) // 2
            return page(a, m) + page(m + 1, b)
    for a in range(0, n, PAGE):
        rows += page(a, min(a + PAGE, n) - 1)
    assert len(rows) == n, (t, len(rows), n)
    return rows


def main():
    os.makedirs(OUTD, exist_ok=True)
    for t in TABLES:
        p = os.path.join(OUTD, t + '.json')
        if os.path.exists(p):
            continue
        rows = fetch(t)
        atomic_write_text(p, json.dumps(rows))
        print(t, len(rows), flush=True)


if __name__ == '__main__':
    main()
