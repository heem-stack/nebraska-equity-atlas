"""Row and KB cost of the staged data per geography shard, using the measured gzip bytes/row of the runbook (state 7.1, county 7.5, place 8.4, zcta 9.0, tract ~9)
and a direct gzip of this topic's rows per geography as a cross-check."""
import collections, glob, gzip, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import common as c
BPR = {'state': 7.1, 'county': 7.5, 'place': 8.4, 'zcta': 9.0, 'tract': 9.0}
per = collections.defaultdict(list)
for f in glob.glob(os.path.join(c.OUT, 'geo_indicators_providers_ems_*.json')):
    for r in json.load(open(f, encoding='utf-8')):
        per[(r['geography_level'], r['geography_id'])].append(r)
out = {}
for lvl in ('state', 'county', 'place', 'zcta', 'tract'):
    sizes = {g: len(v) for (l, g), v in per.items() if l == lvl}
    top = max(sizes, key=sizes.get)
    out[lvl] = {'geographies': len(sizes), 'rows_total': sum(sizes.values()), 'rows_per_geo_median': sorted(sizes.values())[len(sizes) // 2], 'rows_max': sizes[top], 'rows_max_geo': top,
                'est_KB_max_geo': round(sizes[top] * BPR[lvl] / 1024, 1), 'est_KB_median_geo': round(sorted(sizes.values())[len(sizes) // 2] * BPR[lvl] / 1024, 1)}
    # direct gzip of the max geography's rows minus the heavy repeated labels is not comparable to the shard format; report the compact [id,value,year,race] size instead
    rows = per[(lvl, top)]
    compact = json.dumps([[r['indicator_id'], r['value'], r['year'], r['race_group']] for r in rows], separators=(',', ':')).encode()
    out[lvl]['compact_gzip_KB_max_geo'] = round(len(gzip.compress(compact)) / 1024, 1)
print(json.dumps(out, indent=1))
c.dump_json(os.path.join(c.STAGE, 'shard_cost.json'), out, indent=1)
