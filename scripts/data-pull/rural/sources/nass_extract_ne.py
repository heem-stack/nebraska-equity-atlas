#!/usr/bin/env python
"""Streams the open NASS Quick Stats Census-of-Agriculture bulk files and keeps the Nebraska rows (STATE_ALPHA == NE) as TSV in the key-free cache.
   python nass_extract_ne.py 2012 2007 [2017 2022]   (raw .txt.gz downloaded from https://www.nass.usda.gov/sites/default/files/datasets/qs.census<year>.txt.gz)"""
import gzip, sys, os, urllib.request
SRC = os.environ.get('RURAL_CACHE', 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data') + '/raw/src'
for y in sys.argv[1:]:
    gz = f'{SRC}/qs.census{y}.txt.gz'
    if not os.path.exists(gz):
        urllib.request.urlretrieve(f'https://www.nass.usda.gov/sites/default/files/datasets/qs.census{y}.txt.gz', gz)
    n = k = 0
    with gzip.open(gz, 'rt', encoding='utf-8', newline='') as f, open(f'{SRC}/nass_ne_{y}.tsv', 'w', encoding='utf-8', newline='') as o:
        hdr = f.readline(); o.write(hdr)
        si = hdr.rstrip('\r\n').split('\t').index('STATE_ALPHA')
        for line in f:
            n += 1
            if line.split('\t', si + 1)[si] == 'NE': o.write(line); k += 1
    print(y, 'rows', n, 'NE rows', k)
