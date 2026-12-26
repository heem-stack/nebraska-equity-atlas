"""Stream the EPA ECHO SDWA bulk download (SDWA_latest_downloads.zip, public domain US government data) and keep only the
Nebraska rows of each table, written as plain CSV under <scratch>/water/ne/. The zip is untrusted data: it is only PARSED
(zipfile + csv), never executed or extracted to disk wholesale.

Nebraska rows = PWSID starting with 'NE' (state-primacy systems and the tribal systems EPA Region 7 lists under NE), plus, for
SDWA_GEOGRAPHIC_AREAS only, rows of any system whose STATE_SERVED is NE (out-of-state systems serving Nebraska).

Usage: python -I scripts/data-pull/environment/water_sdwa_extract.py
"""
import csv
import io
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH  # noqa: E402

ZIP = os.path.join(SCRATCH, 'water', 'SDWA_latest_downloads.zip')
OUTD = os.path.join(SCRATCH, 'water', 'ne')
TABLES = ['SDWA_PUB_WATER_SYSTEMS', 'SDWA_GEOGRAPHIC_AREAS', 'SDWA_SERVICE_AREAS', 'SDWA_FACILITIES', 'SDWA_LCR_SAMPLES',
          'SDWA_VIOLATIONS_ENFORCEMENT', 'SDWA_EVENTS_MILESTONES', 'SDWA_PN_VIOLATION_ASSOC', 'SDWA_REF_CODE_VALUES', 'SDWA_REF_ANSI_AREAS']


def main():
    os.makedirs(OUTD, exist_ok=True)
    z = zipfile.ZipFile(ZIP)
    for t in TABLES:
        out = os.path.join(OUTD, t + '.csv')
        if os.path.exists(out):
            print('have', t)
            continue
        n = kept = 0
        with z.open(t + '.csv') as raw:
            f = io.TextIOWrapper(raw, encoding='utf-8-sig', errors='replace', newline='')
            rd = csv.reader(f)
            hdr = next(rd)
            state_idx = hdr.index('STATE_SERVED') if 'STATE_SERVED' in hdr else None
            pw = hdr.index('PWSID') if 'PWSID' in hdr else None
            tmp = out + '.part'
            with open(tmp, 'w', encoding='utf-8', newline='') as g:
                w = csv.writer(g, lineterminator='\n')
                w.writerow(hdr)
                for r in rd:
                    n += 1
                    if pw is None:
                        w.writerow(r)
                        kept += 1
                        continue
                    if len(r) <= pw:
                        continue
                    if r[pw].startswith('NE') or (state_idx is not None and len(r) > state_idx and r[state_idx] == 'NE'):
                        w.writerow(r)
                        kept += 1
            os.replace(tmp, out)
        print(t, 'rows read', n, 'kept', kept, flush=True)


if __name__ == '__main__':
    main()
