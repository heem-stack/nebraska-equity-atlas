"""Independent verification of the staged LODES rows (different code path: csv + gzip + a block->geography dict, no pandas, no shared aggregator).
1. Seeded random sample (default 700 cells, stratified over staged files) of staged cells re-derived from the raw cached LODES8 files and compared exactly.
2. Revision check: the EXISTING site files (county 2015-2024, all counties x races x ids x years) recomputed from the current LODES8 release and compared.
Writes fix-reports\\topic-workforce-jobs-lehd-verify-lodes.json. Usage: python verify_lodes.py [--n 700] [--seed 20261224]"""
import argparse, collections, csv, glob, gzip, json, os, random, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C
from lodes_build import RACES, SEG_DEF, CNS, CD, CS, KIND

SEG_BY_BAND = {(dim, band): seg for seg, (dim, band) in SEG_DEF.items()}
REV = {}
for code, name in {**CNS, **CD, **CS}.items():
    REV[name] = code


def spec(r):
    """staged row -> (kind rac|wac, segment code, column)"""
    i = r['indicator_id']
    if i == 'lodes_jobs_by_residence': return 'rac', 'S000', RACES[r['race_group']]
    if i == 'lodes_jobs_by_workplace': return 'wac', 'S000', RACES[r['race_group']]
    kind = 'rac' if i.startswith('lodes_res_') else 'wac'
    if i.endswith('_and_race'):
        dim = i.split('_jobs_by_')[1][:-len('_and_race')]
        return kind, SEG_BY_BAND[(dim, r['measure'])], RACES[r['race_group']]
    return kind, 'S000', REV[r['measure']]


def load_xwalk():
    d = {}
    with gzip.open(C.shared_path('lehd-lodes8-ne', 'all', 'ne_xwalk.csv.gz'), 'rt', encoding='utf-8') as fh:
        for r in csv.DictReader(fh):
            d[r['tabblk2020']] = (r['cty'], r['trct'], r['zcta'], r['stplc'])
    return d


def geokey(r):
    lv = r['geo_type']
    return (lv, '31' if lv == 'state' else r.get('place_fips', r['geography_id']) if lv == 'place' else r['geography_id'])


def recompute(targets, xw):
    """targets: list of (row, (kind, seg, col)). Returns {id(row): recomputed}"""
    byfile = collections.defaultdict(list)
    for r, (kind, seg, col) in targets:
        byfile[(kind, seg, r['year'])].append((r, col))
    out = {}
    idx = {'county': 0, 'tract': 1, 'zcta': 2, 'place': 3}
    for (kind, seg, y), items in byfile.items():
        p = C.shared_path('lehd-lodes8-ne', y, f'ne_{kind}_{seg}_JT00_{y}.csv.gz')
        need = {(geokey(r), col) for r, col in items}
        cols = {c for _, c in need}
        acc = collections.defaultdict(float)
        want = collections.defaultdict(set)
        for (lv, g), c in need:
            want[lv].add(g)
        with gzip.open(p, 'rt', encoding='utf-8') as fh:
            rd = csv.DictReader(fh)
            key = 'h_geocode' if kind == 'rac' else 'w_geocode'
            for row in rd:
                b = row[key]; x = xw.get(b)
                if x is None: continue
                for lv, gs in want.items():
                    g = '31' if lv == 'state' else x[idx[lv]]
                    if lv == 'state' or g in gs:
                        for c in cols:
                            acc[((lv, g), c)] += int(row[c])
        for r, col in items:
            out[id(r)] = acc.get((geokey(r), col), 0.0)
    return out


def main(n, seed):
    rnd = random.Random(seed)
    xw = load_xwalk()
    files = sorted(glob.glob(os.path.join(C.OUT, 'geo_indicators_workforce_lehd_lodes_*.json')))
    pool = []
    for f in files:
        rows = [r for r in json.load(open(f, encoding='utf-8')) if r['value'] is not None]
        k = max(8, round(n * len(rows) / 1)) if False else None
        pool.append((os.path.basename(f), rows))
    tot = sum(len(r) for _, r in pool)
    sample = []
    for fn, rows in pool:
        take = min(len(rows), max(6, round(n * len(rows) / tot)))
        sample += [(fn, r) for r in rnd.sample(rows, take)]
    rec = recompute([(r, spec(r)) for _, r in sample], xw)
    bad = [(fn, r['indicator_id'], r['geo_type'], r['geography_id'], r['race_group'], r['year'], r.get('measure'), r['value'], rec[id(r)]) for fn, r in sample if abs(rec[id(r)] - r['value']) > 0.5]
    res = {'sample': len(sample), 'files': len(pool), 'disagree': len(bad), 'agreement': round(100 * (len(sample) - len(bad)) / len(sample), 3), 'disagreements': bad[:50], 'seed': seed}
    # revision check against the existing site file (county 2015-2024)
    ex = json.load(open(os.path.join(C.OUT, 'geo_indicators_workforce_lodes_county_2015_2024.json'), encoding='utf-8'))
    ex = [r for r in ex if r['value'] is not None]
    sub = rnd.sample(ex, min(len(ex), 1500))
    rec2 = recompute([(r, spec(r)) for r in sub], xw)
    diffs = [(r['indicator_id'], r['geography_id'], r['race_group'], r['year'], r['value'], rec2[id(r)]) for r in sub if abs(rec2[id(r)] - r['value']) > 0.5]
    res['existing_county_revision_check'] = {'cells': len(sub), 'differ': len(diffs), 'agreement': round(100 * (len(sub) - len(diffs)) / len(sub), 3),
                                              'by_year': dict(collections.Counter(d[3] for d in diffs)), 'examples': diffs[:12]}
    out = os.path.join(C.SCRATCH, 'verify_lodes.json')
    json.dump(res, open(out, 'w'), indent=1)
    print(json.dumps({k: v for k, v in res.items() if k != 'disagreements'}, indent=1)[:2500])
    return res


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--n', type=int, default=700); ap.add_argument('--seed', type=int, default=20261224); a = ap.parse_args()
    main(a.n, a.seed)
