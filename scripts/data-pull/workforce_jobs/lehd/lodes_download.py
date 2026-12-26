"""Download the public LODES8 Nebraska files (keyless) into the cache: xwalk, RAC and WAC for the S000 (all jobs) segment and the age (SA01-03),
earnings (SE01-03) and industry-class (SI01-03) segments, job type JT00 (all jobs), every year the source publishes 2010-2024.
One file every 2 seconds (shared politeness budget with the QWI pull). Resumable."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

BASE = 'https://lehd.ces.census.gov/data/lodes/LODES8/ne'
SEGS = ['S000', 'SA01', 'SA02', 'SA03', 'SE01', 'SE02', 'SE03', 'SI01', 'SI02', 'SI03']
YEARS = range(2010, 2025)
if __name__ == '__main__':
    C.MIN_INTERVAL = 2.0
    C.public_file(f'{BASE}/ne_xwalk.csv.gz', 'ne_xwalk.csv.gz', shared=('lehd-lodes8-ne', 'all'))
    C.public_file(f'{BASE}/version.txt', 'ne_version.txt', shared=('lehd-lodes8-ne', 'all'))
    missing = []
    for y in YEARS:
        for kind in ('rac', 'wac'):
            for s in SEGS:
                name = f'ne_{kind}_{s}_JT00_{y}.csv.gz'
                p = C.public_file(f'{BASE}/{kind}/{name}', name, shared=('lehd-lodes8-ne', y))
                if p is None:
                    missing.append(name)
        print('year', y, 'done', file=sys.stderr, flush=True)
    open(os.path.join(C.SCRATCH, 'lodes_missing.txt'), 'w').write('\n'.join(missing))
    print('missing', missing, file=sys.stderr)
