"""CRDC 2021-22 non-binary column (wave3c decision E1, 2026-12-29): build the fix-engine corrections for the cells of the discipline family
(22 ids nea_edu_crdc_<measure>_<count|pct>, year label 2022) that were generated from male + female only.

The 2021-22 files add a non-binary column (SCH_ENR_<race>_X, SCH_DISCWODIS_*_X ...). Two Osmond schools report non-binary students, so every cell of the units that
contain them had a denominator one or two students too small (e.g. in-school suspension share 3.53 = 6/170 instead of 6/172 = 3.49).
Generators now include X (justice/21_crdc_discipline.py patched on 2026-12-29 for state + county; education/crdc_extend.py and crdc/crdc_core.py already did).

This script does NOT regenerate the served files. It reads the generators' staged output and compares it with the served rows:
  1. python scripts/data-pull/education/crdc_extend.py <stage_dir> 2022                              -> <stage_dir>/crdc_place_2022.json, crdc_zcta_2022.json
  2. CRDC_DRY_RUN_DIR=<county_dir> python scripts/data-pull/justice/21_crdc_discipline.py            -> <county_dir>/geo_indicators_education_crdc_discipline_county_2018_2022.json
  3. python scripts/data-pull/education/build_crdc_2022_nonbinary_corrections.py <stage_dir> <county_dir> <report_csv>
and writes scripts/data-quality/fix-keys/crdc-2022-nonbinary-corrections.json (rows [indicator_id, level, geo id, race, year, measure, {fields}], the format of
apply_corrections in fixes.json), plus a per-cell before/after CSV. Only fields that differ are set. Corporal punishment is excluded on purpose: the staged output
also applies the 2023-24 skip rule to it (decision E3, not taken). A cell whose suppression state would change is reported and never written.
"""
import sys, json, csv, collections
from pathlib import Path
ROOT = Path(__file__).resolve().parents[3]
D = ROOT / 'public' / 'data'
STAGE, COUNTY, REPORT = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
FIELDS = ['value', 'numerator', 'denominator', 'suppressed', 'suppression_reason', 'raw_value_suppressed', 'quality_flag']
EXCLUDE = ('nea_edu_crdc_corporal_punishment_',)
SERVED = {
    'place': ['geo_indicators_education_crdc_discipline_place_2022.json', 'geo_indicators_education_crdc_discipline_place_2022_suppressed.json'],
    'zcta': ['geo_indicators_education_crdc_discipline_zcta_2022.json', 'geo_indicators_education_crdc_discipline_zcta_2022_suppressed.json'],
    'county': ['geo_indicators_education_crdc_discipline_county_2018_2022.json', 'geo_indicators_education_crdc_discipline_county_2018_2022_suppressed.json'],
}
NEW = {'place': STAGE / 'crdc_place_2022.json', 'zcta': STAGE / 'crdc_zcta_2022.json', 'county': COUNTY / 'geo_indicators_education_crdc_discipline_county_2018_2022.json'}
load = lambda p: json.loads(Path(p).read_text(encoding='utf-8-sig'))
key = lambda r: (r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], r['year'])
out_rows = []; rep = []; flips = []; per_file = collections.Counter(); unmatched = []
for grp in ('place', 'zcta', 'county'):
    served = {}
    for f in SERVED[grp]:
        for r in load(D / f):
            if r['year'] == 2022:
                served[key(r)] = (f, r)
    for r in load(NEW[grp]):
        if r['year'] != 2022 or r['indicator_id'].startswith(EXCLUDE):
            continue
        s = served.get(key(r))
        if s is None:
            unmatched.append(key(r)); continue
        f, sr = s
        diff = {fl: r.get(fl) for fl in FIELDS if sr.get(fl) != r.get(fl)}
        if not diff:
            continue
        if any(fl in diff for fl in ('suppressed', 'suppression_reason')) or (sr.get('value') is None) != (r.get('value') is None):
            flips.append((key(r), f, {fl: (sr.get(fl), r.get(fl)) for fl in diff})); continue
        out_rows.append([r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], str(r['year']), '', diff]); per_file[f] += 1
        rep.append([f, r['indicator_id'], r['geography_level'], r['geography_id'], r['race_group'], r['year']] + [x for fl in ('value', 'numerator', 'denominator') for x in (sr.get(fl), r.get(fl))])
doc = ('wave3c decision E1 (2026-12-29): 2021-22 CRDC discipline-family cells regenerated with the non-binary column (X) added to the male + female sums. Only fields that differ are set. '
       'Built by scripts/data-pull/education/build_crdc_2022_nonbinary_corrections.py from crdc_extend.py (place, ZIP) and 21_crdc_discipline.py (state, county) staged output. Corporal punishment excluded (E3 not decided).')
(ROOT / 'scripts' / 'data-quality' / 'fix-keys' / 'crdc-2022-nonbinary-corrections.json').write_text(json.dumps({'_doc': doc, 'perFile': dict(per_file), 'rows': out_rows}) + '\n', encoding='utf8')
with open(REPORT, 'w', newline='', encoding='utf8') as fh:
    w = csv.writer(fh); w.writerow(['file', 'indicator_id', 'level', 'geography_id', 'race', 'year', 'value_before', 'value_after', 'numerator_before', 'numerator_after', 'denominator_before', 'denominator_after']); w.writerows(rep)
print(json.dumps({'corrections': len(out_rows), 'perFile': dict(per_file), 'suppression_flips_not_written': flips[:10], 'n_flips': len(flips), 'staged_cells_without_served_row': len(unmatched), 'sample_unmatched': unmatched[:5]}, indent=1))
