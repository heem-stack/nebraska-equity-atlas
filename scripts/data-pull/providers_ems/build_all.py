"""Orchestrates the providers-ems staging build: runs every builder, writes public/data/geo_indicators_providers_ems_*.json (ONLY writer),
the manifest and the registry metadata under scripts/data-pull/manifests/, and a build report (row counts, KB estimate)."""
import json, os, sys, gzip, collections, datetime
sys.path.insert(0, os.path.dirname(__file__))
import common as c
import framework as F
import build_npi, build_fac, build_hpsa, build_cbp, build_access, build_hist

LOC_PATH = os.path.join(c.STAGE, 'located.json')


def main(write=True):
    G = F.Geo()
    loc = json.load(open(LOC_PATH, encoding='utf-8'))['addr']
    recs, cnt, assigned, meth, G, npi_geo = build_npi.build()
    # ambulance organisations (NPPES) as access points: ground/air ambulance NPI-2 + Medicare suppliers (added in build_fac)
    recs_by_npi = {n: a for n, a in assigned.items()}
    pts, fac_extra = build_fac.build(G, loc, npi_geo, recs_by_npi)
    amb = {(round(a['lat'], 4), round(a['lon'], 4)): a for n, a in assigned.items() if 'org_ambulance' in a['cats'] and a.get('lon') is not None}
    pts['ambulance'] = [{'lat': k[0], 'lon': k[1]} for k in amb] + [p for p in pts['ambulance'] if p.get('lon') is not None]
    hp = build_hpsa.build(G)
    cb = build_cbp.build(G)
    ac = build_access.build(G, pts)
    hist = build_hist.build(G)
    report = {'npi_geo_methods': dict(meth), 'facilities': fac_extra, 'hpsa': hp, 'cbp': cb, 'access': ac, 'history': hist, 'built_at': c.pulled_at()}
    files = {}
    for stem, rows in F.ROWS.items():
        # split any file above 25 MB of JSON by level is not needed at this size; check size below
        files[stem] = rows
    if write:
        manifest = {'domain': 'providers_ems', 'pulled_at': c.pulled_at(), 'topic': 'Licensed providers, health facilities, shortage areas and EMS (supply and access measures)', 'files': {}}
        for stem, allrows in files.items():
            fn = stem + '.json'
            # shard-budget option 3 (stat-datawriter): rows with no value that the source or our small-number rule suppressed stay out of the geography shard and go,
            # byte for byte, to <file>_suppressed.json (same rule as scripts/data-pull/wiring/split-suppressed.mjs isSuppressedOnly); every row is kept in one of the two files
            sup = [r for r in allrows if r['value'] is None and (r['suppressed'] or r.get('suppression_reason'))]
            rows = [r for r in allrows if not (r['value'] is None and (r['suppressed'] or r.get('suppression_reason')))]
            if sup:
                c.dump_json(os.path.join(c.OUT, stem + '_suppressed.json'), sup, ensure_ascii=False, separators=(',', ':'))
            c.dump_json(os.path.join(c.OUT, fn), rows, ensure_ascii=False, separators=(',', ':'))
            ids = sorted({r['indicator_id'] for r in rows})
            lv = collections.Counter(r['geography_level'] for r in rows)
            races = sorted({r['race_group'] for r in rows}); yrs = sorted({r['year'] for r in rows})
            manifest['files'][fn] = {'rows': len(rows), 'suppressed_companion_rows': len(sup), 'indicators': len(ids), 'levels': dict(lv), 'races': races, 'years': [yrs[0], yrs[-1]],
                                     'bytes': os.path.getsize(os.path.join(c.OUT, fn)), 'gzip_bytes': len(gzip.compress(json.dumps(rows, separators=(',', ':')).encode()))}
        for ind, m in F.META.items():
            m['files'] = [fn for fn, rows in ((s + '.json', r) for s, r in files.items()) if any(x['indicator_id'] == ind for x in rows[:0])] or [s + '.json' for s, r in files.items() if ind in {x['indicator_id'] for x in r}]
        c.dump_json(os.path.join(c.MANIFEST_DIR, 'providers_ems.json'), manifest, indent=1)
        c.dump_json(os.path.join(c.MANIFEST_DIR, 'providers_ems_indicator_metadata.json'), F.META, indent=1)
        report['manifest'] = manifest['files']
    c.dump_json(os.path.join(c.STAGE, 'build_report.json'), report, indent=1, default=str)
    report['rows_per_file'] = {k: len(v) for k, v in F.ROWS.items()}
    report['indicators'] = len(F.META)
    print(json.dumps(report, indent=1, default=str)[:6000])
    return report


if __name__ == '__main__':
    main(write='--dry' not in sys.argv)
