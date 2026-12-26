"""
Recompute check for public/data/equity_gap_by_zcta.json from the ZCTA source shards (session stat-disparity).

Finding this script documents: the file is NOT an equity-gap (disparity) statistic. Its own commit (505a8ff) calls it "Black population
percentile rank scores 0-100 per ZCTA" and components/nebraska-map.tsx labels it "0=low, 100=high Black population concentration". No
generator exists in the repository and the published numbers cannot be reproduced from the current shards (different ACS vintage / method).

This script (read-only on public/data) recomputes the closest definition that fits (percent rank of the 2024 ACS B01001 Black share
of total population across all 582 published ZCTAs) and writes a per-ZCTA mismatch ledger CSV. It never writes public/data.

Run:  py -3 -I scripts/audits/disparity-verify/zcta-gap-recompute.py [out.csv]
"""
import csv, glob, json, os, sys
import numpy as np
from scipy.stats import rankdata, spearmanr

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
pub = json.load(open(os.path.join(ROOT, 'public', 'data', 'equity_gap_by_zcta.json'), encoding='utf-8'))
YEAR = 2024
pop = {}
for f in glob.glob(os.path.join(ROOT, 'public', 'data', 'geo_shards', 'zcta', '*.json')):
    s = json.load(open(f, encoding='utf-8'))
    for row in s['rows']:
        i, ri, y, v = row[0], row[1], row[2], row[3]
        if s['ind'][i][0] == 'acs5_b01001_population' and y == YEAR and isinstance(v, (int, float)):
            pop.setdefault(s['id'], {})[s['race'][ri][0]] = v
zs = sorted(pub)
black = np.array([pop.get(z, {}).get('black', np.nan) for z in zs], float)
total = np.array([pop.get(z, {}).get('all', np.nan) for z in zs], float)
share = np.where(total > 0, black / total, np.nan)
x = np.nan_to_num(share, nan=0.0)
rec = np.round(100 * rankdata(x, method='average') / len(x))
published = np.array([pub[z] for z in zs], float)
rec_out = np.where(black > 0, rec, 0)
nz = published > 0
rho = spearmanr(share[nz & ~np.isnan(share)], published[nz & ~np.isnan(share)]).statistic
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'zcta-gap-ledger.csv')
with open(out, 'w', newline='', encoding='utf-8') as fh:
    w = csv.writer(fh)
    w.writerow(['zcta', 'published', f'black_pop_{YEAR}', f'total_pop_{YEAR}', 'black_share', 'recomputed_percent_rank', 'diff', 'flag'])
    for z, p, b, t, s_, r in zip(zs, published, black, total, share, rec_out):
        flag = []
        if p == 0 and b > 0: flag.append('published_zero_but_black_population_present')
        if p > 0 and (np.isnan(b) or b == 0): flag.append('published_positive_but_no_black_population')
        if abs(p - r) > 0: flag.append('differs_from_recompute')
        w.writerow([z, int(p), '' if np.isnan(b) else int(b), '' if np.isnan(t) else int(t), '' if np.isnan(s_) else round(float(s_), 6), int(r), int(p - r), ';'.join(flag)])
print(json.dumps(dict(
    zctas=len(zs), published_zero=int((published == 0).sum()), published_positive=int(nz.sum()),
    exact_matches_among_positive=int(((published == rec_out) & nz).sum()),
    spearman_published_vs_black_share=round(float(rho), 4),
    published_zero_but_black_population_present=int(((published == 0) & (black > 0)).sum()),
    published_positive_but_no_black_population=int(((published > 0) & ((black == 0) | np.isnan(black))).sum()),
    max_abs_diff_positive=int(np.abs(published - rec_out)[nz].max()),
), indent=1))
