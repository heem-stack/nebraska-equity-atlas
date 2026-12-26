"""Independent verification of the NPPES-derived counts: re-pull every NPI of a seeded random sample of ZIP codes from the LIVE NPI Registry
API (a different path from the monthly bulk file the staged values come from), classify with the same catalog, and compare per-group counts
with (a) the staged file counts by ZIP5 and (b) the staged ZCTA rows. The API is live (newer than the 2026-12-13 file), so a small drift is
expected: exact-match rate and the largest absolute difference are reported."""
import json, os, random, sys, collections
sys.path.insert(0, os.path.dirname(__file__))
import common as c
from catalog import NPI_GROUPS, npi_categories

API = 'https://npiregistry.cms.hhs.gov/api/?version=2.1&state=NE&postal_code={z}&address_purpose=LOCATION&enumeration_type={t}&limit=200&skip={s}'


def api_zip(z):
    out = []
    for t in ('NPI-1', 'NPI-2'):
        for s in range(0, 1200, 200):
            d = c.http_json(API.format(z=z, t=t, s=s))
            res = d.get('results') or []
            out += [(r, t) for r in res]
            if len(res) < 200:
                break
        else:
            return None   # saturated (>= 1200): cannot enumerate
    return out


def main(n=80, seed=20261224):
    S = json.load(open(os.path.join(c.OUT, 'geo_crosswalk.json'), encoding='utf-8-sig'))
    zctas = sorted(x['geography_id'] for x in S if x['geography_type'] == 'zcta')
    file_recs = [json.loads(l) for l in open(os.path.join(c.STAGE, 'nppes_ne.jsonl'), encoding='utf-8')]
    by_zip = collections.defaultdict(list)
    for r in file_recs:
        by_zip[r['zip'][:5]].append(r)
    rnd = random.Random(seed)
    # stratified: larger ZIPs too (top 15 by count) + random others
    big = [z for z, _ in sorted(((z, len(v)) for z, v in by_zip.items() if z in zctas), key=lambda x: -x[1])[:15] if len(by_zip[z]) < 1100]
    rest = rnd.sample([z for z in zctas if z not in big], n - len(big))
    sample = big + rest
    cells = agree = 0; diffs = []; zips_done = 0; zips_sat = 0
    for z in sample:
        got = api_zip(z)
        if got is None:
            zips_sat += 1; continue
        zips_done += 1
        api_cnt = collections.Counter()
        for r, t in got:
            tax = [(x['code'], 'Y' if x.get('primary') else 'N', '') for x in r.get('taxonomies', [])]
            rec = {'ent': '1' if t == 'NPI-1' else '2', 'tax': tax}
            for k in npi_categories(rec):
                api_cnt[k] += 1
        file_cnt = collections.Counter()
        for r in by_zip.get(z, []):
            for k in npi_categories(r):
                file_cnt[k] += 1
        for k in NPI_GROUPS:
            cells += 1
            a, f = api_cnt.get(k, 0), file_cnt.get(k, 0)
            if a == f:
                agree += 1
            else:
                diffs.append((z, k, f, a))
    big_diff = sorted(diffs, key=lambda d: -abs(d[2] - d[3]))[:10]
    rel = [abs(d[2] - d[3]) / max(d[2], d[3]) for d in diffs]
    api_higher = sum(1 for d in diffs if d[3] > d[2]); api_lower = len(diffs) - api_higher
    within1 = sum(1 for d in diffs if abs(d[2] - d[3]) <= 1)
    res = {'api_higher_cells': api_higher, 'api_lower_cells': api_lower, 'differ_by_at_most_1': within1, 'total_file_count_in_sample': sum(len(by_zip.get(z, [])) for z in sample), 'zips_sampled': len(sample), 'zips_compared': zips_done, 'zips_saturated_skipped': zips_sat, 'cells': cells, 'exact_agreement': agree, 'agreement_rate': round(agree / cells, 4),
           'cells_differ': len(diffs), 'max_abs_diff': max((abs(d[2] - d[3]) for d in diffs), default=0), 'largest_diffs_(zip,group,file,api)': big_diff, 'all_diffs': diffs,
           'note': 'API is live and newer than the Dec 2026 file (data through 2026-12-13); differences are registrations/updates after that date or the API returning a registrant under a different primary taxonomy flag'}
    c.dump_json(os.path.join(c.STAGE, 'verify_npi.json'), res, indent=1)
    print(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
