"""Download (cached, key-free) the TRI Basic Data CSV for Nebraska, every reporting year 1987..latest (Envirofacts file service)."""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from common import http_bytes, SourceError  # noqa: E402

URL = 'https://data.epa.gov/efservice/downloads/tri/mv_tri_basic_download/{y}_NE/csv'


def ok(b):
    return b[:8] == b'"1. YEAR' or b[:7] == b'1. YEAR'


def fetch_all(first=1987, last=2030):
    out = {}
    for y in range(first, last + 1):
        try:
            b = http_bytes(URL.format(y=y), valid=ok, retries=2)
        except SourceError as e:
            if e.code in (400, 404):
                break
            raise
        out[y] = b
    return out


if __name__ == '__main__':
    d = fetch_all()
    print(len(d), 'years', min(d), max(d), sum(len(v) for v in d.values()), 'bytes')
