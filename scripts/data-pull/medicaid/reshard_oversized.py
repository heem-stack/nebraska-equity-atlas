"""One-off: re-shard the three oversized ACS suppressed-cell files by year (Cloudflare Pages: 25 MiB per file) without a re-pull.

The old files are  geo_indicators_health_insurance_acs5_suppressed_{place,zcta}_2010_2024  and  ..._acs5_legacy18_suppressed_2012_2016 : generator-emitted files that
hold ONLY suppressed cells (value null + suppression_reason), which stat-datawriter's split-suppressed.mjs moved byte for byte into <name>_suppressed.json
(64.5 / 40.1 / 59.2 MB). Rows are conserved: this reads the companion (and the main file, if it still has rows), writes <name>_<year>.json parts with
common.write_rows_capped, verifies the row multiset is unchanged, and only then removes the old main + companion.

  python -I -X utf8 reshard_oversized.py --dry   # writes the parts to the scratch dir only, prints sizes and the conservation check (no change to public/data)
  python -I -X utf8 reshard_oversized.py         # real run (take fix-reports/heavy.lock first)
"""
import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import common as c  # noqa: E402

# NOTE: the file names listed in SETS are HISTORICAL. They are the old combined files this one-off reshard
# read and then replaced with per-year files (acs5 suppressed place/zcta/legacy18 -> ..._{year}.json,
# justice census_gq place/zcta -> ..._{2010,2020}.json). The old names no longer exist in public/data and
# must not be regenerated; the generators (common.write_rows_capped, justice 07/07d) now write the new names.
SETS = {
    'suppressed': ['geo_indicators_health_insurance_acs5_suppressed_place_2010_2024.json',
                   'geo_indicators_health_insurance_acs5_suppressed_zcta_2010_2024.json',
                   'geo_indicators_health_insurance_acs5_legacy18_suppressed_2012_2016.json'],
    # decennial group quarters (census years 2010 and 2020 in one file): 29.9 MB and 28.1 MB -> one file per census year (justice generators 07/07d now write them that way)
    'justice': ['geo_indicators_criminal_justice_census_gq_place_2010_2020.json',
                'geo_indicators_criminal_justice_census_gq_zcta_2010_2020.json'],
}


def rows_of(path):
    if not os.path.exists(path):
        return []
    j = json.load(open(path, encoding='utf-8-sig'))
    return j if isinstance(j, list) else next(v for v in j.values() if isinstance(v, list))


def key(r):
    return (r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], r['year'])


def main():
    dry = '--dry' in sys.argv
    which = sys.argv[sys.argv.index('--set') + 1] if '--set' in sys.argv else 'suppressed'
    BASES = SETS[which]
    dry_dir = os.path.join(c.SCRATCH, 'reshard_dry') if dry else None
    total_in = total_out = 0
    for fname in BASES:
        main_p = os.path.join(c.OUT, fname)
        comp_p = os.path.join(c.OUT, fname[:-5] + '_suppressed.json')
        rows = rows_of(main_p) + rows_of(comp_p)
        uniq = rows
        if which == 'suppressed':  # companion and main never overlap after the split: a repeated cell here would be a bug, so fail instead of dropping it
            if len({key(r) for r in rows}) != len(rows):
                raise SystemExit('duplicate cell keys in ' + fname)
        wrote = c.write_rows_capped(c.OUT, fname, uniq, dry_dir=dry_dir)
        back = []
        for wf, wn, wb in wrote:
            back += rows_of(os.path.join(dry_dir or c.OUT, wf))
        ok = len(back) == len(uniq) and collections.Counter(json.dumps(r, sort_keys=True) for r in back) == collections.Counter(json.dumps(r, sort_keys=True) for r in uniq)
        print(fname, 'rows', len(uniq), '->', [(wf, wn, round(wb / 1048576, 1)) for wf, wn, wb in wrote], 'conserved', ok, 'max MiB', round(max(w[2] for w in wrote) / 1048576, 2))
        if not ok:
            raise SystemExit('row conservation failed for ' + fname)
        total_in += len(uniq)
        total_out += len(back)
    print('total rows in', total_in, 'out', total_out, 'dry' if dry else 'written')


if __name__ == '__main__':
    main()
