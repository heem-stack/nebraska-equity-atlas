"""Third independent path for the SDWIS roster: the ECHO Safe Drinking Water REST service (echodata.epa.gov, no key).
get_systems(p_st=NE) -> query id -> get_qid pages. Saved as <scratch>/water/echo_ws_systems.json (list of WaterSystems dicts)."""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from common import SCRATCH, atomic_write_text, http_bytes  # noqa: E402

B = 'https://echodata.epa.gov/echo/sdw_rest_services'
OUT = os.path.join(SCRATCH, 'water', 'echo_ws_systems.json')


def main():
    if os.path.exists(OUT):
        return
    q = json.loads(http_bytes(f'{B}.get_systems?output=JSON&p_st=NE&responseset=5&qcolumns=1', interval=8.0))['Results']
    qid, n = q['QueryID'], int(q['QueryRows'])
    rows, pg = [], 1
    while len(rows) < n:
        d = json.loads(http_bytes(f'{B}.get_qid?output=JSON&qid={qid}&pageno={pg}&pagesize=100', interval=8.0))['Results']
        got = d.get('WaterSystems') or []
        if not got:
            break
        rows += got
        pg += 1
    atomic_write_text(OUT, json.dumps(rows))
    print(len(rows), 'of', n)


if __name__ == '__main__':
    main()
