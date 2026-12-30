"""Fix-engine key file for the ZIP-level provider establishment counts of 2010 and 2011 (Wave 1D, 2026-12-28).

The Census ZIP Code Business Patterns detail files for 2010 and 2011 publish 6-digit and 2-digit NAICS rows only, so the 3- and 4-digit series
nea_prov_cbp_<naics>_establishments were written as 0 for every ZIP (2,536 cells were non-zero at the origin). This script re-derives every cell of the
10 prefix series x 2010-2011 x every ZCTA of the served file from the CACHED ZBP zips (no download) with the same code the generator now uses
(pull_zbp.year_counts), and writes scripts/data-quality/fix-keys/cbp-zip-2010-2011-corrections.json. Rule rows F619-F628 in fixes.json apply it.

    py -I scripts/data-pull/providers_ems/build_zbp_prefix_corrections.py [--write]

Reads (never writes) public/data/geo_indicators_providers_ems_cbp_zcta_2010_2017.json. Without --write it only prints the counts.
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pull_zbp import year_counts

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
SERVED = os.path.join(ROOT, 'public', 'data', 'geo_indicators_providers_ems_cbp_zcta_2010_2017.json')
OUT = os.path.join(ROOT, 'scripts', 'data-quality', 'fix-keys', 'cbp-zip-2010-2011-corrections.json')
PREFIX = ['621', '6211', '6212', '6213', '6214', '6215', '6216', '622', '623', '6231']
FLAG = 'zbp_6digit_sum'


def main():
    d = json.load(open(SERVED, encoding='utf-8'))
    rows = d if isinstance(d, list) else d.get('rows') or d.get('data')
    ids = {f'nea_prov_cbp_{n}_establishments': n for n in PREFIX}
    zctas = sorted({r['geography_id'] for r in rows if r['indicator_id'] in ids})
    served = {(r['indicator_id'], r['geography_id'], r['year']): r for r in rows if r['indicator_id'] in ids and r['year'] in (2010, 2011)}
    out, changed, zero, notpub = [], 0, 0, 0
    for y in (2010, 2011):
        cnt, name = year_counts(y, allow_download=False)
        assert cnt.get('_derived'), f'{y}: expected a year file without 3-5 digit rows ({name})'
        bad = cnt.get('_not_published', {})
        for ind, n in ids.items():
            for z in zctas:
                cur = served[(ind, z, y)]
                if z in set(bad.get(n, [])):
                    out.append([ind, 'zcta', z, 'all', str(y), '', {'value': None, 'suppressed': True, 'suppression_reason': 'not_available', 'quality_flag': FLAG}]); notpub += 1
                    continue
                v = cnt[n].get(z, 0)
                out.append([ind, 'zcta', z, 'all', str(y), '', {'value': v, 'quality_flag': FLAG}])
                if cur['value'] != v: changed += 1
                else: zero += 1
    print(f'{len(zctas)} ZCTAs, {len(out)} cells: {changed} change value (served -> derived), {zero} keep their value (flag only), {notpub} not published')
    if '--write' in sys.argv:
        doc = {'_doc': 'Wave 1D: ZIP-level provider establishment counts nea_prov_cbp_<naics>_establishments, 2010 and 2011, 3- and 4-digit NAICS. Value = sum of the 6-digit ZIP Code Business Patterns rows under the code (the 2010 and 2011 detail files publish 6-digit and 2-digit rows only); the sum is accepted only where the sector rows add up to the 2-digit row, else the cell is not published. Row = [indicator_id, level, geo id, race, year, measure, {fields to set}]. Built by providers_ems/build_zbp_prefix_corrections.py from the cached zbp10detail.zip and zbp11detail.zip.', 'rows': out}
        with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(doc, separators=(',', ':')))
        print('wrote', OUT)


if __name__ == '__main__':
    main()
